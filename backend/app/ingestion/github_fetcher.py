from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.history.git_indexer import ChangeType, ParsedCommit, ParsedFileChange
from app.ingestion.engine import IGNORED_DIRS, SUPPORTED_EXTENSIONS

logger = logging.getLogger(__name__)

GITHUB_GRAPHQL_ENDPOINT = "https://api.github.com/graphql"
DEFAULT_COMMIT_HISTORY_LIMIT = 100
GRAPHQL_COMMIT_PAGE_SIZE = 100
COMMIT_FILE_HYDRATION_CONCURRENCY = 8
UNAUTHENTICATED_COMMIT_HISTORY_LIMIT = 30

GRAPHQL_REPO_ARCHAEOLOGY_QUERY = """
query RepoArchaeology(
  $owner: String!
  $name: String!
  $numCommits: Int!
  $numPRs: Int!
  $numIssues: Int!
) {
  repository(owner: $owner, name: $name) {
    name
    description
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: $numCommits) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              oid
              message
              committedDate
              additions
              deletions
              author {
                name
                email
                user {
                  login
                }
              }

              parents(first: 10) {
                nodes {
                  oid
                }
              }
              associatedPullRequests(first: 5) {
                nodes {
                  number
                  title
                  state
                }
              }
            }
          }
        }
      }
    }
    pullRequests(first: $numPRs, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes {
        number
        title
        body
        state
        merged
        mergedAt
        closedAt
        createdAt
        url
        author {
          login
        }
        labels(first: 10) {
          nodes {
            name
          }
        }
        closingIssuesReferences(first: 10) {
          nodes {
            number
            title
            state
          }
        }
      }
    }
    issues(first: $numIssues, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes {
        number
        title
        body
        state
        closedAt
        createdAt
        url
        author {
          login
        }
        labels(first: 10) {
          nodes {
            name
          }
        }
      }
    }
  }
}
"""

GRAPHQL_COMMIT_HISTORY_QUERY = """
query CommitHistory($owner: String!, $name: String!, $numCommits: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef {
      target {
        ... on Commit {
          history(first: $numCommits, after: $cursor) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              oid
              message
              committedDate
              additions
              deletions
              author {
                name
                email
                user {
                  login
                }
              }
              parents(first: 10) {
                nodes {
                  oid
                }
              }
              associatedPullRequests(first: 5) {
                nodes {
                  number
                  title
                  state
                }
              }
            }
          }
        }
      }
    }
  }
}
"""


