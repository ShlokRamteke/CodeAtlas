"""Semantic Invariant & Architectural Constraint Miner.

Mines natural-language engineering rules and invariants from repository documentation
(README.md, ARCHITECTURE.md, ADRs, design docs) using fast, typed System One
decision models (/v1/systemone) with calibrated fallback heuristics.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional, Set, Tuple

from app.parser.doc_parser import (
    CATEGORY_PATTERNS,
    MUST_NOT_PATTERNS,
    MUST_PATTERNS,
    SHOULD_PATTERNS,
    EngineeringContextParser,
    ParsedConstraint,
    ParsedConstraintCategory,
    ParsedConstraintLevel,
)
from app.semantic.client import SystemOneClient
from app.semantic.systemone import (
    ChoiceQuestion,
    NoulQuestion,
    SystemOneQuestion,
)

logger = logging.getLogger(__name__)

# Domain choices including concurrency and deployment per Phase 5 spec
DOMAIN_OPTIONS: List[str] = [
    "security",
    "concurrency",
    "data_integrity",
    "performance",
    "deployment",
    "architecture",
    "testing",
    "general",
]

# Priority level options including RFC 2119 equivalent terms
LEVEL_OPTIONS: List[str] = [
    "must",
    "should",
    "forbidden",
    "must_not",
]

# Mapping domains to canonical ParsedConstraintCategory
DOMAIN_CATEGORY_MAP: Dict[str, ParsedConstraintCategory] = {
    "security": ParsedConstraintCategory.SECURITY,
    "concurrency": ParsedConstraintCategory.PERFORMANCE,
    "performance": ParsedConstraintCategory.PERFORMANCE,
    "data_integrity": ParsedConstraintCategory.DATA_INTEGRITY,
    "deployment": ParsedConstraintCategory.ARCHITECTURE,
    "architecture": ParsedConstraintCategory.ARCHITECTURE,
    "testing": ParsedConstraintCategory.TESTING,
    "general": ParsedConstraintCategory.GENERAL,
}

# Mapping level strings to canonical ParsedConstraintLevel
LEVEL_MAP: Dict[str, ParsedConstraintLevel] = {
    "must": ParsedConstraintLevel.MUST,
    "should": ParsedConstraintLevel.SHOULD,
    "forbidden": ParsedConstraintLevel.MUST_NOT,
    "must_not": ParsedConstraintLevel.MUST_NOT,
}

# Concurrency and deployment regex patterns for domain disambiguation
CONCURRENCY_PATTERN = re.compile(
    r"\b(?:concurren\w*|thread\w*|mutex\w*|locks?|deadlock\w*|race condition\w*|atomic\w*|goroutine\w*|worker pool|thread safety)\b",
    re.IGNORECASE,
)
DEPLOYMENT_PATTERN = re.compile(
    r"\b(?:deploy\w*|docker\w*|container\w*|kubernetes|k8s|pod\w*|helm|ci/cd|pipeline\w*|production rollout|artifact|release)\b",
    re.IGNORECASE,
)

# Rule prefix triggers
EXPLICIT_RULE_PREFIX = re.compile(
    r"^(?:rule|invariant|constraint|requirement|policy|guideline|directive)\s*[:\-]",
    re.IGNORECASE,
)

# Strong obligation words. Topical words like "encryption" or "validation" are
# not sufficient on their own; they appear in descriptive marketing prose too.
IMPERATIVE_VERBS = re.compile(
    r"\b(?:ensure\w*|enforce\w*|require[sd]?|prohibit\w*|disallow\w*|forbidden|forbid\w*|guarantee\w*|prevent\w*|restrict\w*|isolate\w*|bound|strictly|mandatory|always|never|must|shall|should|cannot|may not|do not)\b",
    re.IGNORECASE,
)

# Imperative sentence starts (e.g. "Sanitize ...", "Reject ...").
IMPERATIVE_START = re.compile(
    r"^(?:sanitize|validate|encrypt|decrypt|reject|refuse|keep|use|avoid|store|log|hash|sign|verify|escape|limit|rotate|lock|enforce|ensure|require|never|always|do not|must|shall|should|all|every|each|no)\b",
    re.IGNORECASE,
)

# Prescriptive universal directives (e.g. "all endpoints require", "every change must")
UNIVERSAL_DIRECTIVES = re.compile(
    r"\b(?:all|every|each|no)\s+[\w\-]+(?:\s+[\w\-]+)?\s+(?:must|shall|should|need to|require[sd]?|are required to|have to|cannot|may not)\b",
    re.IGNORECASE,
)

# Template, comment, quoted-example, and markdown-fragment noise.
NOISE_STATEMENT_PATTERNS = [
    re.compile(
        r"^(?:tip|note|example|for example|e\.g\.|usage|rules for how|system guidelines|general guidelines)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\{\{[^{}]*\}\}|\$\{[^{}]*\}|<%.*?%>|<(?:your|todo|placeholder)[^>]*>", re.IGNORECASE
    ),
    re.compile(r"\b(?:TODO|FIXME|TBD)\b"),
    re.compile(r"^(?://|/\*|\*/|<!--|-->)"),
    re.compile(r"^(?:or|and|but|which|that|where|while|because)\b", re.IGNORECASE),
    re.compile(r"^(?:add|insert|replace)\s+your\s+own\b", re.IGNORECASE),
    re.compile(r"^#{1,6}\s+"),
]
QUOTED_STATEMENT_PATTERN = re.compile(r'^(?:"[^"]+"|\'[^\']+\'|“[^”]+”|‘[^’]+’)$')

# Category pattern overrides with plural and negative tolerance
SECURITY_PATTERN = re.compile(
    r"\b(?:secur\w*|secrets?|credentials?|tokens?|passwords?|(?:un)?auth\w*|sandbox\w*|sanitiz\w*|cve\w*|vulnerabilit\w*|privilege\w*|tenant isolation|permission\w*|access control|encrypt\w*)\b",
    re.IGNORECASE,
)
PERFORMANCE_PATTERN = re.compile(
    r"\b(?:performan\w*|latenc\w*|throughput|memor\w*|cach\w*|concurren\w*|timeout\w*|scal\w*|async\w*|o\(n\)|bottleneck\w*|slow)\b",
    re.IGNORECASE,
)

# Non-invariant negative patterns (questions, changelog entries, installation commands)
NON_INVARIANT_PATTERNS = [
    re.compile(r"^(?:how to|why does|what is|where to|when should)\b", re.IGNORECASE),
    re.compile(r"\?$", re.IGNORECASE),
    re.compile(r"^(?:fixed|added|updated|released|bumped|deprecated in v)\b", re.IGNORECASE),
    re.compile(
        r"^(?:npm|pip|yarn|pnpm|cargo|docker|git|kubectl|brew|curl)\s+(?:run|install|add|remove|build|push|pull|clone|checkout|commit|exec|test|get|apply|set)\b",
        re.IGNORECASE,
    ),
]


class SemanticInvariantMiner:
    """Mines natural-language architectural invariants using System One and heuristics."""

    def __init__(self, client: Optional[SystemOneClient] = None) -> None:
        self.client = client or SystemOneClient.for_indexing()

    @staticmethod
    def _generate_title(statement: str) -> str:
        """Extract a clean, concise title from the invariant statement."""
        first_clause = re.split(r"[:.]", statement)[0].strip()
        words = first_clause.split()
        if len(words) <= 10 and len(first_clause) >= 5:
            return first_clause
        if len(words) > 10:
            return " ".join(words[:8]) + "..."
        return statement[:80]

    @classmethod
    def is_noise_statement(cls, statement: str) -> bool:
        """Reject template, comment, quoted-example, heading, and fragment noise."""
        text = " ".join(str(statement or "").split()).strip()
        if len(text) < 12:
            return True
        if any(pattern.search(text) for pattern in NOISE_STATEMENT_PATTERNS):
            return True
        if QUOTED_STATEMENT_PATTERN.match(text):
            return True
        return False

    @classmethod
    def heuristic_classify(
        cls, statement: str
    ) -> Tuple[bool, ParsedConstraintCategory, ParsedConstraintLevel, str]:
        """
        Deterministic heuristic classification for candidate statements.
        Returns (is_invariant, category, level, domain_str).
        """
        text = statement.strip()
        lower = text.lower()

        if cls.is_noise_statement(text):
            return (
                False,
                ParsedConstraintCategory.GENERAL,
                ParsedConstraintLevel.SHOULD,
                "general",
            )

        # Check negative filters
        for pat in NON_INVARIANT_PATTERNS:
            if pat.search(text):
                return (
                    False,
                    ParsedConstraintCategory.GENERAL,
                    ParsedConstraintLevel.SHOULD,
                    "general",
                )

        # Check explicit invariant prefixes or imperative patterns
        has_prefix = bool(EXPLICIT_RULE_PREFIX.search(text))
        has_rfc = (
            any(p.search(text) for p in MUST_NOT_PATTERNS)
            or any(p.search(text) for p in MUST_PATTERNS)
            or any(p.search(text) for p in SHOULD_PATTERNS)
        )
        has_imperative = bool(IMPERATIVE_VERBS.search(text)) or bool(IMPERATIVE_START.search(text))
        has_universal = bool(UNIVERSAL_DIRECTIVES.search(text))
        has_prohibition = bool(
            re.search(
                r"\b(?:strictly forbidden|not allowed|prohibited|disallowed|must not|cannot|do not)\b",
                lower,
            )
        )

        is_inv = has_prefix or has_rfc or has_imperative or has_universal or has_prohibition

        # Determine domain string and category
        domain_str = "general"
        category = ParsedConstraintCategory.GENERAL

        if CONCURRENCY_PATTERN.search(text):
            domain_str = "concurrency"
            category = ParsedConstraintCategory.PERFORMANCE
        elif DEPLOYMENT_PATTERN.search(text):
            domain_str = "deployment"
            category = ParsedConstraintCategory.ARCHITECTURE
        elif SECURITY_PATTERN.search(text):
            domain_str = "security"
            category = ParsedConstraintCategory.SECURITY
        elif CATEGORY_PATTERNS[ParsedConstraintCategory.DATA_INTEGRITY].search(text):
            domain_str = "data_integrity"
            category = ParsedConstraintCategory.DATA_INTEGRITY
        elif PERFORMANCE_PATTERN.search(text):
            domain_str = "performance"
            category = ParsedConstraintCategory.PERFORMANCE
        elif CATEGORY_PATTERNS[ParsedConstraintCategory.TESTING].search(text):
            domain_str = "testing"
            category = ParsedConstraintCategory.TESTING
        elif CATEGORY_PATTERNS[ParsedConstraintCategory.ARCHITECTURE].search(text):
            domain_str = "architecture"
            category = ParsedConstraintCategory.ARCHITECTURE

        # Determine level
        if any(p.search(text) for p in MUST_NOT_PATTERNS) or has_prohibition:
            level = ParsedConstraintLevel.MUST_NOT
        elif any(p.search(text) for p in SHOULD_PATTERNS) or re.search(
            r"\b(?:recommended|preferable|strongly encourage|ought to)\b", lower
        ):
            level = ParsedConstraintLevel.SHOULD
        else:
            level = ParsedConstraintLevel.MUST

        return is_inv, category, level, domain_str

    async def evaluate_statement(
        self, statement: str, source_path: str = ""
    ) -> Optional[ParsedConstraint]:
        """Evaluate a single statement and return ParsedConstraint if invariant, else None."""
        results = await self.mine_document(
            path=source_path,
            content=statement,
            existing_constraints=None,
        )
        return results[0] if results else None

    async def mine_document(
        self,
        path: str,
        content: str,
        existing_constraints: Optional[List[ParsedConstraint]] = None,
        batch_size: int = 20,
    ) -> List[ParsedConstraint]:
        """
        Evaluate candidate sentences from a markdown document and extract verified invariants.
        Deduplicates against already extracted constraints.
        """
        candidates = EngineeringContextParser.extract_candidate_sentences(content)
        candidates = [
            candidate for candidate in candidates if not self.is_noise_statement(candidate[2])
        ]
        if not candidates:
            return []

        # Deduplication sets
        existing_lines: Set[int] = set()
        existing_stmts: Set[str] = set()
        if existing_constraints:
            for ec in existing_constraints:
                if ec.line_start is not None:
                    existing_lines.add(ec.line_start)
                existing_stmts.add(ec.statement.strip().lower())

        # Filter out already indexed candidates
        unindexed: List[Tuple[int, int, str]] = []
        for l_start, l_end, stmt in candidates:
            if l_start in existing_lines:
                continue
            if stmt.strip().lower() in existing_stmts:
                continue
            unindexed.append((l_start, l_end, stmt))

        if not unindexed:
            return []

        mined_constraints: List[ParsedConstraint] = []

        # Process in chunks of batch_size
        for i in range(0, len(unindexed), batch_size):
            chunk = unindexed[i : i + batch_size]
            questions: Dict[str, SystemOneQuestion] = {}
            fallbacks: Dict[str, Any] = {}

            for idx, (_, _, text) in enumerate(chunk):
                q_inv_id = f"q_{idx}_is_inv"
                q_cat_id = f"q_{idx}_category"
                q_lvl_id = f"q_{idx}_level"

                h_inv, h_cat, h_lvl, h_domain = self.heuristic_classify(text)

                questions[q_inv_id] = NoulQuestion(
                    instructions=(
                        f"Evaluate if this statement from '{path}' defines an architectural invariant, "
                        f"engineering rule, security constraint, or non-negotiable system requirement: '{text}'"
                    )
                )
                questions[q_cat_id] = ChoiceQuestion(
                    instructions=(
                        f"Classify the engineering domain for this invariant from '{path}': '{text}'"
                    ),
                    options=DOMAIN_OPTIONS,
                )
                questions[q_lvl_id] = ChoiceQuestion(
                    instructions=(
                        f"Determine the RFC 2119 equivalent requirement level for this rule: '{text}'"
                    ),
                    options=LEVEL_OPTIONS,
                )

                fallbacks[q_inv_id] = h_inv
                fallbacks[q_cat_id] = h_domain
                fallbacks[q_lvl_id] = h_lvl.value

            batch_results = await self.client.evaluate_batch(
                state={"path": path, "candidates_count": len(chunk)},
                questions=questions,
                fallbacks=fallbacks,
            )

            for idx, (l_start, l_end, text) in enumerate(chunk):
                q_inv_id = f"q_{idx}_is_inv"
                q_cat_id = f"q_{idx}_category"
                q_lvl_id = f"q_{idx}_level"

                inv_res = batch_results.get(q_inv_id)
                if not inv_res or not inv_res.value:
                    continue

                cat_res = batch_results.get(q_cat_id)
                lvl_res = batch_results.get(q_lvl_id)

                cat_str = str(cat_res.value).lower() if cat_res else "general"
                lvl_str = str(lvl_res.value).lower() if lvl_res else "must"

                category = DOMAIN_CATEGORY_MAP.get(cat_str, ParsedConstraintCategory.GENERAL)
                level = LEVEL_MAP.get(lvl_str, ParsedConstraintLevel.MUST)

                confidence = inv_res.confidence if inv_res.accepted else 0.85
                title = self._generate_title(text)

                mined_constraints.append(
                    ParsedConstraint(
                        category=category,
                        level=level,
                        title=title,
                        statement=text,
                        source_path=path,
                        line_start=l_start,
                        line_end=l_end,
                        confidence=confidence,
                        extra_metadata={
                            "semantic_mined": True,
                            "extraction": "semantic_miner",
                            "domain": cat_str,
                            "source": inv_res.source,
                            "confidence": confidence,
                            "gate_source": inv_res.source,
                            "gate_confidence": round(float(inv_res.confidence or 0.0), 4),
                            "is_invariant_confidence": inv_res.confidence,
                            "category_source": cat_res.source if cat_res else "fallback",
                            "level_source": lvl_res.source if lvl_res else "fallback",
                        },
                    )
                )

        return mined_constraints

    async def gate_constraints(
        self,
        constraints: List[ParsedConstraint],
        path: str = "",
        raw_content: Optional[str] = None,
    ) -> List[ParsedConstraint]:
        """Filter regex-extracted and candidate constraints through noise + semantic checks.

        Deterministic RFC 2119 extraction remains the fallback source of truth when
        the decision model is disabled, offline, or low-confidence.
        """
        cleaned: List[ParsedConstraint] = []
        seen: Set[str] = set()
        for constraint in constraints or []:
            statement = " ".join(str(getattr(constraint, "statement", "") or "").split())
            if not statement or self.is_noise_statement(statement):
                continue
            if raw_content and EngineeringContextParser.is_line_suppressed(
                raw_content, getattr(constraint, "line_start", None)
            ):
                continue
            marker = statement.lower()
            if marker in seen:
                continue
            seen.add(marker)

            extra = dict(getattr(constraint, "extra_metadata", {}) or {})
            inferred_source = extra.get("source")
            if not inferred_source:
                has_rfc = (
                    any(p.search(statement) for p in MUST_NOT_PATTERNS)
                    or any(p.search(statement) for p in MUST_PATTERNS)
                    or any(p.search(statement) for p in SHOULD_PATTERNS)
                )
                inferred_source = "rfc2119" if has_rfc else "explicit_invariant"
            extra["source"] = inferred_source
            extra.setdefault("extraction", "regex")
            extra["confidence"] = float(getattr(constraint, "confidence", 1.0) or 1.0)
            constraint.extra_metadata = extra
            cleaned.append(constraint)

        if not cleaned:
            return []

        questions: Dict[str, SystemOneQuestion] = {}
        fallbacks: Dict[str, Any] = {}
        for idx, constraint in enumerate(cleaned):
            q_id = f"gate_{idx}"
            statement = str(constraint.statement)[:500]
            questions[q_id] = NoulQuestion(
                instructions=(
                    "Is this statement a normative engineering invariant or rule that should "
                    "constrain future code changes, rather than marketing/descriptive text, a "
                    f"code/comment fragment, template placeholder, or quoted example? '{statement}'"
                )
            )
            source = str((constraint.extra_metadata or {}).get("source", ""))
            is_regex = (
                source in ("rfc2119", "explicit_invariant")
                or str((constraint.extra_metadata or {}).get("extraction", "")) == "regex"
            )
            fallbacks[q_id] = (
                True if is_regex else self.heuristic_classify(str(constraint.statement))[0]
            )

        try:
            results = await self.client.evaluate_batch(
                state={"path": path, "candidate_count": len(cleaned)},
                questions=questions,
                fallbacks=fallbacks,
            )
        except Exception:  # noqa: BLE001 - indexing never fails on gate outage
            results = {}

        kept: List[ParsedConstraint] = []
        for idx, constraint in enumerate(cleaned):
            q_id = f"gate_{idx}"
            result = results.get(q_id)
            fallback_keep = bool(fallbacks.get(q_id, False))
            if result is not None and getattr(result, "accepted", False):
                should_keep = bool(result.value)
                gate_source = "model"
                gate_confidence = float(result.confidence or 0.0)
            else:
                should_keep = fallback_keep
                gate_source = "fallback"
                gate_confidence = float(getattr(result, "confidence", 0.0) or 0.0)
            if not should_keep:
                continue
            extra = dict(constraint.extra_metadata or {})
            extra["gate_source"] = gate_source
            extra["gate_confidence"] = round(gate_confidence, 4)
            constraint.extra_metadata = extra
            kept.append(constraint)

        return kept
