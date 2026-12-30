from __future__ import annotations

import json
import re
from typing import Any, Iterable

from sqlalchemy import text

LEGACY_EVIDENCE_REF = re.compile(r"^ev-[\w-]*?(\d+)$")


def _value(item: Any, name: str, default: Any = None) -> Any:
    if isinstance(item, dict):
        return item.get(name, default)
    return getattr(item, name, default)


def build_brief_summary(
    query: str,
    claims: Iterable[Any],
    evidence: Iterable[Any],
) -> str:
    """Derive summary counts from real claim citation/support state.

    Accepts dataclass/pydantic/ORM claims and dict or ORM evidence so both fresh
    investigations and legacy persisted records can be summarized honestly.
    """
    claim_list = list(claims or [])
    evidence_list = list(evidence or [])
    valid_ids = set()
    for item in evidence_list:
        ev_id = _value(item, "id")
        if ev_id is not None:
            valid_ids.add(str(ev_id))
        source_id = _value(item, "source_id")
        if source_id is not None:
            valid_ids.add(str(source_id))

    cited = 0
    supported = 0
    for claim in claim_list:
        evidence_ids = _value(claim, "evidence_ids") or _value(claim, "evidenceIds") or []
        is_cited = False
        for eid in evidence_ids:
            if str(eid) in valid_ids:
                is_cited = True
                break
            legacy = LEGACY_EVIDENCE_REF.match(str(eid))
            if legacy and 1 <= int(legacy.group(1)) <= len(evidence_list):
                is_cited = True
                break
        if is_cited:
            cited += 1
            status = _value(claim, "support_status") or _value(claim, "supportStatus")
            if status == "supported":
                supported += 1

    unverified = len(claim_list) - supported
    parts = [f"{cited} cited"]
    if supported:
        parts.append(f"{supported} supported")
    parts.append(f"{unverified} unverified")
    item_label = "item" if len(evidence_list) == 1 else "items"
    return (
        f"Investigation of '{query}' completed with {len(claim_list)} claims "
        f"({', '.join(parts)}) across {len(evidence_list)} evidence {item_label}."
    )


def backfill_investigation_summaries(connection: Any) -> int:
    """Rewrite stored summaries for completed/recorded investigations from claims+evidence.

    Idempotent: only rows whose derived summary differs are updated. Expects a
    synchronous SQLAlchemy Connection (e.g. Alembic op.get_bind()).
    """
    rows = connection.execute(
        text(
            "SELECT id, query, claims, summary FROM investigations "
            "WHERE summary IS NOT NULL OR status = 'COMPLETED'"
        )
    ).fetchall()
    if not rows:
        return 0

    evidence_rows = connection.execute(
        text("SELECT id, source_id, investigation_id FROM evidence")
    ).fetchall()
    evidence_by_investigation: dict[str, list[dict[str, Any]]] = {}
    for ev_id, source_id, investigation_id in evidence_rows:
        evidence_by_investigation.setdefault(str(investigation_id), []).append(
            {"id": ev_id, "source_id": source_id}
        )

    updated = 0
    for inv_id, query, raw_claims, current_summary in rows:
        claims = raw_claims
        if isinstance(claims, str):
            try:
                claims = json.loads(claims)
            except ValueError:
                claims = []
        if not isinstance(claims, list):
            claims = []
        summary = build_brief_summary(
            query or "",
            claims,
            evidence_by_investigation.get(str(inv_id), []),
        )
        if summary != current_summary:
            connection.execute(
                text("UPDATE investigations SET summary = :summary WHERE id = :id"),
                {"summary": summary, "id": inv_id},
            )
            updated += 1
    return updated
