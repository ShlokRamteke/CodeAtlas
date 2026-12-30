from __future__ import annotations

import re
from typing import Any, Iterable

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
