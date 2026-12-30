"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Github,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { GitHubSessionResponse } from "@codeatlas/contracts";
import {
  fetchGitHubSession,
  fetchInstallationRepositories,
  githubInstallStartUrl,
  githubOAuthStartUrl,
  logoutGitHub,
  reindexRepository,
  waitForIndexingJob,
  type InstallationRepository,
} from "@/lib/api";

const ERROR_REASONS: Record<string, string> = {
  missing_code: "GitHub did not return an authorization code.",
  invalid_state: "The GitHub sign-in request expired or was tampered with. Please try again.",
  oauth_failed: "GitHub sign-in failed. Please try again.",
  missing_user: "GitHub did not return a user profile.",
  missing_installation: "GitHub did not return an installation id.",
  installation_failed: "Unable to read the GitHub App installation.",
  write_permissions_not_supported:
    "This installation granted write permissions. CodeAtlas only supports read-only access.",
};

function statusMessage(params: URLSearchParams): { tone: "success" | "error"; text: string } | null {
  const status = params.get("github");
  if (!status) return null;
  if (status === "connected") {
    return { tone: "success", text: "Signed in with GitHub." };
  }
  if (status === "installed" || status === "updated") {
    return {
      tone: "success",
      text:
        status === "installed"
          ? "Read-only GitHub App installed. Repositories are syncing."
          : "GitHub App installation updated. Repositories are syncing.",
    };
  }
  if (status === "signed_out") {
    return { tone: "success", text: "Signed out of GitHub." };
  }
  if (status === "error") {
    const reason = params.get("reason") || "";
    return {
      tone: "error",
      text: ERROR_REASONS[reason] || "GitHub connection failed. Please try again.",
    };
  }
  return null;
}

