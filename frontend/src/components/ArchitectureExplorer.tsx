"use client";

import React, { useState, useEffect, useRef } from "react";
import type {
  Repository,
  ArchitectureOverview,
  SymbolItem,
  CodeDependencyItem,
  ProjectContext,
  CommitItem,
  FileHistoryResponse,
  PullRequestItem,
  IssueItem,
  HistoricalTraceResponse,
  HistoricalEvidenceRecord,
  SymbolHistoryResponse,
} from "@codeatlas/contracts";
import {
  fetchRepositoryArchitecture,
  fetchRepositorySymbols,
  fetchRepositoryDependencies,
  fetchProjectContext,
  fetchRepositoryCommits,
  fetchFileHistory,
  fetchRepositoryPullRequests,
  fetchRepositoryIssues,
  fetchHistoricalTrace,
  retrieveHistoricalEvidence,
  getSymbolHistory,
  searchHistory,
  ingestRepositoryCommits,
  ingestRepositoryPullRequests,
  ingestRepositoryIssues,
  ingestRepositoryFiles,
} from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import {
  Boxes,
  Code2,
  GitFork,
  CheckCircle2,
  Search,
  Layers,
  FileCode,
  Network,
  RefreshCw,
  FolderTree,
  UploadCloud,
  FilePlus,
  Play,
  Check,
  FileText,
  Copy,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  HelpCircle,
  FileCheck,
  GitCommit,
  GitPullRequest,
  CircleDot,
  GitMerge,
  Bug,
  ArrowRight,
  ExternalLink,
  History,
  Calendar,
  User,
  PlusCircle,
  Tag,
  Filter,
  Target,
  Clock,
  BookOpen,
  Compass,
  Info,
} from "lucide-react";

import { EngineeringContextViewer } from "./EngineeringContextViewer";
import { HistoricalTimelineViewer } from "./HistoricalTimelineViewer";
import { PreChangeInvestigationViewer } from "./PreChangeInvestigationViewer";
import { C4ArchitectureViewer } from "./C4ArchitectureViewer";
import { RepositoryOverviewViewer } from "./RepositoryOverviewViewer";
import { ComponentExplorerViewer } from "./ComponentExplorerViewer";
import { buttonClass, cn, Lamp } from "./ui/primitives";



interface ArchitectureExplorerProps {
  repository: Repository;
}

const TAB_IDS = [
  "overview",
  "components",
  "timeline",
  "symbols",
  "relationships",
  "git_history",
  "engineering",
  "project_context",
  "c4_export",
  "investigation",
  "ingest",
] as const;

type TabId = (typeof TAB_IDS)[number];

type HistorySubTab = "commits" | "trace" | "prs" | "issues" | "retrieval";

type AreaId =
  | "overview"
  | "structure"
  | "history"
  | "context"
  | "investigation"
  | "ingest";

/** Legacy hashes keep resolving to the same view; facet hashes are additive. */
const HASH_TO_VIEW: Record<
  string,
  { tab: TabId; history?: HistorySubTab }
> = {
  overview: { tab: "overview" },
  components: { tab: "components" },
  symbols: { tab: "symbols" },
  relationships: { tab: "relationships" },
  c4_export: { tab: "c4_export" },
  timeline: { tab: "timeline" },
  git_history: { tab: "timeline" },
  engineering: { tab: "engineering" },
  project_context: { tab: "project_context" },
  investigation: { tab: "investigation" },
  ingest: { tab: "ingest" },
  commits: { tab: "git_history", history: "commits" },
  trace: { tab: "git_history", history: "trace" },
  prs: { tab: "git_history", history: "prs" },
  issues: { tab: "git_history", history: "issues" },
  retrieval: { tab: "git_history", history: "retrieval" },
};

const AREA_FOR_TAB: Record<TabId, AreaId> = {
  overview: "overview",
  components: "structure",
  symbols: "structure",
  relationships: "structure",
  c4_export: "structure",
  timeline: "history",
  git_history: "history",
  engineering: "context",
  project_context: "context",
  investigation: "investigation",
  ingest: "ingest",
};

const TEMPLATES: Record<
  string,
  {
    label: string;
    desc: string;
    files: Record<string, string>;
    commits?: any[];
    pull_requests?: any[];
    issues?: any[];
  }
> = {
  ecommerce: {
    label: "E-Commerce Checkout & Payment",
    desc: "TypeScript services with Order processing, Stripe payments, and linked tests",
    files: {
      "src/models/Order.ts": `export interface OrderItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

export interface Order {
  id: string;
  userId: string;
  items: OrderItem[];
  totalAmount: number;
  status: 'pending' | 'paid' | 'shipped';
}`,
      "src/services/PaymentService.ts": `import { Order } from '../models/Order';
import stripe from 'stripe';

export interface PaymentReceipt {
  transactionId: string;
  success: boolean;
}

export class PaymentService {
  async processPayment(order: Order): Promise<PaymentReceipt> {
    // Process transaction
    return { transactionId: 'tx_123', success: true };
  }
}`,
      "src/services/PaymentService.test.ts": `import { PaymentService } from './PaymentService';
import { Order } from '../models/Order';

export const testPaymentSuccess = async () => {
  const service = new PaymentService();
  const sampleOrder: Order = {
    id: '1',
    userId: 'u1',
    items: [],
    totalAmount: 99.99,
    status: 'pending',
  };
  return await service.processPayment(sampleOrder);
};`,
      "src/services/CheckoutService.ts": `import { Order } from '../models/Order';
import { PaymentService } from './PaymentService';

export class CheckoutService {
  private paymentService: PaymentService;

  constructor() {
    this.paymentService = new PaymentService();
  }

  async executeCheckout(order: Order): Promise<boolean> {
    const result = await this.paymentService.processPayment(order);
    return result.success;
  }
}`,
    },
    commits: [
      {
        commit_hash: "a1b2c3d4",
        author_name: "Alice Developer",
        author_email: "alice@payments.io",
        committed_at: "2025-01-15T10:00:00Z",
        message: "feat(models): introduce initial Order and Payment models (#1)",
        file_changes: [
          { file_path: "src/models/Order.ts", change_type: "added", insertions: 15, deletions: 0 },
        ],
      },
      {
        commit_hash: "e5f6a7b8",
        author_name: "Bob Engineer",
        author_email: "bob@payments.io",
        committed_at: "2025-02-10T14:30:00Z",
        message: "feat(services): implement PaymentService and Stripe connector (#12)",
        file_changes: [
          { file_path: "src/services/PaymentService.ts", change_type: "added", insertions: 22, deletions: 0 },
          { file_path: "src/services/PaymentService.test.ts", change_type: "added", insertions: 18, deletions: 0 },
        ],
      },
      {
        commit_hash: "9c0d1e2f",
        author_name: "Alice Developer",
        author_email: "alice@payments.io",
        committed_at: "2025-03-01T09:15:00Z",
        message: "feat(checkout): add CheckoutService integration (#45)",
        file_changes: [
          { file_path: "src/services/CheckoutService.ts", change_type: "added", insertions: 19, deletions: 0 },
          { file_path: "src/services/PaymentService.ts", change_type: "modified", insertions: 4, deletions: 1 },
        ],
      },
    ],
    pull_requests: [
      {
        number: 1,
        title: "feat(models): introduce initial Order and Payment models",
        body: "Initial schema for order processing.\n\nCloses #80",
        state: "merged",
        author: "Alice Developer",
        labels: ["models", "v1"],
        merged_at: "2025-01-15T10:00:00Z",
      },
      {
        number: 12,
        title: "feat(services): implement PaymentService and Stripe connector",
        body: "Connects Stripe transaction gateway.\n\nFixes #88\nRefs #89",
        state: "merged",
        author: "Bob Engineer",
        labels: ["payment", "stripe"],
        merged_at: "2025-02-10T14:30:00Z",
      },
      {
        number: 45,
        title: "feat(checkout): add CheckoutService integration",
        body: "End-to-end checkout orchestration.\n\nFixes #90",
        state: "merged",
        author: "Alice Developer",
        labels: ["checkout", "epic"],
        merged_at: "2025-03-01T09:15:00Z",
      },
    ],
    issues: [
      {
        number: 80,
        title: "Define core domain models for orders and payments",
        body: "Need typed contracts for order state machine.",
        state: "closed",
        author: "Architect",
        labels: ["domain", "v1"],
        closed_at: "2025-01-15T10:00:00Z",
      },
      {
        number: 88,
        title: "Support Stripe card transactions with idempotent receipts",
        body: "Secure payment processing requirement.",
        state: "closed",
        author: "Product Lead",
        labels: ["feature", "payment"],
        closed_at: "2025-02-10T14:30:00Z",
      },
      {
        number: 89,
        title: "Configure Stripe webhook signature verification",
        body: "Verify webhook signatures to prevent forgery.",
        state: "open",
        author: "Security Officer",
        labels: ["security"],
      },
      {
        number: 90,
        title: "Orchestrate single-click checkout with payment verification",
        body: "Checkout pipeline requirement.",
        state: "closed",
        author: "Product Lead",
        labels: ["epic", "checkout"],
        closed_at: "2025-03-01T09:15:00Z",
      },
    ],
  },
  auth: {
    label: "Authentication & Token Engine",
    desc: "User credential verification, JWT token issuance, and unit tests",
    files: {
      "src/models/User.ts": `export interface User {
  id: string;
  email: string;
  role: 'admin' | 'user';
}`,
      "src/auth/AuthService.ts": `import { User } from '../models/User';
import jwt from 'jsonwebtoken';

export class AuthService {
  async login(email: string, pass: string): Promise<string> {
    return 'token_jwt_xyz';
  }

  verifyToken(token: string): boolean {
    return token.length > 10;
  }
}`,
      "src/auth/AuthService.test.ts": `import { AuthService } from './AuthService';

export const testLogin = async () => {
  const auth = new AuthService();
  return await auth.login('user@domain.com', 'secret');
};`,
    },
    commits: [
      {
        commit_hash: "11aa22bb",
        author_name: "Security Lead",
        author_email: "security@company.com",
        committed_at: "2024-11-20T08:00:00Z",
        message: "feat(auth): initial JWT token issuance and user verification (#101)",
        file_changes: [
          { file_path: "src/models/User.ts", change_type: "added", insertions: 8, deletions: 0 },
          { file_path: "src/auth/AuthService.ts", change_type: "added", insertions: 25, deletions: 0 },
          { file_path: "src/auth/AuthService.test.ts", change_type: "added", insertions: 14, deletions: 0 },
        ],
      },
    ],
    pull_requests: [
      {
        number: 101,
        title: "feat(auth): initial JWT token issuance and user verification",
        body: "Implements HMAC-SHA256 signature verification.\n\nFixes #200",
        state: "merged",
        author: "Security Lead",
        labels: ["security", "auth"],
        merged_at: "2024-11-20T08:00:00Z",
      },
    ],
    issues: [
      {
        number: 200,
        title: "Design stateless JWT token issuance for API auth",
        body: "Ensure tokens can be verified across distributed microservices.",
        state: "closed",
        author: "CISO",
        labels: ["security"],
        closed_at: "2024-11-20T08:00:00Z",
      },
    ],
  },
  python_backend: {
    label: "Python FastAPI Backend",
    desc: "Python classes, async functions, docstrings, and test_*.py test files",
    files: {
      "app/services/analytics.py": `import os
from typing import List, Dict

class AnalyticsEngine:
    """Computes daily platform telemetry and metric trends."""

    def __init__(self, sample_rate: float = 1.0):
        self.sample_rate = sample_rate

    async def compute_aggregates(self, events: List[Dict]) -> Dict:
        """Calculate event summaries."""
        return {"count": len(events)}
`,
      "app/services/test_analytics.py": `from app.services.analytics import AnalyticsEngine

def test_aggregates():
    engine = AnalyticsEngine()
    assert engine.sample_rate == 1.0
`,
    },
    commits: [
      {
        commit_hash: "py_init_01",
        author_name: "Data Engineer",
        author_email: "data@python.org",
        committed_at: "2025-01-01T12:00:00Z",
        message: "feat(analytics): bootstrap analytics aggregation engine",
        file_changes: [
          { file_path: "app/services/analytics.py", change_type: "added", insertions: 15, deletions: 0 },
          { file_path: "app/services/test_analytics.py", change_type: "added", insertions: 10, deletions: 0 },
        ],
      },
    ],
  },
};

