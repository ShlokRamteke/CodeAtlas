from __future__ import annotations

import uuid

from sqlalchemy import create_engine, text

from app.investigation.brief_summary import backfill_investigation_summaries


def _legacy_db():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE investigations ("
                "id TEXT PRIMARY KEY, query TEXT, claims JSON, summary TEXT, status TEXT)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE evidence (id TEXT PRIMARY KEY, source_id TEXT, investigation_id TEXT)"
            )
        )
    return engine


def test_backfill_investigation_summaries_rewrites_legacy_and_is_idempotent():
    engine = _legacy_db()
    legacy_id = str(uuid.uuid4())
    pending_id = str(uuid.uuid4())
    ev1 = str(uuid.uuid4())
    ev2 = str(uuid.uuid4())
    claims = [
        {
            "id": "claim-1",
            "classification": "fact",
            "statement": "Supported claim",
            "evidence_ids": [ev1],
            "support_status": "supported",
        },
        {
            "id": "claim-2",
            "classification": "fact",
            "statement": "Unchecked claim",
            "evidence_ids": [ev2],
            "support_status": "not_checked",
        },
    ]
    import json

    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO investigations (id, query, claims, summary, status) "
                "VALUES (:id, :query, :claims, :summary, :status)"
            ),
            [
                {
                    "id": legacy_id,
                    "query": "Refactor auth flow",
                    "claims": json.dumps(claims),
                    "summary": (
                        "Investigation of 'Refactor auth flow' completed with "
                        "2 verified claims across 2 evidence items."
                    ),
                    "status": "COMPLETED",
                },
                {
                    "id": pending_id,
                    "query": "New pending request",
                    "claims": "[]",
                    "summary": None,
                    "status": "PENDING",
                },
            ],
        )
        conn.execute(
            text(
                "INSERT INTO evidence (id, source_id, investigation_id) "
                "VALUES (:id, :source_id, :inv)"
            ),
            [
                {"id": ev1, "source_id": "src/auth.py", "inv": legacy_id},
                {"id": ev2, "source_id": "src/session.py", "inv": legacy_id},
            ],
        )

    with engine.begin() as conn:
        updated = backfill_investigation_summaries(conn)
        assert updated == 1
        row = conn.execute(
            text("SELECT summary FROM investigations WHERE id = :id"),
            {"id": legacy_id},
        ).scalar_one()
        assert row == (
            "Investigation of 'Refactor auth flow' completed with 2 claims "
            "(2 cited, 1 supported, 1 unverified) across 2 evidence items."
        )
        assert "verified claims" not in row
        pending_summary = conn.execute(
            text("SELECT summary FROM investigations WHERE id = :id"),
            {"id": pending_id},
        ).scalar_one()
        assert pending_summary is None

    with engine.begin() as conn:
        assert backfill_investigation_summaries(conn) == 0