export function GitHubAppConnection({
  onRepositoryIndexed,
}: {
  onRepositoryIndexed?: (repositoryId: string | null) => void;
} = {}) {
  const [session, setSession] = useState<GitHubSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [expandedInstallation, setExpandedInstallation] = useState<number | null>(null);
  const [reposByInstallation, setReposByInstallation] = useState<
    Record<number, InstallationRepository[]>
  >({});
  const [loadingRepos, setLoadingRepos] = useState<number | null>(null);
  const [indexingRepo, setIndexingRepo] = useState<string | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [repoFilter, setRepoFilter] = useState("");
  const [showAllRepos, setShowAllRepos] = useState(false);

  const loadSession = useCallback(async () => {
    try {
      const result = await fetchGitHubSession();
      setSession(result);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      setBanner(statusMessage(params));
      if (params.has("github")) {
        params.delete("github");
        params.delete("reason");
        const query = params.toString();
        window.history.replaceState(
          {},
          "",
          `${window.location.pathname}${query ? `?${query}` : ""}`
        );
      }
    }
    loadSession();
  }, [loadSession]);

  async function handleLogout() {
    try {
      await logoutGitHub();
      setBanner({ tone: "success", text: "Signed out of GitHub." });
    } catch {
      setBanner({
        tone: "error",
        text: "Could not sign out of GitHub. Please try again.",
      });
    }
    await loadSession();
  }

  async function toggleInstallation(installationId: number) {
    if (expandedInstallation === installationId) {
      setExpandedInstallation(null);
      return;
    }
    setExpandedInstallation(installationId);
    setRepoError(null);
    setRepoFilter("");
    setShowAllRepos(false);
    if (reposByInstallation[installationId]) return;
    setLoadingRepos(installationId);
    try {
      const repos = await fetchInstallationRepositories(installationId);
      setReposByInstallation((prev) => ({ ...prev, [installationId]: repos }));
    } finally {
      setLoadingRepos(null);
    }
  }

  async function handleIndexRepository(repo: InstallationRepository) {
    if (!repo.repositoryId || expandedInstallation === null || indexingRepo) return;
    const installationId = expandedInstallation;
    setIndexingRepo(repo.fullName);
    setRepoError(null);
    setReposByInstallation((prev) => ({
      ...prev,
      [installationId]: (prev[installationId] ?? []).map((item) =>
        item.fullName === repo.fullName ? { ...item, status: "indexing" } : item
      ),
    }));
    try {
      const job = await reindexRepository(repo.repositoryId);
      if (!job) throw new Error("Could not queue indexing.");
      const finished = await waitForIndexingJob(repo.repositoryId, (latest) => {
        setReposByInstallation((prev) => ({
          ...prev,
          [installationId]: (prev[installationId] ?? []).map((item) =>
            item.fullName === repo.fullName
              ? { ...item, status: latest.status }
              : item
          ),
        }));
      });
      if (!finished || finished.status !== "complete") {
        throw new Error(finished?.error || "Indexing did not complete.");
      }
      const repos = await fetchInstallationRepositories(installationId);
      setReposByInstallation((prev) => ({ ...prev, [installationId]: repos }));
      onRepositoryIndexed?.(repo.repositoryId);
    } catch (err: any) {
      setRepoError(err?.message || "Indexing failed.");
    } finally {
      setIndexingRepo(null);
    }
  }

  if (loading) {
    return (
      <div className="border border-rule bg-panel px-4 py-3 text-xs text-ink-dim">
        Checking GitHub connection...
      </div>
    );
  }

  const notConfigured = !session || !session.appConfigured || !session.oauthConfigured;
  const installations = session?.installations ?? [];
  const hasInstallation = installations.length > 0;
  const activeInstallationRepos =
    expandedInstallation !== null
      ? reposByInstallation[expandedInstallation] ?? []
      : [];
  const filteredInstallationRepos = activeInstallationRepos.filter((repo) =>
    repo.fullName.toLowerCase().includes(repoFilter.trim().toLowerCase())
  );
  const visibleInstallationRepos = showAllRepos
    ? filteredInstallationRepos
    : filteredInstallationRepos.slice(0, 8);

  return (
    <div className="border border-rule bg-panel p-4 space-y-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Github className="h-5 w-5 text-ink-dim" />
          <div>
            <p className="text-sm font-semibold text-ink">GitHub App</p>
            <p className="text-2xs text-ink-dim">
              Read-only access to repositories, pull requests and issues.
            </p>
          </div>
        </div>

        {!notConfigured && session?.authenticated && (
          <div className="flex items-center gap-2">
            {!hasInstallation && (
              <a
                href={githubInstallStartUrl("/")}
                className="inline-flex items-center gap-1.5 rounded-sm border border-ochre/40 bg-ochre/10 px-3 py-1.5 text-xs font-semibold text-ochre hover:bg-ochre/15"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Install read-only app
              </a>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-sm border border-rule px-3 py-1.5 text-xs font-medium text-ink-dim hover:bg-panel-2"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        )}

        {!notConfigured && !session?.authenticated && (
          <a
            href={githubOAuthStartUrl("/")}
            className="inline-flex items-center gap-1.5 rounded-sm bg-ochre px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-ochre-bright"
          >
            <Github className="w-3.5 h-3.5" />
            Sign in with GitHub
          </a>
        )}
      </div>

      {notConfigured && (
        <div className="flex items-start gap-2 rounded-sm border border-warn/20 bg-panel p-2.5 text-2xs text-warn">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>
            {!session ? (
              "Could not load GitHub integration status from the backend."
            ) : (
              <>
                GitHub App is not configured. Set <code>GITHUB_APP_ID</code>,{" "}
                <code>GITHUB_APP_PRIVATE_KEY</code>, <code>GITHUB_APP_CLIENT_ID</code>,{" "}
                <code>GITHUB_APP_CLIENT_SECRET</code>, <code>GITHUB_APP_WEBHOOK_SECRET</code> and{" "}
                <code>SESSION_SECRET</code> on the backend.
              </>
            )}
          </span>
        </div>
      )}

      {banner && (
        <div
          role={banner.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          className={`flex items-center gap-2 rounded-sm border p-2.5 text-2xs ${
            banner.tone === "success"
              ? "border-verd/20 bg-verd/10 text-verd"
              : "border-iron/20 bg-panel text-iron"
          }`}
        >
          {banner.tone === "success" ? (
            <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {session?.authenticated && (
        <div className="space-y-2 border-t border-rule pt-3">
          <div className="flex items-center gap-2 text-xs text-ink-dim">
            {session.user?.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={session.user.avatarUrl}
                alt=""
                className="h-5 w-5 rounded-sm border border-rule"
              />
            ) : (
              <Github className="h-4 w-4 text-ink-dim" />
            )}
            <span>
              Signed in as{" "}
              <a
                href={session.user?.htmlUrl || `https://github.com/${session.user?.login}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-ochre hover:underline"
              >
                {session.user?.login}
              </a>
            </span>
          </div>

          {hasInstallation ? (
            <ul className="divide-y divide-rule-soft border-y border-rule-soft">
              {installations.map((installation) => (
                <li key={installation.installationId} className="py-1.5 text-2xs">
                  <button
                    type="button"
                    onClick={() => toggleInstallation(installation.installationId)}
                    aria-expanded={expandedInstallation === installation.installationId}
                    className="flex w-full flex-wrap items-center justify-between gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ochre"
                  >
                    <span className="flex items-center gap-1.5 font-mono text-ink">
                      {installation.accountLogin}
                      <span className="font-sans text-3xs font-normal text-ink-faint">
                        {installation.repositoriesCount} repos
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span
                        className={`rounded-sm border px-1.5 py-0.5 text-3xs ${
                          installation.readOnly
                            ? "border-verd/30 bg-verd/10 text-verd"
                            : "border-iron/30 bg-panel text-iron"
                        }`}
                      >
                        {installation.readOnly ? "read-only" : "write access"}
                      </span>
                      {installation.suspended && (
                        <span className="rounded-sm border border-warn/30 bg-panel px-1.5 py-0.5 text-3xs text-warn">
                          suspended
                        </span>
                      )}
                      {expandedInstallation === installation.installationId ? (
                        <ChevronUp className="h-3.5 w-3.5 text-ink-faint" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-ink-faint" />
                      )}
                    </span>
                  </button>

                  {expandedInstallation === installation.installationId && (
                    <div className="mt-2 space-y-1 border-t border-rule-soft pt-2">
                      <input
                        type="text"
                        value={repoFilter}
                        onChange={(e) => {
                          setRepoFilter(e.target.value);
                          setShowAllRepos(false);
                        }}
                        placeholder="Filter repositories…"
                        aria-label="Filter installation repositories"
                        className="w-full border border-rule bg-well px-2 py-1.5 font-mono text-2xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ochre/50"
                      />
                      {loadingRepos === installation.installationId ? (
                        <p className="flex items-center gap-1.5 text-3xs text-ink-dim">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Loading repositories…
                        </p>
                      ) : filteredInstallationRepos.length === 0 ? (
                        <p className="text-3xs text-ink-faint">
                          No repositories match this filter.
                        </p>
                      ) : (
                        <>
                        {visibleInstallationRepos.map(
                          (repo) => (
                            <div
                              key={repo.fullName}
                              className="flex flex-wrap items-center justify-between gap-2 py-1"
                            >
                              <div className="min-w-0">
                                <p
                                  className="truncate font-mono text-2xs text-ink"
                                  title={repo.fullName}
                                >
                                  {repo.fullName}
                                </p>
                                <p className="text-3xs text-ink-faint">
                                  {repo.status ?? "not indexed"} ·{" "}
                                  {repo.fileCount} files · {repo.symbolCount}{" "}
                                  symbols
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={
                                  !repo.repositoryId || indexingRepo !== null
                                }
                                onClick={() => handleIndexRepository(repo)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-sm border border-rule px-2 py-1 text-3xs font-medium text-ink-dim transition-colors hover:border-ochre/50 hover:text-ink disabled:border-rule-soft disabled:text-ink-faint focus:outline-none focus-visible:ring-2 focus-visible:ring-ochre"
                              >
                                {indexingRepo === repo.fullName ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : repo.status === "ready" ? (
                                  <RefreshCw className="h-3 w-3" />
                                ) : (
                                  <Play className="h-3 w-3" />
                                )}
                                {indexingRepo === repo.fullName
                                  ? "Indexing…"
                                  : repo.status === "ready"
                                    ? "Re-index"
                                    : "Index"}
                              </button>
                            </div>
                          )
                        )}
                        {filteredInstallationRepos.length > 8 && !showAllRepos && (
                          <button
                            type="button"
                            onClick={() => setShowAllRepos(true)}
                            className="text-3xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
                          >
                            Show all {filteredInstallationRepos.length} repositories
                          </button>
                        )}
                        {showAllRepos && filteredInstallationRepos.length > 8 && (
                          <button
                            type="button"
                            onClick={() => setShowAllRepos(false)}
                            className="text-3xs font-medium text-ink-dim underline decoration-rule underline-offset-2 hover:text-ink"
                          >
                            Show fewer
                          </button>
                        )}
                        </>
                      )}
                      {repoError && (
                        <p role="alert" className="text-3xs text-iron">
                          {repoError}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-2xs text-ink-faint">
              No installation yet. Install the read-only app to sync selected repositories.
            </p>
          )}

          {session.user?.htmlUrl && (
            <a
              href={session.user.htmlUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-2xs text-ink-dim hover:text-ink"
            >
              View GitHub profile
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