export function ArchitectureExplorer({ repository }: ArchitectureExplorerProps) {
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [prefilledInvestigationTarget, setPrefilledInvestigationTarget] = useState<string>("");
  const [historySubTab, setHistorySubTab] = useState<HistorySubTab>("commits");

  // Deep-linkable sections: the URL hash mirrors the active section.
  useEffect(() => {
    const readHash = () => {
      const hash = window.location.hash.replace("#", "");
      const section = new URLSearchParams(window.location.search).get("section");
      const target = HASH_TO_VIEW[hash] ?? HASH_TO_VIEW[section ?? ""];
      if (target) {
        setActiveTab(target.tab);
        if (target.history) setHistorySubTab(target.history);
      }
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  const hashSynced = useRef(false);
  useEffect(() => {
    if (!hashSynced.current) {
      hashSynced.current = true;
      return;
    }
    const next = `#${activeTab === "git_history" ? historySubTab : activeTab}`;
    if (window.location.hash !== next) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${next}`
      );
    }
  }, [activeTab, historySubTab]);
  const [selectedTimelineComponent, setSelectedTimelineComponent] = useState<string>("");
  const [componentSearchTarget, setComponentSearchTarget] = useState<string>("");
  const [topologyFocusPath, setTopologyFocusPath] = useState<string>("");
  const [architecture, setArchitecture] = useState<ArchitectureOverview | null>(null);
  const [symbols, setSymbols] = useState<SymbolItem[]>([]);
  const [symbolQuery, setSymbolQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("");
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [dependencies, setDependencies] = useState<CodeDependencyItem[]>([]);
  const [projectContext, setProjectContext] = useState<ProjectContext | null>(null);
  const [selectedContextComp, setSelectedContextComp] = useState<string>("");
  const [commits, setCommits] = useState<CommitItem[]>([]);
  const [pullRequests, setPullRequests] = useState<PullRequestItem[]>([]);
  const [issues, setIssues] = useState<IssueItem[]>([]);
  const [selectedHistoryFile, setSelectedHistoryFile] = useState<string>("");
  const [fileHistory, setFileHistory] = useState<FileHistoryResponse | null>(null);
  const [historicalTrace, setHistoricalTrace] = useState<HistoricalTraceResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [traceLoading, setTraceLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ingesting, setIngesting] = useState(false);

  // Deterministic Historical Retrieval State
  const [retrievalQuery, setRetrievalQuery] = useState("");
  const [retrievalAuthor, setRetrievalAuthor] = useState("");
  const [retrievalPath, setRetrievalPath] = useState("");
  const [retrievalSymbol, setRetrievalSymbol] = useState("");
  const [retrievalType, setRetrievalType] = useState<"all" | "commit" | "pull_request" | "issue">("all");
  const [retrievalState, setRetrievalState] = useState("");
  const [retrievedEvidence, setRetrievedEvidence] = useState<HistoricalEvidenceRecord[]>([]);
  const [evidenceSummary, setEvidenceSummary] = useState<string>("");
  const [retrievalError, setRetrievalError] = useState<string | null>(null);
  const [symbolHistoryData, setSymbolHistoryData] = useState<SymbolHistoryResponse | null>(null);
  const [retrievalLoading, setRetrievalLoading] = useState(false);

  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedLlm, setCopiedLlm] = useState(false);


  // Custom File Editor state for Ingest tab
  const [customPath, setCustomPath] = useState("src/utils/calculator.ts");
  const [customCode, setCustomCode] = useState(
    `export function calculateSum(a: number, b: number): number {\n  return a + b;\n}`
  );
  const [stagedFiles, setStagedFiles] = useState<Record<string, string>>({});
  const loadSeq = useRef(0);
  const retrievalSeq = useRef(0);

  useEffect(() => {
    loadData();
  }, [repository.id]);

  useEffect(() => {
    if (activeTab !== "symbols") return;
    let cancelled = false;
    fetchRepositorySymbols(
      repository.id,
      symbolQuery || undefined,
      kindFilter || undefined,
      roleFilter || undefined
    ).then((rows) => {
      if (!cancelled) setSymbols(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, symbolQuery, kindFilter, roleFilter, repository.id]);

  useEffect(() => {
    if (activeTab !== "project_context") return;
    let cancelled = false;
    fetchProjectContext(repository.id, selectedContextComp || undefined).then(
      (ctx) => {
        if (!cancelled) setProjectContext(ctx);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedContextComp, repository.id]);

  useEffect(() => {
    if (activeTab === "git_history") {
      loadHistory();
    }
  }, [activeTab, repository.id]);

  useEffect(() => {
    if (!selectedHistoryFile) {
      setFileHistory(null);
      setHistoricalTrace(null);
      setHistoryLoading(false);
      setTraceLoading(false);
      return;
    }
    let cancelled = false;
    setFileHistory(null);
    setHistoricalTrace(null);
    setHistoryLoading(true);
    setTraceLoading(true);
    fetchFileHistory(repository.id, selectedHistoryFile).then((res) => {
      if (cancelled) return;
      setFileHistory(res);
      setHistoryLoading(false);
    });
    fetchHistoricalTrace(repository.id, selectedHistoryFile).then((res) => {
      if (cancelled) return;
      setHistoricalTrace(res);
      setTraceLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedHistoryFile, repository.id]);

  async function loadData() {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [arch, deps, pCtx, cList, prList, issList] = await Promise.all([
        fetchRepositoryArchitecture(repository.id),
        fetchRepositoryDependencies(repository.id),
        fetchProjectContext(repository.id),
        fetchRepositoryCommits(repository.id),
        fetchRepositoryPullRequests(repository.id),
        fetchRepositoryIssues(repository.id),
      ]);
      if (seq !== loadSeq.current) return;
      setArchitecture(arch);
      setDependencies(deps);
      setProjectContext(pCtx);
      setCommits(cList);
      setPullRequests(prList);
      setIssues(issList);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  async function loadHistory() {
    const [cList, prList, issList] = await Promise.all([
      fetchRepositoryCommits(repository.id),
      fetchRepositoryPullRequests(repository.id),
      fetchRepositoryIssues(repository.id),
    ]);
    setCommits(cList);
    setPullRequests(prList);
    setIssues(issList);
  }

  async function handleExecuteRetrieval() {
    const seq = ++retrievalSeq.current;
    setRetrievalLoading(true);
    setRetrievalError(null);
    try {
      const sourceTypes = retrievalType === "all" ? undefined : [retrievalType];
      const res = await retrieveHistoricalEvidence(repository.id, {
        query: retrievalQuery.trim() || undefined,
        author: retrievalAuthor.trim() || undefined,
        filePath: retrievalPath.trim() || undefined,
        symbolName: retrievalSymbol.trim() || undefined,
        sourceTypes: sourceTypes as any,
        limit: 30,
      });
      if (seq !== retrievalSeq.current) return;
      if (res) {
        setRetrievedEvidence(res.evidence);
        setEvidenceSummary(res.summary);
      } else {
        setRetrievalError("Could not run the historical search. Try again.");
      }

      if (retrievalSymbol.trim()) {
        const symRes = await getSymbolHistory(
          repository.id,
          retrievalSymbol.trim(),
          retrievalPath.trim() || undefined
        );
        if (seq !== retrievalSeq.current) return;
        setSymbolHistoryData(symRes);
      } else {
        setSymbolHistoryData(null);
      }
    } catch {
      if (seq === retrievalSeq.current) {
        setRetrievalError("Could not run the historical search. Try again.");
      }
    } finally {
      if (seq === retrievalSeq.current) setRetrievalLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab === "git_history" && historySubTab === "retrieval") {
      handleExecuteRetrieval();
    }
  }, [activeTab, historySubTab, retrievalType, repository.id]);


  async function handleIngestTemplate(templateKey: string) {
    const tpl = TEMPLATES[templateKey];
    if (!tpl) return;
    setIngesting(true);
    setSuccessMsg(null);
    try {
      const arch = await ingestRepositoryFiles(repository.id, tpl.files);
      if (tpl.pull_requests && tpl.pull_requests.length > 0) {
        await ingestRepositoryPullRequests(repository.id, tpl.pull_requests);
      }
      if (tpl.issues && tpl.issues.length > 0) {
        await ingestRepositoryIssues(repository.id, tpl.issues);
      }
      if (tpl.commits && tpl.commits.length > 0) {
        await ingestRepositoryCommits(repository.id, tpl.commits);
      }

      if (arch) {
        setArchitecture(arch);
        await loadData();
        setSuccessMsg(
          `Successfully indexed ${tpl.label} (${arch.symbolCount} symbols, ${tpl.commits?.length || 0} commits, ${tpl.pull_requests?.length || 0} PRs, ${tpl.issues?.length || 0} issues)`
        );
        setTimeout(() => {
          setActiveTab("components");
          setSuccessMsg(null);
        }, 1200);
      }
    } finally {
      setIngesting(false);
    }
  }

  async function handleStageFile() {
    if (!customPath.trim() || !customCode.trim()) return;
    setStagedFiles({
      ...stagedFiles,
      [customPath.trim()]: customCode,
    });
    setCustomPath("");
    setCustomCode("");
  }

  async function handleIngestStaged() {
    if (Object.keys(stagedFiles).length === 0) return;
    setIngesting(true);
    setSuccessMsg(null);
    try {
      const arch = await ingestRepositoryFiles(repository.id, stagedFiles);
      if (arch) {
        setArchitecture(arch);
        setStagedFiles({});
        await loadData();
        setSuccessMsg(`Indexed ${arch.fileCount} custom files (${arch.symbolCount} symbols)!`);
        setTimeout(() => {
          setActiveTab("components");
          setSuccessMsg(null);
        }, 1200);
      }
    } finally {
      setIngesting(false);
    }
  }

  type AreaMode = {
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    tab: TabId;
    history?: HistorySubTab;
    count?: number;
    hidden?: boolean;
  };

  const workAreas: Array<{
    id: Exclude<AreaId, "ingest">;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    modes: AreaMode[];
  }> = [
    { id: "overview", label: "Overview", icon: Compass, modes: [] },
    {
      id: "structure",
      label: "Structure",
      icon: Boxes,
      modes: [
        {
          id: "components",
          label: "Components",
          icon: Boxes,
          tab: "components",
          count: architecture?.majorComponents.length,
        },
        {
          id: "symbols",
          label: "Symbols",
          icon: Code2,
          tab: "symbols",
          count: architecture?.symbolCount,
          hidden: true,
        },
        {
          id: "relationships",
          label: "Relationships",
          icon: Network,
          tab: "relationships",
          count: architecture?.relationships.length,
          hidden: true,
        },
        {
          id: "c4_export",
          label: "C4 diagrams",
          icon: Layers,
          tab: "c4_export",
          hidden: true,
        },
      ],
    },
    {
      id: "history",
      label: "History",
      icon: History,
      modes: [
        {
          id: "timeline",
          label: "Timeline",
          icon: History,
          tab: "timeline",
        },
        {
          id: "commits",
          label: "Commits",
          icon: GitCommit,
          tab: "git_history",
          history: "commits",
          count: commits.length,
        },
        {
          id: "trace",
          label: "Trace lineage",
          icon: GitMerge,
          tab: "git_history",
          history: "trace",
          hidden: true,
        },
        {
          id: "prs",
          label: "Pull requests",
          icon: GitPullRequest,
          tab: "git_history",
          history: "prs",
          count: pullRequests.length,
        },
        {
          id: "issues",
          label: "Issues",
          icon: CircleDot,
          tab: "git_history",
          history: "issues",
          count: issues.length,
        },
        {
          id: "retrieval",
          label: "Search",
          icon: Search,
          tab: "git_history",
          history: "retrieval",
          hidden: true,
        },
      ],
    },
    {
      id: "context",
      label: "Decisions",
      icon: BookOpen,
      modes: [
        {
          id: "engineering",
          label: "Engineering context",
          icon: BookOpen,
          tab: "engineering",
        },
        {
          id: "project_context",
          label: "Agent context",
          icon: FileText,
          tab: "project_context",
          hidden: true,
        },
      ],
    },
    { id: "investigation", label: "Investigation", icon: Target, modes: [] },
  ];

  const areaDescription: Record<Exclude<AreaId, "ingest">, string> = {
    overview:
      "What this repository is, how healthy it looks, and where the risk sits.",
    structure:
      "Where the code lives: components, coupling, and the map you pick a target from.",
    history:
      "When and why each part changed — timeline, commits, pull requests, and issues.",
    context:
      "The rules and architecture decisions the code must respect.",
    investigation:
      "Preview what a proposed change would disturb before you make it.",
  };

  const activeAreaId = AREA_FOR_TAB[activeTab];
  const activeArea = workAreas.find((area) => area.id === activeAreaId);
  const activeMode = activeArea?.modes.find(
    (mode) => activeTab === mode.tab && (!mode.history || historySubTab === mode.history)
  );
  const visibleModes = activeArea?.modes.filter((mode) => !mode.hidden) ?? [];
  const areaLabel =
    activeTab === "ingest" ? "Add / index code" : activeArea?.label ?? "Overview";

  const openArea = (area: (typeof workAreas)[number]) => {
    const first = area.modes[0];
    if (!first) {
      setActiveTab(area.id as TabId);
      return;
    }
    setActiveTab(first.tab);
    if (first.history) setHistorySubTab(first.history);
  };

  const openMode = (mode: AreaMode) => {
    setActiveTab(mode.tab);
    if (mode.history) setHistorySubTab(mode.history);
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[232px_minmax(0,1fr)]">
      {/* Work-area rail */}
      <aside className="self-start lg:sticky lg:top-[76px]">
        <nav
          aria-label="Work areas"
          className="border border-rule border-t-2 border-t-ink bg-panel"
        >
          <div className="flex items-center justify-between border-b border-rule px-3 py-2">
            <span className="log-label">Legend</span>
            <span className="font-mono text-2xs text-ink-dim">5 areas</span>
          </div>
          <div className="flex flex-wrap lg:block lg:overflow-visible">
            <ul className="flex flex-wrap lg:block lg:py-1">
              {workAreas.map((area) => {
                const Icon = area.icon;
                const active = activeAreaId === area.id;
                const tone =
                  area.id === "overview"
                    ? "bg-ink"
                    : area.id === "structure"
                      ? "bg-silt"
                      : area.id === "history"
                        ? "bg-ochre"
                        : area.id === "context"
                          ? "bg-verd"
                          : "bg-iron";
                return (
                  <li key={area.id} className="shrink-0 lg:shrink">
                    <button
                      type="button"
                      onClick={() => openArea(area)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 whitespace-nowrap px-3 py-2 text-left text-xs transition-colors lg:w-full lg:py-1.5",
                        active
                          ? "bg-ochre/10 font-semibold text-ochre"
                          : "text-ink-dim hover:bg-panel-2 hover:text-ink"
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn("h-0.5 w-4 shrink-0", tone)}
                      />
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {area.label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex w-full shrink-0 border-t border-rule pt-1 lg:mt-1.5 lg:block lg:w-auto lg:border-l-0 lg:border-t lg:border-rule-soft lg:pt-1.5">
              <p className="hidden px-3 pb-1 lg:block">
                <span className="log-label">Utility</span>
              </p>
              <button
                type="button"
                onClick={() => setActiveTab("ingest")}
                aria-current={activeTab === "ingest" ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 whitespace-nowrap px-3 py-2 text-left text-xs transition-colors lg:w-full lg:py-1.5",
                  activeTab === "ingest"
                    ? "bg-ochre/10 font-semibold text-ochre"
                    : "text-ink-dim hover:bg-panel-2 hover:text-ink"
                )}
              >
                <span aria-hidden className="hidden w-4 shrink-0 lg:block" />
                <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  Add / index code
                </span>
              </button>
            </div>
          </div>
        </nav>
      </aside>

      {/* Section body */}
      <div className="min-w-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="shrink-0 text-base font-semibold tracking-tight text-ink">
              {areaLabel}
            </h2>
            {activeMode && (
              <>
                <span aria-hidden className="text-ink-faint">
                  /
                </span>
                <span className="truncate text-xs font-medium text-ink-dim">
                  {activeMode.label}
                </span>
              </>
            )}
            <span aria-hidden className="hidden text-ink-faint sm:inline">
              /
            </span>
            <span className="hidden truncate font-mono text-2xs text-ink-faint sm:inline">
              {repository.fullName}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden font-mono text-2xs tabular-nums text-ink-faint md:inline">
              {architecture?.fileCount ?? repository.fileCount} files ·{" "}
              {architecture?.symbolCount ?? repository.symbolCount} symbols
            </span>
            <Lamp
              tone={repository.status === "ready" ? "verd" : "warn"}
              label={repository.status}
            />
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className={cn(
                buttonClass({ variant: "ghost", size: "sm" }),
                "h-7 w-7 p-0"
              )}
              title="Refresh repository data"
              aria-label="Refresh repository data"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              />
            </button>
          </div>
        </div>

        {activeAreaId !== "ingest" && (
          <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <p className="max-w-2xl text-xs leading-relaxed text-ink-dim">
              {areaDescription[activeAreaId]}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {activeAreaId === "structure" && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab("symbols")}
                    className={cn(
                      buttonClass({ variant: "ghost", size: "sm" }),
                      activeTab === "symbols" && "bg-panel-2 text-ink"
                    )}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    Find symbol
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("relationships")}
                    className={cn(
                      buttonClass({ variant: "ghost", size: "sm" }),
                      activeTab === "relationships" && "bg-panel-2 text-ink"
                    )}
                  >
                    <Network className="h-3.5 w-3.5" />
                    Relationships
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("c4_export")}
                    className={cn(
                      buttonClass({ variant: "ghost", size: "sm" }),
                      activeTab === "c4_export" && "bg-panel-2 text-ink"
                    )}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    C4 diagrams
                  </button>
                </>
              )}
              {activeAreaId === "history" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("git_history");
                      setHistorySubTab("retrieval");
                    }}
                    className={cn(
                      buttonClass({ variant: "ghost", size: "sm" }),
                      activeTab === "git_history" &&
                        historySubTab === "retrieval" &&
                        "bg-panel-2 text-ink"
                    )}
                  >
                    <Search className="h-3.5 w-3.5" />
                    Search
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("git_history");
                      setHistorySubTab("trace");
                    }}
                    className={cn(
                      buttonClass({ variant: "ghost", size: "sm" }),
                      activeTab === "git_history" &&
                        historySubTab === "trace" &&
                        "bg-panel-2 text-ink"
                    )}
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    Trace lineage
                  </button>
                </>
              )}
              {activeAreaId === "context" && (
                <button
                  type="button"
                  onClick={() => setActiveTab("project_context")}
                  className={cn(
                    buttonClass({ variant: "ghost", size: "sm" }),
                    activeTab === "project_context" && "bg-panel-2 text-ink"
                  )}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Agent context
                </button>
              )}
            </div>
          </div>
        )}

        {visibleModes.length > 1 && (
          <nav
            aria-label={`${activeArea?.label ?? "Section"} views`}
            className="mb-4 flex overflow-x-auto border border-rule bg-panel"
          >
            {visibleModes.map((mode) => {
              const ModeIcon = mode.icon;
              const selected = activeMode?.id === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => openMode(mode)}
                  aria-current={selected ? "page" : undefined}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 whitespace-nowrap border-r border-rule px-3 py-2 text-xs transition-colors last:border-r-0",
                    selected
                      ? "bg-ochre/10 font-semibold text-ochre"
                      : "text-ink-dim hover:bg-panel-2 hover:text-ink"
                  )}
                >
                  <ModeIcon className="h-3.5 w-3.5" />
                  {mode.label}
                  {mode.count !== undefined && mode.count > 0 && (
                    <span
                      className={cn(
                        "font-mono text-3xs tabular-nums",
                        selected ? "text-ochre/75" : "text-ink-faint"
                      )}
                    >
                      {mode.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        {successMsg && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 flex items-center gap-2 border border-verd/30 bg-verd/10 px-3 py-2 text-2xs text-verd"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {successMsg}
          </div>
        )}

        <div className="min-h-[320px]">

        {activeTab === "overview" ? (
          <RepositoryOverviewViewer
            repository={repository}
            architecture={architecture}
            onNavigateTab={(tab, targetFile) => {
              if (targetFile) {
                setPrefilledInvestigationTarget(targetFile);
              }
              setActiveTab(tab as any);
            }}
          />
        ) : loading ? (
          <div className="py-12 text-center text-ink-faint text-sm">
            Loading architecture graph...
          </div>
        ) : activeTab === "components" ? (
          <div>
            {!architecture ? (
              <div role="alert" className="py-12 text-center text-ink-dim text-sm space-y-3">
                <p>Could not load architecture data for this repository.</p>
                <button
                  type="button"
                  onClick={() => loadData()}
                  className={buttonClass({ variant: "quiet", size: "sm" })}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Try again
                </button>
              </div>
            ) : architecture.majorComponents.length === 0 ? (
              <div className="py-12 text-center">
                <FolderTree className="w-8 h-8 text-ink-faint mx-auto mb-3" />
                <p className="text-ink-dim text-sm font-medium">No components indexed yet.</p>
                <p className="text-ink-faint text-xs mt-1">
                  Click the <strong>&quot;Add / Index Code&quot;</strong> tab to load templates or custom code.
                </p>
                <button
                  onClick={() => setActiveTab("ingest")}
                  className="mt-4 px-4 py-2 bg-ochre hover:bg-ochre-bright text-on-accent rounded-sm text-xs font-medium transition"
                >
                  Choose Repository Template
                </button>
              </div>
            ) : (
              <ComponentExplorerViewer
                repository={repository}
                architecture={architecture}
                initialSearchQuery={componentSearchTarget}
                onNavigateTab={(tab, target) => {
                  if (tab === "investigation" && target) {
                    setPrefilledInvestigationTarget(target);
                  }
                  setActiveTab(tab as any);
                }}
                onSelectComponentForContext={(path) => {
                  setSelectedContextComp(path);
                  setActiveTab("project_context");
                }}
                onSelectComponentForTimeline={(path) => {
                  setSelectedTimelineComponent(path);
                  setActiveTab("timeline");
                }}
              />
            )}
          </div>
        ) : activeTab === "timeline" ? (
          /* Dedicated Evolution Timeline & Milestones Tab (PH6-03) */
          <div>
            <HistoricalTimelineViewer
              repository={repository}
              architecture={architecture}
              initialComponentPath={selectedTimelineComponent || "all"}
              onSelectComponent={(p) => setSelectedTimelineComponent(p)}
              onNavigateToPR={(pr) => {
                setHistorySubTab("prs");
                setActiveTab("git_history");
              }}
              onNavigateToIssue={(iss) => {
                setHistorySubTab("issues");
                setActiveTab("git_history");
              }}
              onInvestigateFiles={(files) => {
                setPrefilledInvestigationTarget(files.join(", "));
                setActiveTab("investigation");
              }}
            />
          </div>
        ) : activeTab === "symbols" ? (
          <div>
            {/* Search & Filters */}
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-ink-dim absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Filter symbols by name (e.g. AuthService, processPayment)..."
                  value={symbolQuery}
                  onChange={(e) => setSymbolQuery(e.target.value)}
                  className="w-full bg-well border border-rule rounded-sm pl-9 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-ochre"
                />
              </div>
              <select
                aria-label="Symbol kind filter"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
                className="bg-well border border-rule rounded-sm px-3 py-1.5 text-xs text-ink-dim focus:outline-none focus:border-ochre"
              >
                <option value="">All Symbol Kinds</option>
                <option value="class">Classes</option>
                <option value="function">Functions</option>
                <option value="interface">Interfaces</option>
                <option value="type">Types</option>
                <option value="method">Methods</option>
              </select>
              <select
                aria-label="Architectural role filter"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="bg-well border border-rule rounded-sm px-3 py-1.5 text-xs text-ink-dim focus:outline-none focus:border-ochre"
              >
                <option value="">All Architectural Roles</option>
                <option value="controller">Controllers</option>
                <option value="service">Services</option>
                <option value="repository">Repositories</option>
                <option value="entity">Entities</option>
                <option value="middleware">Middleware</option>
                <option value="utility">Utilities</option>
              </select>
            </div>

            {/* Symbols Table */}
            <div className="border border-rule overflow-x-auto">
              <table className="w-full text-left text-xs text-ink-dim">
                <thead className="bg-well text-ink-dim font-semibold border-b border-rule text-3xs uppercase tracking-label">
                  <tr>
                    <th className="p-3">Symbol</th>
                    <th className="p-3">Role</th>
                    <th className="p-3">Kind</th>
                    <th className="p-3">Signature</th>
                    <th className="p-3 text-right">Lines</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule/60 bg-panel">
                  {symbols.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-ink-faint">
                        No symbols match your filter.
                      </td>
                    </tr>
                  ) : (
                    symbols.map((sym) => (
                      <tr key={sym.id} className="hover:bg-panel-2/30 transition font-mono">
                        <td className="p-3 font-semibold text-ink">{sym.name}</td>
                        <td className="p-3">
                          {sym.architecturalRole ? (
                            <span
                              className={`px-2 py-0.5 rounded-sm text-3xs uppercase font-bold border ${
                                sym.architecturalRole === "controller"
                                  ? "bg-silt/10 text-silt border-silt/30"
                                  : sym.architecturalRole === "service"
                                  ? "bg-silt/10 text-silt border-silt/30"
                                  : sym.architecturalRole === "repository"
                                  ? "bg-panel text-warn border-warn/30"
                                  : sym.architecturalRole === "entity"
                                  ? "bg-verd/10 text-verd border-verd/30"
                                  : sym.architecturalRole === "middleware"
                                  ? "bg-panel text-iron border-iron/30"
                                  : "bg-panel-2 text-ink-dim border-rule"
                              }`}
                            >
                              {sym.architecturalRole}
                            </span>
                          ) : (
                            <span className="text-ink-faint">—</span>
                          )}
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded-sm text-3xs uppercase font-bold bg-panel-2 text-ink-dim border border-rule">
                            {sym.kind}
                          </span>
                        </td>
                        <td className="p-3 text-ink-dim truncate max-w-xs">{sym.signature || "—"}</td>
                        <td className="p-3 text-right text-ink-faint">
                          {sym.lineStart}-{sym.lineEnd}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : activeTab === "relationships" ? (
          <div>
            {!architecture || architecture.relationships.length === 0 ? (
              <div className="py-12 text-center text-ink-faint text-sm">
                No relationship edges discovered yet.
              </div>
            ) : (
              <div className="divide-y divide-rule-soft border border-rule bg-panel">
                {topologyFocusPath && (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-ochre/5 px-3 py-2 text-xs">
                    <span className="text-ink-dim">
                      Focused on edges touching{" "}
                      <span className="font-mono text-ochre">{topologyFocusPath}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setTopologyFocusPath("")}
                      className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
                    >
                      Clear focus
                    </button>
                  </div>
                )}
                {architecture.relationships.map((rel, idx) => {
                  const isFocused =
                    !!topologyFocusPath &&
                    (rel.sourcePath === topologyFocusPath ||
                      rel.targetPath === topologyFocusPath);
                  return (
                  <div
                    key={idx}
                    className={`grid grid-cols-1 items-center gap-2 px-3 py-2.5 text-xs sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] ${
                      isFocused ? "bg-ochre/5" : ""
                    }`}
                  >
                    <div className="flex min-w-0 items-baseline gap-2 font-mono">
                      <span className="truncate font-semibold text-ink">{rel.sourceName}</span>
                      <span className="truncate text-2xs text-ink-faint">({rel.sourcePath})</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide ${
                          rel.type === "tested_by"
                            ? "border border-verd/30 bg-verd/10 text-verd"
                            : "border border-rule bg-panel-2 text-ink-dim"
                        }`}
                      >
                        {rel.type}
                      </span>
                      <span className="bg-panel-2 px-1.5 py-0.5 font-mono text-2xs tabular-nums text-ink-dim">
                        {rel.confidence ? `${Math.round(rel.confidence * 100)}%` : "100%"}
                      </span>
                    </div>

                    <div className="flex min-w-0 items-baseline gap-2 font-mono sm:justify-end">
                      <span className="truncate font-semibold text-ink-dim">{rel.targetName}</span>
                      <span className="truncate text-2xs text-ink-faint">({rel.targetPath})</span>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : activeTab === "git_history" ? (
          /* History record views */
          <div className="space-y-6">
            {/* Commits */}
            {historySubTab === "commits" && (
              <div className="space-y-4">
                {commits.length === 0 ? (
                  <div className="py-12 text-center">
                    <History className="w-8 h-8 text-ink-faint mx-auto mb-3" />
                    <p className="text-ink-dim text-sm font-medium">No Git commits indexed yet.</p>
                    <p className="text-ink-faint text-xs mt-1">
                      Connect a public GitHub repository or load an architecture template.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {commits.map((c) => (
                      <div
                        key={c.id || c.commitHash}
                        className="p-4 rounded-none bg-panel border border-rule hover:border-ink-faint transition space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="min-w-0 space-y-1">
                            <div className="break-words text-xs font-semibold text-ink leading-snug">
                              {c.message}
                            </div>
                            <div className="flex items-center gap-3 text-2xs text-ink-dim flex-wrap">
                              <span className="flex items-center gap-1">
                                <User className="w-3 h-3 text-ink-faint" />
                                {c.authorName}
                              </span>
                              <span className="flex items-center gap-1">
                                <Calendar className="w-3 h-3 text-ink-faint" />
                                {c.committedAt.slice(0, 10)}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {c.commitIntent && (
                              <span
                                className={`text-3xs uppercase font-mono px-1.5 py-0.5 rounded-sm font-semibold border ${
                                  c.commitIntent === "bugfix" || c.commitIntent === "security_patch"
                                    ? "bg-panel text-iron border-iron/30"
                                    : c.commitIntent === "feature"
                                    ? "bg-verd/10 text-verd border-verd/30"
                                    : c.commitIntent === "refactor"
                                    ? "bg-panel text-warn border-warn/30"
                                    : "bg-panel-2 text-ink-dim border-rule"
                                }`}
                              >
                                {c.commitIntent}
                              </span>
                            )}
                            {c.isDefectFix && (
                              <span className="inline-flex items-center gap-1 rounded-sm border border-iron/30 bg-panel px-1.5 py-0.5 font-mono text-3xs font-semibold text-iron" title="Defect repair">
                                <Bug className="h-3 w-3" />
                                Defect fix
                              </span>
                            )}
                            <span className="font-mono text-2xs px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule">
                              {c.commitHash.slice(0, 7)}
                            </span>
                            {c.insertions !== undefined && (
                              <span className="text-3xs font-mono text-verd">+{c.insertions}</span>
                            )}
                            {c.deletions !== undefined && (
                              <span className="text-3xs font-mono text-iron">-{c.deletions}</span>
                            )}
                          </div>
                        </div>

                        {/* Linked PRs & Issues Badges */}
                        {((c.linkedPullRequests && c.linkedPullRequests.length > 0) ||
                          (c.linkedIssues && c.linkedIssues.length > 0)) && (
                          <div className="pt-2 border-t border-rule flex items-center gap-2 flex-wrap">
                            <span className="text-2xs text-ink-faint font-medium">Trace Links:</span>
                            {c.linkedPullRequests?.map((pr, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setHistorySubTab("prs")}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-silt/10 hover:bg-silt/10 text-silt border border-silt/30 text-3xs font-mono cursor-pointer transition"
                                title={pr.title || `PR #${pr.prNumber}`}
                              >
                                <GitPullRequest className="w-3 h-3 text-silt" />
                                PR #{pr.prNumber} ({pr.linkType})
                              </button>
                            ))}
                            {c.linkedIssues?.map((iss, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setHistorySubTab("issues")}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-verd/10 hover:bg-verd/10 text-verd border border-verd/30 text-3xs font-mono cursor-pointer transition"
                                title={iss.title || `Issue #${iss.issueNumber}`}
                              >
                                <CircleDot className="w-3 h-3 text-verd" />
                                Issue #{iss.issueNumber} ({iss.linkType})
                              </button>
                            ))}
                          </div>
                        )}

                        {c.fileChanges && c.fileChanges.length > 0 && (
                          <div className="pt-1 flex items-center gap-2 flex-wrap">
                            <span className="text-2xs text-ink-faint">Changed Files:</span>
                            {c.fileChanges.map((fc, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => {
                                  setSelectedHistoryFile(fc.filePath);
                                  setHistorySubTab("trace");
                                }}
                                className="inline-flex max-w-full cursor-pointer items-center truncate px-1.5 py-0.5 rounded-sm bg-panel hover:bg-panel-2 text-ink-dim font-mono text-3xs border border-rule hover:border-rule transition"
                              >
                                {fc.filePath} ({fc.changeType})
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Provenance Trace Sub-Tab */}
            {historySubTab === "trace" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4 p-4 bg-panel border border-rule rounded-none">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-ink">Select File to Trace Lineage</div>
                    <div className="text-2xs text-ink-dim">
                      Discovers the introducing commit, evolution diffs, linked PRs, and resolving issues.
                    </div>
                  </div>
                  {architecture && (
                    <select
                      aria-label="Lineage file"
                      value={selectedHistoryFile}
                      onChange={(e) => setSelectedHistoryFile(e.target.value)}
                      className="bg-well border border-rule text-ink text-xs rounded-sm px-3 py-1.5 focus:outline-none focus:border-ochre font-mono"
                    >
                      <option value="">Select File to Inspect</option>
                      {selectedHistoryFile &&
                        !architecture.majorComponents.some(
                          (c) => c.path === selectedHistoryFile
                        ) && (
                          <option value={selectedHistoryFile}>
                            {selectedHistoryFile}
                          </option>
                        )}
                      {architecture.majorComponents.map((c) => (
                        <option key={c.path} value={c.path}>
                          {c.path} ({c.name})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {selectedHistoryFile ? (
                  <div className="space-y-4">
                    {/* File Header & Introducing Commit */}
                    <div className="p-4 rounded-none bg-panel border border-ochre/30 space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <FileCode className="w-4 h-4 text-ochre" />
                          <span className="text-xs font-semibold text-ink font-mono">{selectedHistoryFile}</span>
                        </div>
                        <span className="text-2xs px-2 py-0.5 rounded-sm bg-ochre/10 text-ochre border border-ochre/20">
                          {historicalTrace
                            ? `${historicalTrace.totalCommits} commits • ${historicalTrace.totalPullRequests} PRs • ${historicalTrace.totalIssues} issues`
                            : "Loading trace..."}
                        </span>
                      </div>

                      {fileHistory?.introducingCommit && (
                        <div className="p-3 bg-verd/10 border border-verd/30 rounded-sm flex items-start gap-3">
                          <CheckCircle2 className="w-4 h-4 text-verd flex-shrink-0 mt-0.5" />
                          <div>
                            <div className="text-xs font-bold text-verd flex items-center gap-2">
                              Introducing Commit (Origin)
                              <span className="font-mono text-3xs px-1.5 py-0.5 rounded-sm bg-verd/10 text-verd">
                                {fileHistory.introducingCommit.commit_hash.slice(0, 7)}
                              </span>
                            </div>
                            <div className="text-xs text-ink mt-1 font-medium">
                              {fileHistory.introducingCommit.message}
                            </div>
                            <div className="text-2xs text-ink-dim mt-1 flex items-center gap-3">
                              <span>Author: <strong>{fileHistory.introducingCommit.author_name}</strong></span>
                              <span>Date: {fileHistory.introducingCommit.committed_at.slice(0, 10)}</span>
                              <span className="text-verd font-mono">+{fileHistory.introducingCommit.insertions} lines</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Step-by-Step Provenance Lineage */}
                    {historicalTrace && (
                      <div className="space-y-3">
                        <h5 className="text-xs font-semibold text-ink-dim uppercase tracking-wider">
                          Code &rarr; Commit &rarr; PR &rarr; Issue Trace Lineage
                        </h5>

                        {historicalTrace.traceChain.map((step, idx) => (
                          <div
                            key={idx}
                            className="p-4 rounded-none bg-well border border-rule space-y-3"
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded-sm text-3xs font-bold uppercase ${
                                    step.changeType === "added"
                                      ? "bg-verd/10 text-verd border border-verd/20"
                                      : "bg-silt/10 text-silt border border-silt/20"
                                  }`}
                                >
                                  {step.changeType}
                                </span>
                                <span className="font-mono text-xs font-semibold text-ink">
                                  {step.commitHash.slice(0, 7)}
                                </span>
                                <span className="text-xs text-ink-dim font-medium">
                                  {step.message}
                                </span>
                              </div>
                              <span className="text-2xs text-ink-faint">
                                {step.committedAt.slice(0, 10)} by {step.authorName}
                              </span>
                            </div>

                            {/* Chain Nodes */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-rule">
                              {/* Linked PRs */}
                              <div className="p-2.5 rounded-sm bg-silt/20 border border-silt/20 space-y-1.5">
                                <div className="text-3xs font-bold uppercase text-silt flex items-center gap-1.5">
                                  <GitPullRequest className="w-3 h-3" />
                                  Linked Pull Request ({step.linkedPullRequests.length})
                                </div>
                                {step.linkedPullRequests.length === 0 ? (
                                  <div className="text-2xs text-ink-faint italic">Direct commit (no PR)</div>
                                ) : (
                                  step.linkedPullRequests.map((pr: any, pIdx: number) => (
                                    <div key={pIdx} className="text-xs space-y-0.5">
                                      <div className="text-silt font-semibold flex items-center gap-1.5">
                                        PR #{pr.number}: {pr.title}
                                        <span className="text-3xs px-1.5 py-0.5 rounded-sm bg-silt/10 text-silt uppercase">
                                          {pr.state}
                                        </span>
                                      </div>
                                      {pr.linked_issues && pr.linked_issues.length > 0 && (
                                        <div className="text-3xs text-verd">
                                          Resolves: {pr.linked_issues.map((i: any) => `#${i.number}`).join(", ")}
                                        </div>
                                      )}
                                    </div>
                                  ))
                                )}
                              </div>

                              {/* Linked Issues */}
                              <div className="p-2.5 rounded-sm bg-verd/20 border border-verd/20 space-y-1.5">
                                <div className="text-3xs font-bold uppercase text-verd flex items-center gap-1.5">
                                  <CircleDot className="w-3 h-3" />
                                  Linked Issue / Requirement ({step.linkedIssues.length})
                                </div>
                                {step.linkedIssues.length === 0 ? (
                                  <div className="text-2xs text-ink-faint italic">No direct issue closure tagged</div>
                                ) : (
                                  step.linkedIssues.map((iss: any, iIdx: number) => (
                                    <div key={iIdx} className="text-xs space-y-0.5">
                                      <div className="text-verd font-semibold flex items-center gap-1.5">
                                        Issue #{iss.number}: {iss.title}
                                        <span className="text-3xs px-1.5 py-0.5 rounded-sm bg-verd/10 text-verd uppercase">
                                          {iss.state}
                                        </span>
                                      </div>
                                      <div className="text-3xs text-ink-dim">
                                        Link Type: <strong>{iss.link_type}</strong>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="border border-dashed border-rule px-6 py-14 text-center">
                    <p className="text-sm font-medium text-ink-dim">No lineage selected</p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-ink-faint">
                      Select a component file above to inspect its full Code &rarr; Commit &rarr; PR &rarr; Issue lineage.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Pull Requests Sub-Tab */}
            {historySubTab === "prs" && (
              <div className="space-y-3">
                {pullRequests.length === 0 ? (
                  <div className="py-12 text-center text-ink-faint text-sm">
                    No pull requests indexed yet. Connect a public GitHub repository or load a template.
                  </div>
                ) : (
                  pullRequests.map((pr) => (
                    <div
                      key={pr.id || pr.number}
                      className="p-4 rounded-none bg-panel border border-rule space-y-2.5 hover:border-ink-faint transition"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <GitPullRequest className="w-4 h-4 shrink-0 text-silt" />
                            <span className="break-words text-xs font-bold text-ink">
                              PR #{pr.number}: {pr.title}
                            </span>
                            <span
                              className={`text-3xs px-2 py-0.5 rounded-sm font-bold uppercase ${
                                pr.state === "merged"
                                  ? "bg-verd/10 text-verd border border-verd/20"
                                  : pr.state === "closed"
                                  ? "bg-panel text-iron border border-iron/20"
                                  : "bg-silt/10 text-silt border border-silt/20"
                              }`}
                            >
                              {pr.state}
                            </span>
                          </div>
                          {pr.body && (
                            <p className="break-words text-xs text-ink-dim line-clamp-2">{pr.body}</p>
                          )}
                          <div className="flex items-center gap-3 text-2xs text-ink-faint pt-1">
                            <span>Author: <strong>{pr.author}</strong></span>
                            {pr.mergedAt && (
                              <span>Merged: {pr.mergedAt.slice(0, 10)}</span>
                            )}
                          </div>
                        </div>

                        {pr.labels && pr.labels.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap justify-end">
                            {pr.labels.map((lbl, idx) => (
                              <span
                                key={idx}
                                className="text-3xs px-1.5 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule font-mono"
                              >
                                {lbl}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Linked Issues */}
                      {pr.linkedIssues && pr.linkedIssues.length > 0 && (
                        <div className="pt-2 border-t border-rule flex items-center gap-2 flex-wrap">
                          <span className="text-2xs text-ink-faint">Resolves Issues:</span>
                          {pr.linkedIssues.map((iss, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setHistorySubTab("issues")}
                              className="cursor-pointer text-3xs px-2 py-0.5 rounded-sm bg-verd/10 text-verd border border-verd/30 font-mono flex items-center gap-1"
                            >
                              <CircleDot className="w-2.5 h-2.5" />
                              Issue #{iss.issueNumber} ({iss.linkType})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Issues Sub-Tab */}
            {historySubTab === "issues" && (
              <div className="space-y-3">
                {issues.length === 0 ? (
                  <div className="py-12 text-center text-ink-faint text-sm">
                    No issues indexed yet. Connect a public GitHub repository or load a template.
                  </div>
                ) : (
                  issues.map((issue) => (
                    <div
                      key={issue.id || issue.number}
                      className="p-4 rounded-none bg-panel border border-rule space-y-2.5 hover:border-ink-faint transition"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <CircleDot className="w-4 h-4 shrink-0 text-verd" />
                            <span className="break-words text-xs font-bold text-ink">
                              Issue #{issue.number}: {issue.title}
                            </span>
                            <span
                              className={`text-3xs px-2 py-0.5 rounded-sm font-bold uppercase ${
                                issue.state === "closed"
                                  ? "bg-verd/10 text-verd border border-verd/20"
                                  : "bg-panel text-warn border border-warn/20"
                              }`}
                            >
                              {issue.state}
                            </span>
                          </div>
                          {issue.body && (
                            <p className="break-words text-xs text-ink-dim line-clamp-2">{issue.body}</p>
                          )}
                          <div className="flex items-center gap-3 text-2xs text-ink-faint pt-1">
                            <span>Author: <strong>{issue.author}</strong></span>
                            {issue.closedAt && (
                              <span>Closed: {issue.closedAt.slice(0, 10)}</span>
                            )}
                          </div>
                        </div>

                        {issue.labels && issue.labels.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap justify-end">
                            {issue.labels.map((lbl, idx) => (
                              <span
                                key={idx}
                                className="text-3xs px-1.5 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule font-mono"
                              >
                                {lbl}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Linked PRs */}
                      {issue.linkedPullRequests && issue.linkedPullRequests.length > 0 && (
                        <div className="pt-2 border-t border-rule flex items-center gap-2 flex-wrap">
                          <span className="text-2xs text-ink-faint">Addressed in PR:</span>
                          {issue.linkedPullRequests.map((pr, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setHistorySubTab("prs")}
                              className="cursor-pointer text-3xs px-2 py-0.5 rounded-sm bg-silt/10 text-silt border border-silt/30 font-mono flex items-center gap-1"
                            >
                              <GitPullRequest className="w-2.5 h-2.5" />
                              PR #{pr.prNumber} ({pr.linkType})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Historical Retrieval & Evidence Sub-Tab */}
            {historySubTab === "retrieval" && (
              <div className="space-y-6">
                {/* Search & Filter Header Box */}
                <div className="p-5 rounded-none bg-panel border border-rule space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-silt/10 border border-silt/20 rounded-sm text-silt">
                        <Target className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-xs font-semibold text-ink">
                          Deterministic Historical Retrieval Engine
                        </h3>
                        <p className="text-2xs text-ink-dim">
                          Multi-attribute querying across Commits, Pull Requests, and Issues without LLM invocation.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-3xs px-2 py-0.5 rounded-sm bg-silt/10 text-silt border border-silt/20 font-mono">
                        Zero LLM Calls &bull; 100% Deterministic
                      </span>
                    </div>
                  </div>

                  {/* Main Query Bar */}
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-ink-faint absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={retrievalQuery}
                        onChange={(e) => setRetrievalQuery(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleExecuteRetrieval()}
                        placeholder="Search commit messages, PR titles/bodies, and issue descriptions (e.g. 'stripe payment', 'fix: crash', '#45')..."
                        className="w-full bg-panel border border-rule rounded-sm pl-9 pr-4 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-silt font-mono"
                      />
                    </div>
                    <button
                      onClick={handleExecuteRetrieval}
                      disabled={retrievalLoading}
                      className="px-4 py-2 bg-ochre hover:bg-ochre-bright disabled:opacity-50 text-on-accent rounded-sm text-xs font-semibold transition flex items-center gap-1.5"
                    >
                      {retrievalLoading ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Target className="w-3.5 h-3.5" />
                      )}
                      <span>{retrievalLoading ? "Searching..." : "Retrieve"}</span>
                    </button>
                  </div>

                  {/* Advanced Multi-Attribute Filters Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-rule">
                    <div>
                      <label className="text-2xs font-medium text-ink-dim block mb-1">
                        Symbol Scope:
                      </label>
                      <input
                        type="text"
                        value={retrievalSymbol}
                        onChange={(e) => setRetrievalSymbol(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleExecuteRetrieval()}
                        placeholder="Symbol name (e.g. Order, processPayment)..."
                        className="w-full bg-panel border border-rule rounded-sm px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-silt font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-2xs font-medium text-ink-dim block mb-1">
                        Component / File Path:
                      </label>
                      <input
                        type="text"
                        value={retrievalPath}
                        onChange={(e) => setRetrievalPath(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleExecuteRetrieval()}
                        placeholder="Path prefix (e.g. src/services, app/)..."
                        className="w-full bg-panel border border-rule rounded-sm px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-silt font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-2xs font-medium text-ink-dim block mb-1">
                        Author Name / Email:
                      </label>
                      <input
                        type="text"
                        value={retrievalAuthor}
                        onChange={(e) => setRetrievalAuthor(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleExecuteRetrieval()}
                        placeholder="Author (e.g. Shlok, core@)..."
                        className="w-full bg-panel border border-rule rounded-sm px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-silt font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-2xs font-medium text-ink-dim block mb-1">
                        Artifact Filter:
                      </label>
                      <select
                        aria-label="Retrieval artifact filter"
                        value={retrievalType}
                        onChange={(e) => setRetrievalType(e.target.value as any)}
                        className="w-full bg-panel border border-rule rounded-sm px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-silt font-mono"
                      >
                        <option value="all">All Artifacts (Commits + PRs + Issues)</option>
                        <option value="commit">Commits Only</option>
                        <option value="pull_request">Pull Requests Only</option>
                        <option value="issue">Issues Only</option>
                      </select>
                    </div>
                  </div>
                </div>

                {retrievalError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{retrievalError}</span>
                  </div>
                )}

                {/* Evidence Summary Banner */}
                {evidenceSummary && (
                  <div className="p-4 rounded-none bg-panel border border-silt/20 flex items-start gap-3">
                    <div className="p-2 bg-silt/10 rounded-sm text-silt flex-shrink-0 mt-0.5">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div className="flex-1">
                      <div className="text-xs font-semibold text-silt">
                        Retrieval Findings Summary
                      </div>
                      <p className="text-xs text-ink-dim mt-1 leading-relaxed">
                        {evidenceSummary}
                      </p>
                    </div>
                  </div>
                )}

                {/* Symbol Evolution Timeline Inspector */}
                {symbolHistoryData && (
                  <div className="p-5 rounded-none bg-panel border border-ochre/30 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Code2 className="w-4 h-4 text-ochre" />
                          <h5 className="text-xs font-bold text-ink font-mono">
                            Symbol Evolution: {symbolHistoryData.symbolName}
                          </h5>
                        </div>
                        <p className="text-2xs text-ink-dim font-mono mt-0.5">
                          {symbolHistoryData.filePath}
                          {symbolHistoryData.lineStart && ` (lines ${symbolHistoryData.lineStart}-${symbolHistoryData.lineEnd})`}
                        </p>
                      </div>

                      {symbolHistoryData.introducingCommit && (
                        <div className="flex items-center gap-1.5 px-3 py-1 bg-panel border border-warn/20 rounded-sm text-xs text-warn">
                          <span className="text-3xs uppercase font-bold text-warn">Origin:</span>
                          <span className="font-mono font-semibold">{symbolHistoryData.introducingCommit.commitHash.slice(0, 7)}</span>
                          <span className="text-ink-dim">&bull; {symbolHistoryData.introducingCommit.authorName}</span>
                        </div>
                      )}
                    </div>

                    {/* Timeline Events */}
                    <div className="space-y-3">
                      <div className="text-2xs font-semibold text-ink-dim uppercase tracking-wider">
                        Evolutionary Milestones ({symbolHistoryData.evolutionTimeline.length})
                      </div>
                      <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                        {symbolHistoryData.evolutionTimeline.map((ev, idx) => (
                          <div
                            key={idx}
                            className="p-3 rounded-sm bg-panel border border-rule flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded-sm text-3xs font-mono uppercase font-bold ${
                                    ev.eventType === "introduction"
                                      ? "bg-panel text-warn border border-warn/30"
                                      : ev.eventType === "symbol_modification"
                                      ? "bg-ochre/10 text-ochre border border-ochre/30"
                                      : "bg-panel-2 text-ink-dim"
                                  }`}
                                >
                                  {ev.eventType.replace("_", " ")}
                                </span>
                                <span className="font-mono text-silt font-semibold">{ev.commitHash.slice(0, 7)}</span>
                                <span className="text-ink-dim">&bull; {ev.author}</span>
                              </div>
                              <div className="text-ink-dim text-xs font-mono">{ev.summary}</div>
                            </div>

                            <div className="text-2xs text-ink-faint flex-shrink-0 font-mono">
                              {ev.timestamp.slice(0, 10)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Ranked Evidence Results */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-ink-dim uppercase tracking-wider flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-silt" />
                      Ranked Historical Evidence Records ({retrievedEvidence.length})
                    </h3>
                    <span className="text-2xs text-ink-faint">
                      Ranked by query relevance &bull; recency &bull; confidence
                    </span>
                  </div>

                  {retrievedEvidence.length === 0 ? (
                    <div className="py-12 text-center bg-panel rounded-none border border-rule">
                      <Target className="w-8 h-8 text-ink-faint mx-auto mb-3" />
                      <p className="text-ink-dim text-sm font-medium">No matching historical evidence found.</p>
                      <p className="text-ink-faint text-xs mt-1">
                        Try adjusting query keywords, component path, or artifact filters.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {retrievedEvidence.map((ev) => (
                        <div
                          key={ev.id}
                          className="p-4 rounded-none bg-panel border border-rule hover:border-silt/40 transition space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5">
                              <div className="mt-0.5">
                                {ev.sourceType === "commit" ? (
                                  <div className="p-1.5 bg-panel border border-warn/20 rounded-sm text-warn">
                                    <GitCommit className="w-3.5 h-3.5" />
                                  </div>
                                ) : ev.sourceType === "pull_request" ? (
                                  <div className="p-1.5 bg-silt/10 border border-silt/20 rounded-sm text-silt">
                                    <GitPullRequest className="w-3.5 h-3.5" />
                                  </div>
                                ) : (
                                  <div className="p-1.5 bg-verd/10 border border-verd/20 rounded-sm text-verd">
                                    <CircleDot className="w-3.5 h-3.5" />
                                  </div>
                                )}
                              </div>

                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-ink flex items-center gap-2 flex-wrap">
                                  <span className="break-words">{ev.title}</span>
                                  <span className="text-3xs font-mono px-1.5 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule">
                                    {ev.id}
                                  </span>
                                </div>

                                <div className="flex items-center gap-3 text-2xs text-ink-dim mt-1 flex-wrap">
                                  {ev.author && <span>Author: <strong className="text-ink-dim">{ev.author}</strong></span>}
                                  {ev.timestamp && <span>Timestamp: {ev.timestamp.slice(0, 10)}</span>}
                                  <span>Match Score: <strong className="text-silt">{Math.round(ev.score * 100)}%</strong></span>
                                  <span>Confidence: <strong className="text-verd">{Math.round(ev.confidence * 100)}%</strong></span>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Snippet Block */}
                          <div className="p-3 bg-panel rounded-sm border border-rule text-xs font-mono text-ink-dim whitespace-pre-wrap leading-relaxed">
                            {ev.snippet}
                          </div>

                          {/* Citations & Trace Tags */}
                          {ev.citations && ev.citations.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-rule">
                              <span className="text-2xs text-ink-faint">Citations:</span>
                              {ev.citations.map((cite, idx) => (
                                <span
                                  key={idx}
                                  className="text-3xs px-2 py-0.5 rounded-sm bg-silt/10 text-silt border border-silt/30 font-mono"
                                >
                                  {cite}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : activeTab === "engineering" ? (
          <EngineeringContextViewer repositoryId={repository.id} />
        ) : activeTab === "project_context" ? (

          /* Canonical Unified ProjectContext Tab */
          <div className="space-y-6">
            {/* Target Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-rule">
              <div>
                <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-silt" />
                  Canonical ProjectContext
                  <span className="text-xs font-mono px-2 py-0.5 rounded-sm bg-silt/10 text-silt border border-silt/20">
                    Single Knowledge Source
                  </span>
                </h3>
                <p className="text-xs text-ink-dim mt-0.5">
                  One structured context model shared between Human UI and AI/Agent reasoning.
                </p>
              </div>

              {/* Component Scope Filter */}
              {architecture && architecture.majorComponents.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink-dim">Context Scope:</span>
                  <select
                    aria-label="ProjectContext scope"
                    value={selectedContextComp}
                    onChange={(e) => setSelectedContextComp(e.target.value)}
                    className="bg-well border border-rule text-ink text-xs rounded-sm px-3 py-1.5 focus:outline-none focus:border-silt font-mono"
                  >
                    <option value="">Full Repository Context</option>
                    {architecture.majorComponents.map((c) => (
                      <option key={c.path} value={c.path}>
                        Component: {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {projectContext ? (
              <div className="space-y-6">
                {/* Meta & Provenance Pill Bar */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-panel p-3.5 border border-rule">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-verd flex-shrink-0" />
                    <div>
                      <div className="text-2xs text-ink-dim uppercase font-semibold">Confidence</div>
                      <div className="text-xs font-bold text-verd">
                        {Math.round(projectContext.confidence * 100)}% Verified
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <FileCheck className="w-4 h-4 text-ochre flex-shrink-0" />
                    <div>
                      <div className="text-2xs text-ink-dim uppercase font-semibold">Entities &amp; Edges</div>
                      <div className="text-xs font-bold text-ink">
                        {projectContext.entities.length} entities &bull; {projectContext.relationships.length} rels
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-warn flex-shrink-0" />
                    <div>
                      <div className="text-2xs text-ink-dim uppercase font-semibold">Identified Unknowns</div>
                      <div className="text-xs font-bold text-warn">
                        {projectContext.unknowns.length} gaps flagged
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-2">
                    <FileCode className="w-4 h-4 text-silt flex-shrink-0" />
                    <div className="min-w-0">
                      <div className="text-2xs text-ink-dim uppercase font-semibold">Provenance</div>
                      <div className="text-xs font-mono font-medium text-silt truncate">
                        {projectContext.provenance}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Dual Views: Human Markdown vs AI/Agent Prompt */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* 1. Human UI View */}
                  <div className="bg-panel p-5 border border-rule space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-ink flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        Human UI View (Markdown Projection)
                      </span>
                      <span className="text-3xs px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule">
                        Rendered for Developer
                      </span>
                    </div>

                    <div className="text-xs text-ink-dim whitespace-pre-wrap leading-relaxed font-sans max-h-[420px] overflow-y-auto pr-2">
                      {projectContext.humanMarkdown}
                    </div>
                  </div>

                  {/* 2. AI / Agent Context Block */}
                  <div className="bg-panel p-5 border border-rule space-y-4 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-ink flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          AI / Agent Projection (Token-Efficient)
                        </span>
                        <button
                          onClick={async () => {
                            if (!(await copyText(projectContext.llmPromptContext))) return;
                            setCopiedLlm(true);
                            setTimeout(() => setCopiedLlm(false), 1500);
                          }}
                          className="flex items-center gap-1 px-2.5 py-1 bg-panel-2 hover:bg-rule border border-rule rounded-sm text-2xs text-ink-dim transition"
                        >
                          {copiedLlm ? <Check className="w-3 h-3 text-verd" /> : <Copy className="w-3 h-3" />}
                          {copiedLlm ? "Copied!" : "Copy Agent Prompt"}
                        </button>
                      </div>

                      <pre className="p-3 bg-well rounded-sm text-2xs font-mono text-ink-dim whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[380px] border border-rule">
                        {projectContext.llmPromptContext}
                      </pre>
                    </div>

                    <div className="flex items-start gap-1.5 border-t border-rule-soft pt-3 text-2xs text-ink-faint">
                      <Info className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        <strong className="text-ink-dim">Unified pipeline:</strong> Both Human UI and LLM reasoning consume this exact same <code>ProjectContext</code> structure.
                      </span>
                    </div>
                  </div>
                </div>

                {/* Unknowns & Architectural Gaps Panel */}
                {projectContext.unknowns.length > 0 && (
                  <div className="bg-panel p-5 border border-warn/30">
                    <h4 className="text-xs font-semibold text-warn uppercase tracking-wider mb-3 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4" />
                      Identified Uncertainties &amp; Gaps ({projectContext.unknowns.length})
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-2 divide-x divide-y divide-rule-soft">
                      {projectContext.unknowns.map((u, i) => (
                        <div
                          key={i}
                          className="p-3 flex items-start gap-2 text-xs"
                        >
                          <span
                            className={`px-1.5 py-0.5 rounded-sm text-3xs uppercase font-bold flex-shrink-0 ${
                              u.severity === "high"
                                ? "bg-panel text-iron border border-iron/20"
                                : u.severity === "medium"
                                ? "bg-panel text-warn border border-warn/20"
                                : "bg-panel-2 text-ink-dim"
                            }`}
                          >
                            {u.kind}
                          </span>
                          <div>
                            <div className="font-mono text-ink font-medium">{u.target}</div>
                            <div className="text-ink-dim text-2xs mt-0.5">{u.description}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-ink-faint text-sm">
                No ProjectContext generated yet. Index repository code to inspect context!
              </div>
            )}
          </div>
        ) : activeTab === "c4_export" ? (
          <C4ArchitectureViewer
            repositoryId={repository.id}
            repositoryName={repository.name}
            majorComponents={architecture?.majorComponents.map((c) => ({ name: c.name, path: c.path }))}
          />
        ) : activeTab === "investigation" ? (
          <PreChangeInvestigationViewer
            repository={repository}
            initialTargetPath={prefilledInvestigationTarget}
            architecture={architecture}
            onNavigateTab={(tab, target) => {
              if (tab === "components") {
                setComponentSearchTarget(target || "");
              }
              if (tab === "relationships") {
                setTopologyFocusPath(target || "");
              }
              if (tab === "timeline") {
                const componentPath =
                  target && architecture?.majorComponents
                    ? architecture.majorComponents
                        .map((component) => component.path)
                        .filter(
                          (path) => target === path || target.startsWith(`${path}/`)
                        )
                        .sort((a, b) => b.length - a.length)[0]
                    : undefined;
                setSelectedTimelineComponent(componentPath || "all");
              }
              setActiveTab(tab as any);
            }}
          />
        ) : (

          /* Ingest / Add Code Tab */
          <div className="space-y-8">
            {/* 1. Quick Ingest Templates */}
            <div>
              <h3 className="text-sm font-semibold text-ink mb-2 flex items-center gap-2">
                <Play className="w-4 h-4 text-ochre" />
                Option 1: Load Pre-Built Codebase Templates
              </h3>
              <p className="text-xs text-ink-dim mb-4">
                Instant full-stack architectures with modules, interfaces, and test relationships.
              </p>

              <div className="divide-y divide-rule-soft border border-rule bg-panel">
                {Object.entries(TEMPLATES).map(([key, tpl]) => (
                  <div
                    key={key}
                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <h4 className="text-sm font-medium text-ink">{tpl.label}</h4>
                        <span className="font-mono text-2xs tabular-nums text-ink-dim">
                          {Object.keys(tpl.files).length} files ·{" "}
                          {tpl.commits?.length || 0} commits
                        </span>
                      </div>
                      <p className="mt-0.5 max-w-[62ch] text-xs text-ink-dim">
                        {tpl.desc}
                      </p>
                    </div>

                    <button
                      onClick={() => handleIngestTemplate(key)}
                      disabled={ingesting}
                      className={cn(
                        buttonClass({ variant: "quiet", size: "sm" }),
                        "shrink-0"
                      )}
                    >
                      <UploadCloud className="h-3.5 w-3.5" />
                      {ingesting ? "Indexing..." : "Load & index template"}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* 2. Custom Code Editor */}
            <div className="pt-6 border-t border-rule">
              <h3 className="text-sm font-semibold text-ink mb-2 flex items-center gap-2">
                <FilePlus className="w-4 h-4 text-ochre" />
                Option 2: Add Custom Code Files
              </h3>
              <p className="text-xs text-ink-dim mb-4">
                Paste any TypeScript, JavaScript, or Python code to parse with Tree-sitter.
              </p>

              <div className="space-y-3 border border-rule bg-panel p-4">
                <div>
                  <label className="text-xs text-ink-dim block mb-1">File Path:</label>
                  <input
                    type="text"
                    value={customPath}
                    onChange={(e) => setCustomPath(e.target.value)}
                    placeholder="e.g. src/services/PaymentService.ts or app/models.py"
                    className="w-full bg-panel border border-rule rounded-sm px-3 py-1.5 text-xs text-ink font-mono focus:outline-none focus:border-ochre"
                  />
                </div>

                <div>
                  <label className="text-xs text-ink-dim block mb-1">Code Contents:</label>
                  <textarea
                    rows={6}
                    value={customCode}
                    onChange={(e) => setCustomCode(e.target.value)}
                    placeholder="Paste code here..."
                    className="w-full bg-panel border border-rule rounded-sm p-3 text-xs text-ink font-mono focus:outline-none focus:border-ochre"
                  />
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    onClick={handleStageFile}
                    className="px-3.5 py-1.5 bg-panel-2 hover:bg-rule text-ink rounded-sm text-xs font-medium transition"
                  >
                    + Stage File ({Object.keys(stagedFiles).length} staged)
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      if (customPath.trim() && customCode.trim()) {
                        const files = {
                          ...stagedFiles,
                          [customPath.trim()]: customCode,
                        };
                        setIngesting(true);
                        try {
                          const arch = await ingestRepositoryFiles(repository.id, files);
                          if (arch) {
                            setArchitecture(arch);
                            setStagedFiles({});
                            await loadData();
                            setSuccessMsg(`Successfully indexed files!`);
                            setTimeout(() => {
                              setActiveTab("components");
                              setSuccessMsg(null);
                            }, 1200);
                          }
                        } finally {
                          setIngesting(false);
                        }
                      } else {
                        await handleIngestStaged();
                      }
                    }}
                    disabled={
                      ingesting ||
                      !(
                        (customPath.trim() && customCode.trim()) ||
                        Object.keys(stagedFiles).length > 0
                      )
                    }
                    className="px-4 py-1.5 bg-ochre hover:bg-ochre-bright disabled:opacity-50 text-on-accent rounded-sm text-xs font-medium transition flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${ingesting ? "animate-spin" : ""}`} />
                    {ingesting ? "Parsing AST..." : "Parse & Index Now"}
                  </button>
                </div>

                {Object.keys(stagedFiles).length > 0 && (
                  <div className="mt-3 pt-3 border-t border-rule">
                    <div className="text-xs text-ink-dim font-medium mb-1">Staged Files:</div>
                    <ul className="text-xs font-mono text-ink-dim space-y-1">
                      {Object.keys(stagedFiles).map((p) => (
                        <li key={p}>• {p}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
