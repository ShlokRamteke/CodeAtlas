"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Code2,
  Database,
  GitBranch,
  Github,
  History,
  Layers,
  RefreshCw,
} from "lucide-react";
import type { HealthResponse, Repository } from "@codeatlas/contracts";
import {
  connectGitHubRepository,
  fetchHealth,
  fetchRepositories,
  fetchRepositoriesWithStatus,
  type RepositoriesLoadError,
  reindexRepository,
  waitForIndexingJob,
} from "@/lib/api";
import { ArchitectureExplorer } from "@/components/ArchitectureExplorer";
import { GitHubAppConnection } from "@/components/GitHubAppConnection";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UsageDashboard } from "@/components/UsageDashboard";
import {
  Button,
  Label,
  Lamp,
  Panel,
  buttonClass,
  cn,
  inputClass,
} from "@/components/ui/primitives";

export default function Home() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<Repository | null>(null);
  const [loading, setLoading] = useState(true);
  const [reposLoadError, setReposLoadError] = useState<{
    kind: RepositoriesLoadError;
    message: string;
  } | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [intakeOpen, setIntakeOpen] = useState(false);

  // GitHub Connect state
  const [githubInput, setGithubInput] = useState(
    "https://github.com/ShlokRamteke/CodeAtlas"
  );
  const [connecting, setConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const reindexAbortRef = useRef<AbortController | null>(null);
  const loadRequestRef = useRef(0);

  async function loadData() {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setReposLoadError(null);
    try {
      const [h, result] = await Promise.all([fetchHealth(), fetchRepositoriesWithStatus()]);
      if (requestId !== loadRequestRef.current) return;
      setHealth(h);
      setRepositories(result.repositories);
      if (result.error) {
        setReposLoadError({
          kind: result.error,
          message:
            result.message ||
            (result.error === "unauthorized"
              ? "Sign in required."
              : "Could not load repositories."),
        });
      } else if (result.repositories.length > 0) {
        setSelectedRepo((prev) =>
          prev && result.repositories.some((r) => r.id === prev.id)
            ? prev
            : result.repositories[0]
        );
      }
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    return () => {
      loadRequestRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => reindexAbortRef.current?.abort();
  }, []);

  async function handleReindex() {
    if (!selectedRepo || reindexing) return;
    const repo = selectedRepo;
    reindexAbortRef.current?.abort();
    const controller = new AbortController();
    reindexAbortRef.current = controller;
    setReindexing(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const job = await reindexRepository(repo.id);
      if (!job) throw new Error("Failed to queue re-index.");
      if (controller.signal.aborted) return;
      setSuccessMsg("Re-index queued. Watching progress...");

      const finished = await waitForIndexingJob(
        repo.id,
        (latest) => {
          if (controller.signal.aborted) return;
          setSuccessMsg(
            `Re-indexing ${repo.fullName}: ${latest.stage.replace(
              /_/g,
              " "
            )} (${latest.progress}%)`
          );
        },
        undefined,
        controller.signal
      );

      if (controller.signal.aborted) return;
      if (!finished || finished.status !== "complete") {
        throw new Error(finished?.error || "Re-index did not complete.");
      }

      const repos = await fetchRepositories();
      if (controller.signal.aborted) return;
      setRepositories(repos);
      const updated = repos.find((r) => r.id === repo.id);
      if (updated) setSelectedRepo(updated);
      setSuccessMsg(
        `Successfully re-indexed ${repo.fullName}! (${
          updated?.symbolCount ?? 0
        } symbols updated)`
      );
    } catch (err: any) {
      if (controller.signal.aborted) return;
      setErrorMsg(err?.message || "Failed to re-index repository.");
    } finally {
      if (reindexAbortRef.current === controller) {
        reindexAbortRef.current = null;
        setReindexing(false);
      }
    }
  }

  async function handleConnectGitHub(e: React.FormEvent) {
    e.preventDefault();
    if (connecting || !githubInput.trim()) return;

    setConnecting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const result = await connectGitHubRepository(githubInput.trim());
      if (result) {
        setRepositories((prev) => {
          const exists = prev.some((r) => r.id === result.repository.id);
          return exists
            ? prev.map((r) =>
                r.id === result.repository.id ? result.repository : r
              )
            : [result.repository, ...prev];
        });
        setSelectedRepo(result.repository);
        setIntakeOpen(false);
        setSuccessMsg(
          `Successfully connected and parsed ${result.repository.fullName} with ${result.architecture.symbolCount} AST symbols!`
        );
      }
    } catch (err: any) {
      setErrorMsg(
        err?.message || "Failed to fetch and parse repository from GitHub."
      );
    } finally {
      setConnecting(false);
    }
  }

  async function handleRepositoryIndexed(repositoryId: string | null) {
    const repos = await fetchRepositories();
    setRepositories(repos);
    const updated = repositoryId
      ? repos.find((r) => r.id === repositoryId)
      : repos[0];
    if (updated) setSelectedRepo(updated);
    setIntakeOpen(false);
    setSuccessMsg("Repository indexed and set as active.");
  }

  const apiTone = health?.status === "ok" ? "verd" : health ? "warn" : "neutral";
  const dbTone =
    health?.database === "connected"
      ? "verd"
      : health
        ? "warn"
        : "neutral";

  return (
    <div className="flex min-h-screen flex-col">
      {/* ------------------------------------------------------------- header */}
      <header className="sticky top-0 z-40 border-b-2 border-ink bg-ground/95">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-4 px-4 sm:px-6">
          <div className="flex shrink-0 items-center gap-2.5">
            <svg
              width="32"
              height="32"
              viewBox="0 0 32 32"
              aria-hidden
              className="text-ink"
            >
              <rect
                x="0.5"
                y="0.5"
                width="31"
                height="31"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.55"
              />
              <path
                d="M4 22 L11.5 22 L17 13 L27 13"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <circle
                cx="11.5"
                cy="22"
                r="2.6"
                className="fill-panel"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <circle
                cx="17"
                cy="13"
                r="2.6"
                className="fill-panel"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M17 13 L23 13"
                stroke="hsl(var(--ochre))"
                strokeWidth="2.4"
              />
            </svg>
            <div className="leading-none">
              <span className="block text-sm font-semibold uppercase tracking-[0.18em] text-ink">
                CodeAtlas
              </span>
              <span className="mt-1 hidden font-mono text-3xs uppercase tracking-label text-ink-faint sm:block">
                Sectional · pre-change
              </span>
            </div>
          </div>

          {repositories.length > 0 && (
            <div className="flex min-w-0 items-center gap-2 border-l border-rule pl-3 md:pl-4">
              <div className="min-w-0">
                <span className="log-label block text-3xs">Repository</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <label htmlFor="repo-select" className="sr-only">
                    Active repository
                  </label>
                  <select
                    id="repo-select"
                    value={selectedRepo?.id || ""}
                    onChange={(e) => {
                      const r = repositories.find((x) => x.id === e.target.value);
                      if (r) setSelectedRepo(r);
                    }}
                    className="max-w-[104px] truncate border border-transparent bg-transparent py-0.5 font-mono text-xs text-ink transition-colors hover:border-rule focus:border-ochre/60 focus:outline-none sm:max-w-[260px] md:max-w-[340px]"
                  >
                    {repositories.map((repo) => (
                      <option key={repo.id} value={repo.id} className="bg-panel">
                        {repo.fullName || `${repo.owner}/${repo.name}`}
                      </option>
                    ))}
                  </select>
                  {selectedRepo && (
                    <span className="hidden items-center gap-1 font-mono text-3xs text-ink-faint lg:flex">
                      <GitBranch className="h-3 w-3" />
                      {selectedRepo.defaultBranch}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="ml-auto flex items-center gap-3">
            <ThemeToggle />
            <span className="hidden font-mono text-3xs uppercase tracking-label text-ink-faint xl:inline">
              ED 2026.4
            </span>
            <div className="hidden items-center gap-3 lg:flex">
              <Lamp
                tone={apiTone as any}
                label={
                  <span className="font-mono">
                    API {health ? health.status : "connecting"}
                  </span>
                }
              />
              <Lamp
                tone={dbTone as any}
                label={
                  <span className="font-mono">
                    DB {health ? health.database : "connecting"}
                  </span>
                }
              />
            </div>
            {selectedRepo && (
              <Button
                variant="quiet"
                size="sm"
                onClick={handleReindex}
                disabled={reindexing}
                className="hidden whitespace-nowrap sm:inline-flex"
                title="Re-fetch from GitHub and rebuild all AST, commit, PR, and issue indexes"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", reindexing && "animate-spin")}
                />
                {reindexing ? "Re-indexing" : "Re-index"}
              </Button>
            )}
            <Button
              variant={repositories.length > 0 ? "ghost" : "primary"}
              size="sm"
              onClick={() => setIntakeOpen((v) => !v)}
              aria-expanded={intakeOpen}
              aria-controls="connect-panel"
              aria-label="Connect repository"
              className="shrink-0 whitespace-nowrap px-2 sm:px-2.5"
            >
              <Github className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Connect repository</span>
            </Button>
          </div>
        </div>

        {reindexing && (
          <div className="h-px w-full bg-rule">
            <div className="h-px w-1/3 animate-trace bg-ochre" />
          </div>
        )}
      </header>

      {/* --------------------------------------------------------- connect panel */}
      {intakeOpen && (
        <div
          id="connect-panel"
          className="border-b border-rule bg-panel"
        >
          <div className="mx-auto grid max-w-[1440px] gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <form onSubmit={handleConnectGitHub} className="space-y-2.5">
              <Label>Connect a public repository</Label>
              <div className="flex items-stretch gap-2">
                <div className="relative min-w-0 flex-1">
                  <Github className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
                  <input
                    type="text"
                    value={githubInput}
                    onChange={(e) => setGithubInput(e.target.value)}
                    placeholder="Enter GitHub URL or slug (e.g. facebook/react, ShlokRamteke/archlogist-prg)"
                    className={cn(inputClass, "py-2 pl-9 font-mono")}
                    aria-label="GitHub repository URL or slug"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={connecting || !githubInput.trim()}
                >
                  {connecting ? "Fetching & indexing" : "Connect & index"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 border border-iron/30 bg-iron/10 px-2.5 py-2 text-2xs text-iron"
                >
                  <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {successMsg && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-start gap-2 border border-verd/30 bg-verd/10 px-2.5 py-2 text-2xs text-verd"
                >
                  <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}
              <p className="text-2xs text-ink-faint">
                Read-only GitHub access. Nothing is executed during indexing.
              </p>
            </form>
            <div className="space-y-3">
              <GitHubAppConnection onRepositoryIndexed={handleRepositoryIndexed} />
              <UsageDashboard />
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------- main */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
        <h1 className="sr-only">CodeAtlas repository investigation</h1>
        {selectedRepo ? (
          <>
            {errorMsg && !intakeOpen && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2 border border-iron/30 bg-iron/10 px-3 py-2 text-2xs text-iron"
              >
                <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
            {successMsg && !intakeOpen && (
              <div
                role="status"
                aria-live="polite"
                className="mb-4 flex items-start gap-2 border border-verd/30 bg-verd/10 px-3 py-2 text-2xs text-verd"
              >
                <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}
            <ArchitectureExplorer key={selectedRepo.id} repository={selectedRepo} />
          </>
        ) : loading ? (
          <div className="flex min-h-[50vh] items-center justify-center">
            <Lamp tone="ochre" pulse label="Reading the API" />
          </div>
        ) : reposLoadError ? (
          <div className="mx-auto flex min-h-[40vh] max-w-xl items-center justify-center">
            <div
              role="alert"
              className="w-full border border-iron/30 bg-panel px-5 py-4 space-y-2"
            >
              <h2 className="text-base font-semibold text-ink">
                {reposLoadError.kind === "unauthorized"
                  ? "Sign in required"
                  : "Could not load repositories"}
              </h2>
              <p className="text-xs text-ink-dim">{reposLoadError.message}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {reposLoadError.kind === "unauthorized" && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setIntakeOpen(true)}
                  >
                    Sign in with GitHub
                  </Button>
                )}
                <Button variant="quiet" size="sm" onClick={loadData} disabled={loading}>
                  Retry
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <Intake
            form={
              <form onSubmit={handleConnectGitHub} className="space-y-3">
                <div className="relative">
                  <Github className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-faint" />
                  <input
                    type="text"
                    value={githubInput}
                    onChange={(e) => setGithubInput(e.target.value)}
                    placeholder="Enter GitHub URL or slug (e.g. facebook/react, ShlokRamteke/archlogist-prg)"
                    className={cn(inputClass, "py-3 pl-10 text-sm font-mono")}
                    aria-label="GitHub repository URL or slug"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={connecting || !githubInput.trim()}
                  className="w-full"
                >
                  {connecting ? "Fetching & indexing..." : "Connect & index"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 border border-iron/30 bg-iron/10 px-3 py-2 text-xs text-iron"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}
                {successMsg && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-start gap-2 border border-verd/30 bg-verd/10 px-3 py-2 text-xs text-verd"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{successMsg}</span>
                  </div>
                )}
                <div className="space-y-3 pt-1">
                  <GitHubAppConnection onRepositoryIndexed={handleRepositoryIndexed} />
                  <UsageDashboard />
                </div>
              </form>
            }
          />
        )}
      </main>

      {/* -------------------------------------------------------------- footer */}
      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-4 text-2xs text-ink-faint sm:px-6">
          <p>
            CodeAtlas — Architecture, History, Engineering Context, and Bounded
            Reasoning
          </p>
          <p className="font-mono">Your code tells you what. We tell you why.</p>
        </div>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ intake */

function Intake({ form }: { form: React.ReactNode }) {
  const records = [
    {
      icon: Code2,
      title: "Current system",
      body: "Deterministic Tree-sitter AST & symbol analysis for files, functions, dependencies, callers, and test relationships.",
    },
    {
      icon: History,
      title: "Historical context",
      body: "Evolutionary commit lineage, PR discussions, blame graphs, and linked issue requirements.",
    },
    {
      icon: Layers,
      title: "Engineering context",
      body: "Architecture decisions (ADRs), RFCs, specs, and constraints synthesized before bounded model reasoning.",
    },
  ];

  return (
    <div className="grid gap-10 py-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-16">
      <div className="max-w-xl space-y-6">
        <div className="border-b-2 border-ink pb-5">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <span className="log-label">Sectional chart</span>
            <span className="font-mono text-3xs uppercase tracking-label text-ink-faint">
              ED 2026.4
            </span>
          </div>
          <h1 className="text-pretty text-3xl font-semibold leading-tight tracking-tight text-ink sm:text-4xl">
            Read the route before you change it.
          </h1>
          <p className="mt-3 max-w-[58ch] text-sm leading-relaxed text-ink-dim">
            Understand unfamiliar software before you change it. Deterministic
            Tree-sitter AST symbol graphs, test relationships, and dependency maps
            powering deep codebase comprehension.
          </p>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="log-label">Investigation route</span>
            <span className="font-mono text-3xs text-ink-faint">
              one pass · bounded calls
            </span>
          </div>
          <div className="relative border border-rule bg-panel px-4 pb-2 pt-4">
            <div
              aria-hidden
              className="absolute left-8 right-8 top-[26px] h-px bg-ink/60"
            />
            <div
              aria-hidden
              className="absolute left-[38%] top-[24px] h-[5px] w-[22%] bg-ochre"
            />
            <ol className="relative flex items-start justify-between gap-1">
              {["Structure", "History", "Context", "Investigation"].map(
                (label, i) => (
                  <li
                    key={label}
                    className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "block h-3.5 w-3.5 rounded-full border bg-panel",
                        i === 3 ? "border-ochre" : "border-ink"
                      )}
                    >
                      {i === 3 && (
                        <span className="block h-full w-full scale-50 rounded-full bg-ochre" />
                      )}
                    </span>
                    <span className="font-mono text-3xs uppercase tracking-wide text-ink-dim">
                      {label}
                    </span>
                  </li>
                )
              )}
            </ol>
          </div>
        </div>

        <div className="max-w-lg pt-1">{form}</div>
      </div>

      <div className="lg:pt-2">
        <Panel className="border-t-2 border-t-ink">
          <div className="flex items-center justify-between border-b border-rule px-4 py-2.5">
            <h2 className="text-xs font-semibold tracking-wide text-ink">
              What the chart records
            </h2>
            <Label>three sources</Label>
          </div>
          <ul className="divide-y divide-rule-soft">
            {records.map((r) => {
              const Icon = r.icon;
              return (
                <li key={r.title} className="flex gap-3 px-4 py-4">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-baseline gap-2">
                      <h3 className="text-sm font-medium text-ink">{r.title}</h3>
                    </div>
                    <p className="text-xs leading-relaxed text-ink-dim">
                      {r.body}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center gap-2 border-t border-rule px-4 py-2.5 text-2xs text-ink-faint">
            <Database className="h-3.5 w-3.5" />
            <span>
              No repositories yet — connect one above to parse and understand
              its architecture.
            </span>
          </div>
        </Panel>
      </div>
    </div>
  );
}
