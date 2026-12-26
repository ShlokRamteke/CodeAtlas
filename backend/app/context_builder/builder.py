from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Set

from app.context_builder.project_context import (
    ContextDesignConstraint,
    ContextDocument,
    ContextEntity,
    ContextEvidence,
    ContextHistoricalChange,
    ContextIssue,
    ContextPullRequest,
    ContextRelationship,
    ContextUnknown,
    ProjectContext,
)

NODE_STDLIB = {
    "fs",
    "fs/promises",
    "path",
    "os",
    "events",
    "crypto",
    "stream",
    "http",
    "https",
    "util",
    "url",
    "buffer",
    "process",
    "child_process",
    "cluster",
    "net",
    "tls",
    "dgram",
    "dns",
    "readline",
    "zlib",
    "perf_hooks",
    "worker_threads",
    "assert",
    "v8",
    "vm",
    "module",
    "string_decoder",
    "timers",
    "querystring",
}

PYTHON_STDLIB = {
    "os",
    "sys",
    "re",
    "json",
    "math",
    "datetime",
    "typing",
    "collections",
    "itertools",
    "functools",
    "pathlib",
    "uuid",
    "hashlib",
    "asyncio",
    "logging",
    "time",
    "random",
    "copy",
    "enum",
    "dataclasses",
    "abc",
    "io",
    "urllib",
    "http",
    "unittest",
    "tempfile",
    "shutil",
    "glob",
    "contextlib",
    "threading",
    "subprocess",
    "socket",
    "struct",
    "traceback",
}

KNOWN_STDLIB = NODE_STDLIB | PYTHON_STDLIB


