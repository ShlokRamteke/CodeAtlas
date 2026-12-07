"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Github,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import type { GitHubSessionResponse } from "@codeatlas/contracts";
import {
  fetchGitHubSession,
  githubInstallStartUrl,
  githubOAuthStartUrl,
  logoutGitHub,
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

export function GitHubAppConnection() {
  const [session, setSession] = useState<GitHubSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadSession = useCallback(async () => {
    const result = await fetchGitHubSession();
    setSession(result);
    setLoading(false);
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
    await logoutGitHub();
    setBanner({ tone: "success", text: "Signed out of GitHub." });
    await loadSession();
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-rule bg-panel/60 px-4 py-3 text-xs text-ink-dim">
        Checking GitHub connection...
      </div>
    );
  }

  const notConfigured = !session || !session.appConfigured || !session.oauthConfigured;
  const installations = session?.installations ?? [];
  const hasInstallation = installations.length > 0;

  return (
    <div className="rounded-xl border border-rule bg-panel/60 p-4 space-y-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-panel-2 border border-rule text-ink">
            <Github className="w-4 h-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-ink">GitHub App</p>
            <p className="text-[11px] text-ink-dim">
              Read-only access to repositories, pull requests and issues.
            </p>
          </div>
        </div>

        {!notConfigured && session?.authenticated && (
          <div className="flex items-center gap-2">
            {!hasInstallation && (
              <a
                href={githubInstallStartUrl("/")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-ochre/40 bg-ochre/20 px-3 py-1.5 text-xs font-semibold text-ochre hover:bg-ochre/30"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Install read-only app
              </a>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rule px-3 py-1.5 text-xs font-medium text-ink-dim hover:bg-panel-2"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        )}

        {!notConfigured && !session?.authenticated && (
          <a
            href={githubOAuthStartUrl("/")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-ink-dim hover:bg-ink-faint"
          >
            <Github className="w-3.5 h-3.5" />
            Sign in with GitHub
          </a>
        )}
      </div>

      {notConfigured && (
        <div className="flex items-start gap-2 rounded-lg border border-warn/20 bg-warn/10 p-2.5 text-[11px] text-warn">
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
          className={`flex items-center gap-2 rounded-lg border p-2.5 text-[11px] ${
            banner.tone === "success"
              ? "border-verd/20 bg-verd/10 text-verd"
              : "border-iron/20 bg-iron/10 text-iron"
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
            <ul className="space-y-1.5">
              {installations.map((installation) => (
                <li
                  key={installation.installationId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-ground/60 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-mono text-ink">{installation.accountLogin}</span>
                  <span className="flex items-center gap-1.5">
                    <span className="rounded-sm border border-rule px-1.5 py-0.5 text-[10px] text-ink-dim">
                      {installation.repositoriesCount} repos
                    </span>
                    <span
                      className={`rounded-sm border px-1.5 py-0.5 text-[10px] ${
                        installation.readOnly
                          ? "border-verd/30 bg-verd/10 text-verd"
                          : "border-iron/30 bg-iron/10 text-iron"
                      }`}
                    >
                      {installation.readOnly ? "read-only" : "write access"}
                    </span>
                    {installation.suspended && (
                      <span className="rounded-sm border border-warn/30 bg-warn/10 px-1.5 py-0.5 text-[10px] text-warn">
                        suspended
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-ink-faint">
              No installation yet. Install the read-only app to sync selected repositories.
            </p>
          )}

          {session.user?.htmlUrl && (
            <a
              href={session.user.htmlUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-ink-dim hover:text-ink"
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
