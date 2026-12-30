"""backfill honest investigation summaries

Revision ID: 0014_honest_summaries
Revises: 0013_audit_logs
Create Date: 2026-12-30 00:00:00.000000
"""

from __future__ import annotations

from typing import Sequence

from alembic import op
from app.investigation.brief_summary import backfill_investigation_summaries

revision: str = "0014_honest_summaries"
down_revision: str | None = "0013_audit_logs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    backfill_investigation_summaries(op.get_bind())


def downgrade() -> None:
    # One-way data correction: the previous "N verified claims" wording was inaccurate.
    pass