class CurrentSystemContextBuilder:
    """
    Constructs one canonical ProjectContext shared by the human UI and AI/agent workflows.
    Ensures zero separate knowledge pipelines.
    """

    def build_project_context(
        self,
        target_id: str,
        target_name: str,
        target_type: str,  # repository, component, file
        files: List[dict],
        symbols: List[dict],
        dependencies: List[dict],
        relationships: List[dict],
        component_filter: Optional[str] = None,
        historical_changes: Optional[List[dict]] = None,
        related_prs: Optional[List[dict]] = None,
        related_issues: Optional[List[dict]] = None,
        documents: Optional[List[dict]] = None,
        design_constraints: Optional[List[dict]] = None,
    ) -> ProjectContext:
        # 1. Filter files if scoped to a specific component or path
        if component_filter:
            target_files = [
                f
                for f in files
                if f.get("path", "").startswith(component_filter)
                or Path(f.get("path", "")).stem.lower() == component_filter.lower()
            ]
            if not target_files and files:
                target_files = files
        else:
            target_files = files

        target_file_ids = {f.get("id") for f in target_files if f.get("id")}
        target_file_paths = {f.get("path") for f in target_files if f.get("path")}

        # 2. Build Entities
        entities: List[ContextEntity] = []

        # Add File Entities
        for f in target_files:
            entities.append(
                ContextEntity(
                    id=str(f.get("id") or uuid.uuid4()),
                    name=Path(f.get("path", "")).name,
                    kind="file",
                    path=f.get("path", ""),
                    language=f.get("language"),
                )
            )

        # Add Symbol Entities
        target_symbols = [
            s for s in symbols if not target_file_ids or s.get("file_id") in target_file_ids
        ]
        for s in target_symbols:
            role_val = s.get("architectural_role")
            if hasattr(role_val, "value"):
                role_val = role_val.value
            entities.append(
                ContextEntity(
                    id=str(s.get("id") or uuid.uuid4()),
                    name=s.get("name", ""),
                    kind="symbol",
                    path=s.get("path") or "",
                    signature=s.get("signature"),
                    line_start=s.get("line_start"),
                    line_end=s.get("line_end"),
                    architectural_role=str(role_val) if role_val else None,
                )
            )

        # Enrich Entities with Historical Data & parse history
        file_entity_map = {e.path: e for e in entities if e.kind == "file"}
        parsed_historical_changes: List[ContextHistoricalChange] = []
        if historical_changes:
            sorted_changes = sorted(
                historical_changes,
                key=lambda c: str(c.get("committed_at", "")),
            )
            for c in sorted_changes:
                c_hash = str(c.get("commit_hash", ""))
                c_msg = str(c.get("message", ""))
                c_author = str(c.get("author", ""))
                c_date = str(c.get("committed_at", ""))
                c_type = str(c.get("change_type", "modified"))
                c_files = c.get("files_changed") or []
                c_is_intro = bool(c.get("is_introducing", False))
                c_pr = c.get("pr_number")

                parsed_historical_changes.append(
                    ContextHistoricalChange(
                        commit_hash=c_hash,
                        message=c_msg,
                        author=c_author,
                        committed_at=c_date,
                        change_type=c_type,
                        files_changed=c_files,
                        is_introducing=c_is_intro,
                        pr_number=c_pr,
                    )
                )

                for f_path in c_files:
                    if f_path in file_entity_map:
                        f_ent = file_entity_map[f_path]
                        f_ent.change_count += 1
                        if c_author and c_author not in f_ent.active_authors:
                            f_ent.active_authors.append(c_author)
                        if f_ent.introducing_commit is None or c_type == "added" or c_is_intro:
                            f_ent.introducing_commit = c_hash
                            f_ent.introducing_date = c_date
                        f_ent.last_modified_commit = c_hash
                        f_ent.last_modified_date = c_date

            parsed_historical_changes.reverse()

        parsed_prs: List[ContextPullRequest] = []
        if related_prs:
            for p in related_prs:
                parsed_prs.append(
                    ContextPullRequest(
                        pr_number=int(p.get("pr_number", 0)),
                        title=str(p.get("title", "")),
                        state=str(p.get("state", "open")),
                        author=str(p.get("author", "")),
                        merged_at=p.get("merged_at"),
                        url=p.get("url"),
                        linked_issue_numbers=p.get("linked_issue_numbers") or [],
                    )
                )

        parsed_issues: List[ContextIssue] = []
        if related_issues:
            for i in related_issues:
                parsed_issues.append(
                    ContextIssue(
                        issue_number=int(i.get("issue_number", 0)),
                        title=str(i.get("title", "")),
                        state=str(i.get("state", "open")),
                        author=str(i.get("author", "")),
                        closed_at=i.get("closed_at"),
                        labels=i.get("labels") or [],
                        url=i.get("url"),
                    )
                )

        parsed_docs: List[ContextDocument] = []
        if documents:
            for d in documents:
                d_id = str(d.get("id") or uuid.uuid4())
                d_path = str(d.get("path", ""))
                d_title = str(d.get("title", ""))
                d_type = str(d.get("doc_type", "general"))
                d_status = d.get("status")
                d_deciders = d.get("deciders")
                d_summary = d.get("summary")

                parsed_docs.append(
                    ContextDocument(
                        id=d_id,
                        path=d_path,
                        title=d_title,
                        doc_type=d_type,
                        status=d_status,
                        deciders=d_deciders,
                        summary=d_summary,
                    )
                )

                if d_type == "adr" and d_title:
                    for f_ent in file_entity_map.values():
                        stem = Path(f_ent.path).stem.lower()
                        if (
                            (len(stem) > 2 and stem in (d_summary or "").lower())
                            or (len(stem) > 2 and stem in d_title.lower())
                            or f_ent.name.lower() in (d_summary or "").lower()
                            or f_ent.path.lower() in (d_summary or "").lower()
                            or f_ent.name.lower() in d_title.lower()
                        ):
                            if d_title not in f_ent.related_adrs:
                                f_ent.related_adrs.append(d_title)

        parsed_constraints: List[ContextDesignConstraint] = []
        if design_constraints:
            for dc in design_constraints:
                parsed_constraints.append(
                    ContextDesignConstraint(
                        id=str(dc.get("id") or uuid.uuid4()),
                        domain=str(dc.get("domain", "architecture")),
                        constraint_text=str(dc.get("constraint_text", "")),
                        source_doc_path=str(dc.get("source_doc_path", "")),
                        priority=str(dc.get("priority", "MUST")),
                        confidence=float(dc.get("confidence", 1.0) or 1.0),
                        source=str(dc.get("source") or "rfc2119"),
                    )
                )

        # 3. Build Canonical Relationships
        context_relationships: List[ContextRelationship] = []
        for r in relationships:
            src_path = r.get("source_path", "")
            tgt_path = r.get("target_path", "")
            if (
                not component_filter
                or src_path in target_file_paths
                or tgt_path in target_file_paths
            ):
                context_relationships.append(
                    ContextRelationship(
                        source_name=r.get("source_name", ""),
                        source_path=src_path,
                        target_name=r.get("target_name", ""),
                        target_path=tgt_path,
                        type=r.get("type", "imports"),
                        confidence=float(r.get("confidence", 1.0)),
                        resolution_method=r.get("resolution_method", "tree_sitter_ast"),
                    )
                )

        # 4. Build Evidence Records
        evidence: List[ContextEvidence] = []
        for s in target_symbols[:20]:
            evidence.append(
                ContextEvidence(
                    id=str(uuid.uuid4()),
                    source_path=s.get("path") or target_name,
                    kind="ast_symbol",
                    content=f"{s.get('kind', 'symbol')} {s.get('name')}: {s.get('signature', '')}",
                    confidence=1.0,
                    provenance="tree_sitter_ast",
                )
            )

        for d in dependencies:
            if not target_file_ids or d.get("source_file_id") in target_file_ids:
                evidence.append(
                    ContextEvidence(
                        id=str(uuid.uuid4()),
                        source_path=d.get("source_path", target_name),
                        kind="import_statement",
                        content=f"import {d.get('imported_symbol') or '*'} from '{d.get('target_path')}'",
                        confidence=float(d.get("confidence", 1.0)),
                        provenance="tree_sitter_ast",
                    )
                )

        for r in context_relationships:
            if r.type == "tested_by":
                evidence.append(
                    ContextEvidence(
                        id=str(uuid.uuid4()),
                        source_path=r.source_path,
                        kind="test_binding",
                        content=f"{r.source_name} verified by test file {r.target_path}",
                        confidence=r.confidence,
                        provenance=r.resolution_method,
                    )
                )

        for c in parsed_historical_changes[:6]:
            evidence.append(
                ContextEvidence(
                    id=str(uuid.uuid4()),
                    source_path=c.files_changed[0] if c.files_changed else target_name,
                    kind="git_commit",
                    content=f"Commit {c.commit_hash[:8]}: {c.message.splitlines()[0] if c.message else ''} (by {c.author} on {c.committed_at[:10] if c.committed_at else ''})",
                    confidence=1.0,
                    provenance="git_log",
                )
            )

        for p in parsed_prs[:4]:
            evidence.append(
                ContextEvidence(
                    id=str(uuid.uuid4()),
                    source_path=f"PR #{p.pr_number}",
                    kind="pull_request",
                    content=f"PR #{p.pr_number} [{p.state.upper()}]: {p.title} (author: {p.author})",
                    confidence=1.0,
                    provenance="github_provenance",
                )
            )

        for d in parsed_docs[:4]:
            evidence.append(
                ContextEvidence(
                    id=str(uuid.uuid4()),
                    source_path=d.path,
                    kind="architecture_decision" if d.doc_type == "adr" else "engineering_doc",
                    content=f"{d.title} [{d.status or 'active'}] - {d.summary or d.path}",
                    confidence=1.0,
                    provenance="engineering_docs",
                )
            )

        for dc in parsed_constraints[:6]:
            evidence.append(
                ContextEvidence(
                    id=str(uuid.uuid4()),
                    source_path=dc.source_doc_path,
                    kind="design_constraint",
                    content=f"[{dc.domain.upper()}] {dc.priority}: {dc.constraint_text}",
                    confidence=dc.confidence,
                    provenance=dc.source,
                )
            )

        # 5. Detect Unknowns & Uncertainties
        unknowns: List[ContextUnknown] = []

        # Check for untested source files
        tested_sources = {r.source_path for r in context_relationships if r.type == "tested_by"}
        for f in target_files:
            p = f.get("path", "")
            if not self._is_test_path(p) and p not in tested_sources:
                unknowns.append(
                    ContextUnknown(
                        kind="untested",
                        target=p,
                        description=f"No associated unit or integration test suite linked to '{p}'.",
                        severity="medium",
                    )
                )

        has_manifest, declared_pkgs = self._extract_declared_manifest_packages(files)

        # Check for unresolved external dependencies (de-duplicated, excluding aliases and declared manifest packages)
        seen_external_pkgs = set()
        for d in dependencies:
            if not target_file_ids or d.get("source_file_id") in target_file_ids:
                tgt = d.get("target_path", "")
                is_alias = (
                    tgt.startswith("@/")
                    or tgt.startswith("~/")
                    or tgt.startswith("#/")
                    or tgt.startswith("$lib/")
                    or tgt.startswith("src/")
                    or tgt.startswith("app/")
                )
                if d.get("kind") == "external" and not is_alias:
                    pkg_base = (
                        "/".join(tgt.split("/")[:2]) if tgt.startswith("@") else tgt.split("/")[0]
                    )
                    pkg_base_lower = pkg_base.lower()

                    # If declared in package.json or is standard library -> resolved
                    if (
                        pkg_base in declared_pkgs
                        or pkg_base_lower in declared_pkgs
                        or pkg_base in KNOWN_STDLIB
                    ):
                        continue

                    if tgt not in seen_external_pkgs:
                        seen_external_pkgs.add(tgt)
                        if has_manifest:
                            unknowns.append(
                                ContextUnknown(
                                    kind="undeclared_dependency",
                                    target=tgt,
                                    description=f"Package '{tgt}' is imported in code but not declared in project manifest (package.json / pyproject.toml).",
                                    severity="medium",
                                )
                            )
                        else:
                            unknowns.append(
                                ContextUnknown(
                                    kind="unresolved_dependency",
                                    target=tgt,
                                    description=f"External package '{tgt}' imported without local source inspection.",
                                    severity="low",
                                )
                            )

        # Check for empty files (no AST symbols extracted)
        symbol_file_ids = {s.get("file_id") for s in symbols if s.get("file_id")}
        for f in target_files:
            if (
                f.get("id")
                and f.get("id") not in symbol_file_ids
                and not self._is_test_path(f.get("path", ""))
            ):
                unknowns.append(
                    ContextUnknown(
                        kind="empty_file",
                        target=f.get("path", ""),
                        description=f"No structural AST symbols were extracted from '{f.get('path')}'.",
                        severity="low",
                    )
                )

        # Check for heuristic/low-confidence relationships
        for r in context_relationships:
            if r.confidence < 1.0:
                unknowns.append(
                    ContextUnknown(
                        kind="low_confidence",
                        target=f"{r.source_name} -> {r.target_name}",
                        description=f"Relationship '{r.type}' inferred via {r.resolution_method} with {int(r.confidence * 100)}% confidence.",
                        severity="low",
                    )
                )

        # 6. Overall Confidence Calculation
        if context_relationships:
            avg_rel_conf = sum(r.confidence for r in context_relationships) / len(
                context_relationships
            )
        else:
            avg_rel_conf = 1.0
        overall_confidence = round(avg_rel_conf, 2)

        # 7. Multi-Source Provenance & Summary
        prov_sources = ["tree_sitter_ast"]
        if parsed_historical_changes:
            prov_sources.append("git_history")
        if parsed_prs or parsed_issues:
            prov_sources.append("github_provenance")
        if parsed_docs or parsed_constraints:
            prov_sources.append("engineering_docs")
        provenance_str = "+".join(prov_sources)

        if component_filter:
            summary = (
                f"Deterministic unified model for component '{component_filter}' with "
                f"{len(target_symbols)} symbols, {len(context_relationships)} relationships, "
                f"{len(parsed_historical_changes)} historical commits, and {len(parsed_constraints)} architectural constraints."
            )
        else:
            summary = (
                f"Deterministic unified model for repository '{target_name}' across "
                f"{len(target_files)} files, {len(target_symbols)} symbols, {len(context_relationships)} relationships, "
                f"{len(parsed_historical_changes)} historical commits, {len(parsed_prs)} PRs, "
                f"{len(parsed_docs)} engineering docs, and {len(parsed_constraints)} architectural constraints."
            )

        return ProjectContext(
            target_type=target_type,
            target_id=target_id,
            target_name=target_name,
            summary=summary,
            entities=entities,
            relationships=context_relationships,
            evidence=evidence,
            unknowns=unknowns,
            confidence=overall_confidence,
            provenance=provenance_str,
            historical_changes=parsed_historical_changes,
            related_prs=parsed_prs,
            related_issues=parsed_issues,
            documents=parsed_docs,
            design_constraints=parsed_constraints,
        )

    def build_component_brief(
        self,
        component_path: str,
        files: List[dict],
        symbols: List[dict],
        dependencies: List[dict],
        relationships: List[dict],
    ) -> ComponentBrief:
        """Convenience wrapper for component-level briefing."""
        ctx = self.build_project_context(
            target_id=component_path,
            target_name=component_path,
            target_type="component",
            files=files,
            symbols=symbols,
            dependencies=dependencies,
            relationships=relationships,
            component_filter=component_path,
        )

        sym_entities = [e for e in ctx.entities if e.kind == "symbol"]
        callers = [
            {"caller": r.source_name, "path": r.source_path, "type": r.type}
            for r in ctx.relationships
            if r.type in ["imports", "calls"]
        ]
        tests = [r.target_path for r in ctx.relationships if r.type == "tested_by"]

        return ComponentBrief(
            name=component_path,
            path=component_path,
            language="typescript",
            symbol_count=len(sym_entities),
            symbols=[
                {"name": s.name, "kind": s.kind, "signature": s.signature or ""}
                for s in sym_entities
            ],
            dependencies=[
                {
                    "target": r.target_path,
                    "symbol": r.target_name,
                    "kind": "internal",
                    "confidence": str(r.confidence),
                }
                for r in ctx.relationships
                if r.type == "imports"
            ],
            callers=callers,
            tests=tests,
            human_summary=ctx.to_human_markdown(),
            llm_context=ctx.to_llm_prompt(),
        )

    @staticmethod
    def _is_test_path(path: str) -> bool:
        p = path.lower()
        return (
            ".test." in p
            or ".spec." in p
            or "/tests/" in p
            or "/__tests__/" in p
            or p.startswith("test_")
            or "/test_" in p
        )

    @staticmethod
    def _extract_declared_manifest_packages(files: List[dict]) -> tuple[bool, Set[str]]:
        """
        Inspect repository files for package.json, requirements.txt, or pyproject.toml
        and return (has_manifest, set_of_declared_package_names).
        """
        declared: Set[str] = set()
        has_manifest = False
        for f in files:
            p = f.get("path", "")
            content = f.get("content") or ""
            name = Path(p).name
            if name == "package.json":
                has_manifest = True
                if content:
                    try:
                        data = json.loads(content)
                        for sec in [
                            "dependencies",
                            "devDependencies",
                            "peerDependencies",
                            "optionalDependencies",
                        ]:
                            if isinstance(data.get(sec), dict):
                                declared.update(data[sec].keys())
                    except Exception:
                        pass
            elif name == "requirements.txt":
                has_manifest = True
                if content:
                    for line in content.splitlines():
                        line = line.strip()
                        if line and not line.startswith("#"):
                            m = re.match(r"^([a-zA-Z0-9_\-\.]+)", line)
                            if m:
                                declared.add(m.group(1).lower())
            elif name == "pyproject.toml":
                has_manifest = True
                if content:
                    for line in content.splitlines():
                        line = line.strip()
                        m = re.search(r'["\']([a-zA-Z0-9_\-\.]+)[\s><=~^]', line)
                        if m:
                            declared.add(m.group(1).lower())
        return has_manifest, declared


@dataclass
class ComponentBrief:
    name: str
    path: str
    language: str
    symbol_count: int
    symbols: List[Dict[str, str]]
    dependencies: List[Dict[str, str]]
    callers: List[Dict[str, str]]
    tests: List[str]
    human_summary: str
    llm_context: str


# Canonical Context Builder alias
ProjectContextBuilder = CurrentSystemContextBuilder