class GitHubRepoFetcher:
    """Fetcher for public and authenticated GitHub repositories supporting both GraphQL API v4 and REST API v3."""

    @staticmethod
    def parse_repo_url(url_or_slug: str) -> tuple[str, str]:
        """Extract (owner, repo) from URL or slug like 'owner/repo'."""
        cleaned = url_or_slug.strip().rstrip("/")
        for prefix in ("https://github.com/", "http://github.com/", "github.com/"):
            if cleaned.lower().startswith(prefix):
                cleaned = cleaned[len(prefix) :]
                break
        if "://" in cleaned or any(ch in cleaned for ch in ("?", "#", "\\", "@", " ")):
            raise ValueError(f"Invalid GitHub repository URL or slug: '{url_or_slug}'")
        parts = cleaned.split("/")
        if len(parts) != 2:
            raise ValueError(f"Invalid GitHub repository URL or slug: '{url_or_slug}'")
        owner, repo = parts
        if repo.endswith(".git"):
            repo = repo[:-4]
        valid_owner = re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,38}", owner)
        valid_repo = re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", repo)
        if not valid_owner or not valid_repo or repo in (".", ".."):
            raise ValueError(f"Invalid GitHub repository URL or slug: '{url_or_slug}'")
        return owner, repo

    @staticmethod
    def _parse_commit_nodes(commit_nodes: List[Dict[str, Any]]) -> List[ParsedCommit]:
        parsed_commits: List[ParsedCommit] = []
        for node in commit_nodes:
            raw_date = node.get("committedDate")
            try:
                committed_at = (
                    datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
                    if raw_date
                    else datetime.now(timezone.utc)
                )
            except Exception:
                committed_at = datetime.now(timezone.utc)

            author_obj = node.get("author") or {}
            author_user = author_obj.get("user") or {}
            author_name = author_obj.get("name") or author_user.get("login") or "Unknown"
            author_email = author_obj.get("email") or "unknown@domain.com"
            parent_hashes = [
                p["oid"] for p in (node.get("parents") or {}).get("nodes", []) if "oid" in p
            ]
            parsed_commits.append(
                ParsedCommit(
                    commit_hash=node.get("oid", ""),
                    author_name=author_name,
                    author_email=author_email,
                    committed_at=committed_at,
                    message=node.get("message", ""),
                    parent_hashes=parent_hashes,
                    file_changes=[],
                    insertions=int(node.get("additions", 0) or 0),
                    deletions=int(node.get("deletions", 0) or 0),
                )
            )
        return parsed_commits

    async def _hydrate_commit_file_changes(
        self,
        owner: str,
        repo: str,
        commits: List[ParsedCommit],
        github_token: Optional[str] = None,
        known_commit_hashes: Optional[set[str]] = None,
    ) -> None:
        """Fill commit file changes via REST details with bounded concurrency.

        GraphQL exposes commit stats but not changed file paths, so one REST detail call
        per commit is still required unless that commit's file changes are already indexed.
        """
        known = known_commit_hashes or set()
        pending = [c for c in commits if c.commit_hash and c.commit_hash not in known]
        if not pending:
            return

        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "CodeAtlas-Agent",
        }
        active_token = github_token or os.getenv("GITHUB_TOKEN")
        if active_token:
            headers["Authorization"] = f"Bearer {active_token}"

        semaphore = asyncio.Semaphore(COMMIT_FILE_HYDRATION_CONCURRENCY)

        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:

            async def fetch_changes(sha: str) -> List[ParsedFileChange]:
                async with semaphore:
                    try:
                        detail_res = await client.get(
                            f"https://api.github.com/repos/{owner}/{repo}/commits/{sha}",
                            headers=headers,
                        )
                        if detail_res.status_code != 200:
                            return []
                        detail_data = detail_res.json()
                        changes: List[ParsedFileChange] = []
                        for f in detail_data.get("files", []):
                            status_str = f.get("status", "modified")
                            ctype = (
                                ChangeType.ADDED
                                if status_str == "added"
                                else ChangeType.DELETED
                                if status_str == "removed"
                                else ChangeType.RENAMED
                                if status_str == "renamed"
                                else ChangeType.MODIFIED
                            )
                            changes.append(
                                ParsedFileChange(
                                    file_path=f.get("filename", ""),
                                    change_type=ctype,
                                    insertions=int(f.get("additions", 0) or 0),
                                    deletions=int(f.get("deletions", 0) or 0),
                                    old_path=f.get("previous_filename"),
                                )
                            )
                        return changes
                    except Exception:
                        return []

            results = await asyncio.gather(
                *(fetch_changes(c.commit_hash) for c in pending), return_exceptions=True
            )

        for commit, changes in zip(pending, results):
            if isinstance(changes, list) and changes:
                commit.file_changes = changes
                commit.insertions = sum(fc.insertions for fc in changes)
                commit.deletions = sum(fc.deletions for fc in changes)

    async def execute_graphql_query(
        self,
        query: str,
        variables: dict[str, Any],
        github_token: Optional[str] = None,
    ) -> Optional[dict[str, Any]]:
        """
        Execute a GraphQL query against GitHub GraphQL API v4.
        Returns the data dictionary if successful, or None on failure/unauthorized.
        """
        token = github_token or os.getenv("GITHUB_TOKEN")
        if not token:
            logger.debug("No GITHUB_TOKEN provided; skipping GraphQL API.")
            return None

        headers = {
            "Authorization": f"Bearer {token}",
            "User-Agent": "CodeAtlas",
            "Content-Type": "application/json",
        }

        try:
            async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
                res = await client.post(
                    GITHUB_GRAPHQL_ENDPOINT,
                    json={"query": query, "variables": variables},
                    headers=headers,
                )
                if res.status_code != 200:
                    logger.warning(
                        "GitHub GraphQL returned status %d: %s",
                        res.status_code,
                        res.text[:200],
                    )
                    return None

                body = res.json()
                if "errors" in body:
                    logger.warning("GitHub GraphQL errors: %s", body.get("errors"))
                    # If partial data is available, we may still return data
                    return body.get("data")
                return body.get("data")
        except Exception as exc:
            logger.warning("GitHub GraphQL request failed: %s", exc)
            return None

    async def fetch_repo_bundle_graphql(
        self,
        owner: str,
        repo: str,
        max_commits: int = DEFAULT_COMMIT_HISTORY_LIMIT,
        max_prs: int = 30,
        max_issues: int = 30,
        github_token: Optional[str] = None,
        known_commit_hashes: Optional[set[str]] = None,
        hydrate_commit_files: bool = True,
    ) -> Optional[Tuple[List[ParsedCommit], List[Any], List[Any]]]:
        """
        Fetch Commits, Pull Requests, and Issues via GitHub GraphQL v4.

        Commit history is paginated up to max_commits. Changed file paths are hydrated
        from REST commit details only for commits not already indexed.
        """
        from app.history.historical_linker import ParsedIssue, ParsedPullRequest

        remaining = max(0, max_commits)
        if remaining == 0:
            return [], [], []
        page_size = min(remaining, GRAPHQL_COMMIT_PAGE_SIZE)
        data = await self.execute_graphql_query(
            GRAPHQL_REPO_ARCHAEOLOGY_QUERY,
            {
                "owner": owner,
                "name": repo,
                "numCommits": page_size,
                "numPRs": max_prs,
                "numIssues": max_issues,
            },
            github_token=github_token,
        )

        if not data or not data.get("repository"):
            return None

        repo_data = data["repository"]

        # 1. Parse Commits
        default_branch_ref = repo_data.get("defaultBranchRef") or {}
        target = default_branch_ref.get("target") or {}
        history = target.get("history") or {}
        commit_nodes = list(history.get("nodes") or [])
        remaining -= len(commit_nodes)
        page_info = history.get("pageInfo") or {}

        while remaining > 0 and page_info.get("hasNextPage") and page_info.get("endCursor"):
            next_data = await self.execute_graphql_query(
                GRAPHQL_COMMIT_HISTORY_QUERY,
                {
                    "owner": owner,
                    "name": repo,
                    "numCommits": min(remaining, GRAPHQL_COMMIT_PAGE_SIZE),
                    "cursor": page_info["endCursor"],
                },
                github_token=github_token,
            )
            if not next_data or not next_data.get("repository"):
                break
            next_target = (next_data["repository"].get("defaultBranchRef") or {}).get(
                "target"
            ) or {}
            next_history = next_target.get("history") or {}
            next_nodes = list(next_history.get("nodes") or [])
            if not next_nodes:
                break
            commit_nodes.extend(next_nodes)
            remaining -= len(next_nodes)
            page_info = next_history.get("pageInfo") or {}

        parsed_commits = self._parse_commit_nodes(commit_nodes)
        if parsed_commits and hydrate_commit_files:
            await self._hydrate_commit_file_changes(
                owner,
                repo,
                parsed_commits,
                github_token=github_token,
                known_commit_hashes=known_commit_hashes,
            )

        # 2. Parse Pull Requests
        parsed_prs: List[ParsedPullRequest] = []

        pr_nodes = (repo_data.get("pullRequests") or {}).get("nodes") or []
        for node in pr_nodes:
            merged_at = None
            if node.get("mergedAt"):
                try:
                    merged_at = datetime.fromisoformat(node["mergedAt"].replace("Z", "+00:00"))
                except Exception:
                    merged_at = None

            closed_at = None
            if node.get("closedAt"):
                try:
                    closed_at = datetime.fromisoformat(node["closedAt"].replace("Z", "+00:00"))
                except Exception:
                    closed_at = None

            created_at = None
            if node.get("createdAt"):
                try:
                    created_at = datetime.fromisoformat(node["createdAt"].replace("Z", "+00:00"))
                except Exception:
                    created_at = None

            state_raw = node.get("state", "OPEN")
            is_merged = node.get("merged", False)
            state = "merged" if is_merged else state_raw.lower()

            author = (node.get("author") or {}).get("login", "Unknown")
            labels = [
                lbl["name"] for lbl in (node.get("labels") or {}).get("nodes", []) if "name" in lbl
            ]

            parsed_prs.append(
                ParsedPullRequest(
                    number=node.get("number", 0),
                    title=node.get("title", ""),
                    body=node.get("body"),
                    state=state,
                    author=author,
                    merged_at=merged_at,
                    closed_at=closed_at,
                    labels=labels,
                    html_url=node.get("url"),
                    created_at=created_at,
                )
            )

        # 3. Parse Issues
        parsed_issues: List[ParsedIssue] = []
        issue_nodes = (repo_data.get("issues") or {}).get("nodes") or []
        for node in issue_nodes:
            closed_at = None
            if node.get("closedAt"):
                try:
                    closed_at = datetime.fromisoformat(node["closedAt"].replace("Z", "+00:00"))
                except Exception:
                    closed_at = None

            created_at = None
            if node.get("createdAt"):
                try:
                    created_at = datetime.fromisoformat(node["createdAt"].replace("Z", "+00:00"))
                except Exception:
                    created_at = None

            author = (node.get("author") or {}).get("login", "Unknown")
            labels = [
                lbl["name"] for lbl in (node.get("labels") or {}).get("nodes", []) if "name" in lbl
            ]

            parsed_issues.append(
                ParsedIssue(
                    number=node.get("number", 0),
                    title=node.get("title", ""),
                    body=node.get("body"),
                    state=node.get("state", "OPEN").lower(),
                    author=author,
                    closed_at=closed_at,
                    labels=labels,
                    html_url=node.get("url"),
                    created_at=created_at,
                )
            )

        # Collect associated PRs from commit nodes into parsed_prs
        pr_numbers_seen = {p.number for p in parsed_prs}
        for c_node in commit_nodes:
            for apr in (c_node.get("associatedPullRequests") or {}).get("nodes", []):
                p_num = apr.get("number")
                if p_num and p_num not in pr_numbers_seen:
                    pr_numbers_seen.add(p_num)
                    parsed_prs.append(
                        ParsedPullRequest(
                            number=p_num,
                            title=apr.get("title", f"PR #{p_num}"),
                            state=apr.get("state", "MERGED").lower(),
                            author="Unknown",
                        )
                    )

        # Collect closing issues from PR nodes into parsed_issues
        issue_numbers_seen = {i.number for i in parsed_issues}
        for p_node in pr_nodes:
            for cir in (p_node.get("closingIssuesReferences") or {}).get("nodes", []):
                i_num = cir.get("number")
                if i_num and i_num not in issue_numbers_seen:
                    issue_numbers_seen.add(i_num)
                    parsed_issues.append(
                        ParsedIssue(
                            number=i_num,
                            title=cir.get("title", f"Issue #{i_num}"),
                            state=cir.get("state", "CLOSED").lower(),
                            author="Unknown",
                        )
                    )

        return parsed_commits, parsed_prs, parsed_issues

    async def fetch_public_repo_files(
        self,
        owner: str,
        repo: str,
        max_files: int = 200,
        github_token: Optional[str] = None,
        allow_private: bool = False,
    ) -> tuple[Dict[str, str], str]:
        """
        Fetch repository source files via GitHub REST API.
        Returns ({relative_path: content}, default_branch).
        """
        headers = {
            "Accept": "application/vnd.github.v3+json",
            "User-Agent": "CodeAtlas",
        }
        token = github_token or os.getenv("GITHUB_TOKEN")
        if token:
            headers["Authorization"] = f"Bearer {token}"

        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            # 1. Get repo metadata to get default branch
            repo_res = await client.get(
                f"https://api.github.com/repos/{owner}/{repo}", headers=headers
            )
            if repo_res.status_code == 404:
                raise ValueError(f"GitHub repository '{owner}/{repo}' not found or is private.")
            if repo_res.status_code != 200:
                raise ValueError(
                    f"GitHub API returned error {repo_res.status_code}: {repo_res.text}"
                )

            repo_meta = repo_res.json()
            if repo_meta.get("private") and not allow_private:
                raise ValueError(
                    "Private repositories must be connected through the GitHub App, "
                    "not the public-repository endpoint."
                )
            default_branch = repo_meta.get("default_branch", "main")
            actual_owner = (
                repo_meta.get("owner", {}).get("login", owner)
                if isinstance(repo_meta.get("owner"), dict)
                else owner
            )
            actual_repo = repo_meta.get("name", repo)

            # 2. Fetch Git Tree recursively
            tree_res = await client.get(
                f"https://api.github.com/repos/{actual_owner}/{actual_repo}/git/trees/{default_branch}?recursive=1",
                headers=headers,
            )
            if tree_res.status_code != 200:
                raise ValueError(
                    f"Failed to fetch repository tree: {tree_res.status_code} {tree_res.text}"
                )

            tree_data = tree_res.json()
            tree_items = tree_data.get("tree", [])

            # 3. Filter supported source code files
            candidate_files = []
            for item in tree_items:
                if item.get("type") == "blob":
                    path = item.get("path", "")
                    ext = Path(path).suffix.lower()
                    parts = Path(path).parts

                    # Check ignored directories
                    if any(p in IGNORED_DIRS or p.startswith(".") for p in parts[:-1]):
                        continue

                    if ext in SUPPORTED_EXTENSIONS:
                        candidate_files.append(path)
                        if len(candidate_files) >= max_files:
                            break

            # 4. Fetch raw content for candidate files via raw.githubusercontent.com
            files_content: Dict[str, str] = {}
            for path in candidate_files:
                raw_url = f"https://raw.githubusercontent.com/{actual_owner}/{actual_repo}/{default_branch}/{path}"
                try:
                    res = await client.get(raw_url, headers=headers)
                    if res.status_code == 200:
                        files_content[path] = res.text
                except Exception:
                    continue

            return files_content, default_branch

    async def fetch_public_repo_commits(
        self,
        owner: str,
        repo: str,
        max_commits: int = DEFAULT_COMMIT_HISTORY_LIMIT,
        github_token: Optional[str] = None,
        known_commit_hashes: Optional[set[str]] = None,
    ) -> List[ParsedCommit]:
        """
        Fetch recent commit history via GitHub GraphQL API v4 (with REST fallback).
        """
        # 1. Attempt GraphQL API first if token is available
        token = github_token or os.getenv("GITHUB_TOKEN")
        if token:
            bundle = await self.fetch_repo_bundle_graphql(
                owner=owner,
                repo=repo,
                max_commits=max_commits,
                github_token=token,
                known_commit_hashes=known_commit_hashes,
            )
            if bundle and bundle[0]:
                return bundle[0]

        # 2. Fallback to GitHub REST API (stay within unauthenticated rate limits)
        effective_limit = max_commits
        if not token:
            effective_limit = min(effective_limit, UNAUTHENTICATED_COMMIT_HISTORY_LIMIT)
        if effective_limit <= 0:
            return []

        headers = {
            "Accept": "application/vnd.github.v3+json",
            "User-Agent": "CodeAtlas",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"

        parsed_commits: List[ParsedCommit] = []

        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            page = 1
            while len(parsed_commits) < effective_limit:
                per_page = min(100, effective_limit - len(parsed_commits))
                res = await client.get(
                    f"https://api.github.com/repos/{owner}/{repo}/commits"
                    f"?per_page={per_page}&page={page}",
                    headers=headers,
                )
                if res.status_code != 200:
                    break
                commits_list = res.json()
                if not isinstance(commits_list, list) or not commits_list:
                    break

                for c in commits_list:
                    commit_info = c.get("commit", {})
                    author_info = commit_info.get("author", {})
                    raw_date = author_info.get("date")
                    try:
                        committed_at = (
                            datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
                            if raw_date
                            else datetime.now(timezone.utc)
                        )
                    except Exception:
                        committed_at = datetime.now(timezone.utc)
                    parsed_commits.append(
                        ParsedCommit(
                            commit_hash=c.get("sha", ""),
                            author_name=author_info.get("name", "Unknown"),
                            author_email=author_info.get("email", "unknown@domain.com"),
                            committed_at=committed_at,
                            message=commit_info.get("message", ""),
                            parent_hashes=[p.get("sha", "") for p in c.get("parents", [])],
                            file_changes=[],
                        )
                    )

                if len(commits_list) < per_page:
                    break
                page += 1

        await self._hydrate_commit_file_changes(
            owner,
            repo,
            parsed_commits,
            github_token=token,
            known_commit_hashes=known_commit_hashes,
        )
        return parsed_commits

    async def fetch_public_repo_pull_requests(
        self,
        owner: str,
        repo: str,
        max_prs: int = 30,
        github_token: Optional[str] = None,
    ) -> List[Any]:
        """Fetch recent pull requests and metadata via GitHub GraphQL API v4 (with REST fallback)."""
        # 1. Attempt GraphQL API first if token is available
        token = github_token or os.getenv("GITHUB_TOKEN")
        if token:
            bundle = await self.fetch_repo_bundle_graphql(
                owner=owner,
                repo=repo,
                max_commits=1,
                max_prs=max_prs,
                github_token=token,
                hydrate_commit_files=False,
            )
            if bundle and bundle[1]:
                return bundle[1]

        # 2. Fallback to GitHub REST API
        from app.history.historical_linker import ParsedPullRequest

        headers = {
            "Accept": "application/vnd.github.v3+json",
            "User-Agent": "CodeAtlas",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"

        parsed_prs: List[ParsedPullRequest] = []

        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            res = await client.get(
                f"https://api.github.com/repos/{owner}/{repo}/pulls?state=all&per_page={max_prs}",
                headers=headers,
            )
            if res.status_code != 200:
                return []

            prs_list = res.json()
            for pr in prs_list:
                merged_at = None
                if pr.get("merged_at"):
                    try:
                        merged_at = datetime.fromisoformat(pr["merged_at"].replace("Z", "+00:00"))
                    except Exception:
                        merged_at = None

                closed_at = None
                if pr.get("closed_at"):
                    try:
                        closed_at = datetime.fromisoformat(pr["closed_at"].replace("Z", "+00:00"))
                    except Exception:
                        closed_at = None

                created_at = None
                if pr.get("created_at"):
                    try:
                        created_at = datetime.fromisoformat(pr["created_at"].replace("Z", "+00:00"))
                    except Exception:
                        created_at = None

                labels = [
                    lbl["name"] if isinstance(lbl, dict) else str(lbl)
                    for lbl in pr.get("labels", [])
                ]

                head_branch = (
                    pr.get("head", {}).get("ref") if isinstance(pr.get("head"), dict) else None
                )
                base_branch = (
                    pr.get("base", {}).get("ref") if isinstance(pr.get("base"), dict) else None
                )

                parsed_prs.append(
                    ParsedPullRequest(
                        number=pr.get("number", 0),
                        title=pr.get("title", ""),
                        body=pr.get("body"),
                        state=pr.get("state", "open"),
                        author=pr.get("user", {}).get("login", "Unknown")
                        if isinstance(pr.get("user"), dict)
                        else "Unknown",
                        merged_at=merged_at,
                        closed_at=closed_at,
                        labels=labels,
                        html_url=pr.get("html_url"),
                        created_at=created_at,
                        head_branch=head_branch,
                        base_branch=base_branch,
                    )
                )

        return parsed_prs

    async def fetch_public_repo_issues(
        self,
        owner: str,
        repo: str,
        max_issues: int = 30,
        github_token: Optional[str] = None,
    ) -> List[Any]:
        """Fetch recent repository issues via GitHub GraphQL API v4 (with REST fallback)."""
        # 1. Attempt GraphQL API first if token is available
        token = github_token or os.getenv("GITHUB_TOKEN")
        if token:
            bundle = await self.fetch_repo_bundle_graphql(
                owner=owner,
                repo=repo,
                max_commits=1,
                max_issues=max_issues,
                github_token=token,
                hydrate_commit_files=False,
            )
            if bundle and bundle[2]:
                return bundle[2]

        # 2. Fallback to GitHub REST API
        from app.history.historical_linker import ParsedIssue

        headers = {
            "Accept": "application/vnd.github.v3+json",
            "User-Agent": "CodeAtlas",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"

        parsed_issues: List[ParsedIssue] = []

        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            res = await client.get(
                f"https://api.github.com/repos/{owner}/{repo}/issues?state=all&per_page={max_issues}",
                headers=headers,
            )
            if res.status_code != 200:
                return []

            issues_list = res.json()
            for item in issues_list:
                # GitHub /issues returns pull requests as well; filter them out
                if "pull_request" in item:
                    continue

                closed_at = None
                if item.get("closed_at"):
                    try:
                        closed_at = datetime.fromisoformat(item["closed_at"].replace("Z", "+00:00"))
                    except Exception:
                        closed_at = None

                created_at = None
                if item.get("created_at"):
                    try:
                        created_at = datetime.fromisoformat(
                            item["created_at"].replace("Z", "+00:00")
                        )
                    except Exception:
                        created_at = None

                labels = [
                    lbl["name"] if isinstance(lbl, dict) else str(lbl)
                    for lbl in item.get("labels", [])
                ]

                parsed_issues.append(
                    ParsedIssue(
                        number=item.get("number", 0),
                        title=item.get("title", ""),
                        body=item.get("body"),
                        state=item.get("state", "open"),
                        author=item.get("user", {}).get("login", "Unknown")
                        if isinstance(item.get("user"), dict)
                        else "Unknown",
                        closed_at=closed_at,
                        labels=labels,
                        html_url=item.get("html_url"),
                        created_at=created_at,
                    )
                )

        return parsed_issues

    async def fetch_single_pull_request(
        self,
        owner: str,
        repo: str,
        pr_number: int,
        github_token: Optional[str] = None,
    ) -> Optional[Any]:
        """Targeted fetch for a single specific Pull Request by number."""
        from app.history.historical_linker import ParsedPullRequest

        token = github_token or os.getenv("GITHUB_TOKEN")
        headers = {
            "Accept": "application/vnd.github.v3+json",
            "User-Agent": "CodeAtlas",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"

        try:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                res = await client.get(
                    f"https://api.github.com/repos/{owner}/{repo}/pulls/{pr_number}",
                    headers=headers,
                )
                if res.status_code != 200:
                    return None
                pr = res.json()

                merged_at = None
                if pr.get("merged_at"):
                    try:
                        merged_at = datetime.fromisoformat(pr["merged_at"].replace("Z", "+00:00"))
                    except Exception:
                        merged_at = None

                closed_at = None
                if pr.get("closed_at"):
                    try:
                        closed_at = datetime.fromisoformat(pr["closed_at"].replace("Z", "+00:00"))
                    except Exception:
                        closed_at = None

                created_at = None
                if pr.get("created_at"):
                    try:
                        created_at = datetime.fromisoformat(pr["created_at"].replace("Z", "+00:00"))
                    except Exception:
                        created_at = None

                state = "merged" if pr.get("merged_at") else pr.get("state", "open").lower()
                labels = [
                    lbl["name"] if isinstance(lbl, dict) else str(lbl)
                    for lbl in pr.get("labels", [])
                ]

                return ParsedPullRequest(
                    number=pr.get("number", pr_number),
                    title=pr.get("title", f"PR #{pr_number}"),
                    body=pr.get("body"),
                    state=state,
                    author=pr.get("user", {}).get("login", "Unknown")
                    if isinstance(pr.get("user"), dict)
                    else "Unknown",
                    merged_at=merged_at,
                    closed_at=closed_at,
                    labels=labels,
                    html_url=pr.get("html_url"),
                    created_at=created_at,
                )
        except Exception as exc:
            logger.warning("Failed to fetch single PR #%s: %s", pr_number, exc)
            return None

    async def fetch_single_issue(
        self,
        owner: str,
        repo: str,
        issue_number: int,
        github_token: Optional[str] = None,
    ) -> Optional[Any]:
        """Targeted fetch for a single specific Issue by number."""
        from app.history.historical_linker import ParsedIssue

        token = github_token or os.getenv("GITHUB_TOKEN")
        headers = {
            "Accept": "application/vnd.github.v3+json",
            "User-Agent": "CodeAtlas",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"

        try:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                res = await client.get(
                    f"https://api.github.com/repos/{owner}/{repo}/issues/{issue_number}",
                    headers=headers,
                )
                if res.status_code != 200:
                    return None
                item = res.json()

                closed_at = None
                if item.get("closed_at"):
                    try:
                        closed_at = datetime.fromisoformat(item["closed_at"].replace("Z", "+00:00"))
                    except Exception:
                        closed_at = None

                created_at = None
                if item.get("created_at"):
                    try:
                        created_at = datetime.fromisoformat(
                            item["created_at"].replace("Z", "+00:00")
                        )
                    except Exception:
                        created_at = None

                labels = [
                    lbl["name"] if isinstance(lbl, dict) else str(lbl)
                    for lbl in item.get("labels", [])
                ]

                return ParsedIssue(
                    number=item.get("number", issue_number),
                    title=item.get("title", f"Issue #{issue_number}"),
                    body=item.get("body"),
                    state=item.get("state", "open").lower(),
                    author=item.get("user", {}).get("login", "Unknown")
                    if isinstance(item.get("user"), dict)
                    else "Unknown",
                    closed_at=closed_at,
                    labels=labels,
                    html_url=item.get("html_url"),
                    created_at=created_at,
                )
        except Exception as exc:
            logger.warning("Failed to fetch single Issue #%s: %s", issue_number, exc)
            return None
