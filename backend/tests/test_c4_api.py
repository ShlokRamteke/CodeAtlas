from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.core.config import settings
from app.core.provider_circuit import reset_provider_circuits
from app.semantic.client import MockSystemOneClient, SystemOneClient
from app.semantic.systemone import ChoiceAnswer


@pytest.mark.asyncio
async def test_c4_architecture_and_export_endpoints(client: AsyncClient):
    # 1. Create test repository
    payload = {
        "owner": "testorg",
        "name": "c4repo",
        "full_name": "testorg/c4repo",
        "default_branch": "main",
    }
    create_res = await client.post("/api/v1/repositories/", json=payload)
    assert create_res.status_code == 201
    repo_id = create_res.json()["id"]

    # Ingest mock files
    files_payload = {
        "files": {
            "frontend/src/App.tsx": "export function App() { return <div>App</div>; }",
            "backend/app/main.py": "from app.models import User\ndef run(): pass\n",
            "backend/app/models.py": "class User:\n    pass\n",
        }
    }
    ingest_res = await client.post(f"/api/v1/repositories/{repo_id}/ingest", json=files_payload)
    assert ingest_res.status_code == 200

    # 2. Test GET /api/v1/repositories/{id}/architecture/c4
    c4_res = await client.get(f"/api/v1/repositories/{repo_id}/architecture/c4")
    assert c4_res.status_code == 200
    data = c4_res.json()

    assert data["repository_id"] == repo_id
    assert data["system_name"] == "c4repo"
    assert len(data["containers"]) >= 2
    assert "diagrams" in data
    assert "C4Context" in data["diagrams"]["context_mermaid"]
    assert "C4Container" in data["diagrams"]["container_mermaid"]
    assert "flowchart TB" in data["diagrams"]["flowchart_mermaid"]
    assert "# c4repo — Architectural Specification" in data["markdown_export"]

    # 3. Test GET /api/v1/repositories/{id}/architecture/export?format=markdown
    md_res = await client.get(f"/api/v1/repositories/{repo_id}/architecture/export?format=markdown")
    assert md_res.status_code == 200
    assert md_res.headers["content-type"].startswith("text/markdown")
    assert "# c4repo — Architectural Specification" in md_res.text

    # 4. Test GET /api/v1/repositories/{id}/architecture/export?format=mermaid
    mmd_res = await client.get(f"/api/v1/repositories/{repo_id}/architecture/export?format=mermaid")
    assert mmd_res.status_code == 200
    assert "flowchart TB" in mmd_res.text

    # 5. Test GET /api/v1/repositories/{id}/architecture/export?format=json
    json_res = await client.get(f"/api/v1/repositories/{repo_id}/architecture/export?format=json")
    assert json_res.status_code == 200
    json_data = json_res.json()
    assert json_data["system_name"] == "c4repo"
    assert len(json_data["containers"]) >= 2


@pytest.mark.asyncio
async def test_c4_endpoints_use_async_container_classifier_when_enabled(
    client: AsyncClient,
    monkeypatch,
):
    reset_provider_circuits()
    try:
        payload = {
            "owner": "testorg",
            "name": "c4-model-repo",
            "full_name": "testorg/c4-model-repo",
            "default_branch": "main",
        }
        create_res = await client.post("/api/v1/repositories/", json=payload)
        assert create_res.status_code == 201
        repo_id = create_res.json()["id"]

        files_payload = {
            "files": {
                "frontend/src/App.tsx": "export function App() { return <div>App</div>; }",
                "backend/app/main.py": "def run(): pass\n",
            }
        }
        ingest_res = await client.post(f"/api/v1/repositories/{repo_id}/ingest", json=files_payload)
        assert ingest_res.status_code == 200

        def handler(q_id, question, state):
            return ChoiceAnswer(choice="worker", probabilities={"worker": 0.95}, confidence=0.95)

        mock_client = MockSystemOneClient(handler=handler, confidence_threshold=0.85)
        monkeypatch.setattr(
            SystemOneClient,
            "for_indexing",
            classmethod(lambda cls, classifier=None: mock_client),
        )
        monkeypatch.setattr(settings, "DECISION_MODEL_ENABLED", True)
        monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_ENABLED", True)
        monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED", True)

        c4_res = await client.get(f"/api/v1/repositories/{repo_id}/architecture/c4")
        assert c4_res.status_code == 200
        containers = c4_res.json()["containers"]
        assert containers
        assert all(
            (c.get("container_type") or c.get("containerType")) == "worker" for c in containers
        )
        assert "ContainerQueue" in c4_res.json()["diagrams"]["container_mermaid"]

        export_res = await client.get(
            f"/api/v1/repositories/{repo_id}/architecture/export?format=json"
        )
        assert export_res.status_code == 200
        export_containers = export_res.json()["containers"]
        assert export_containers
        assert all(
            (c.get("container_type") or c.get("containerType")) == "worker"
            for c in export_containers
        )
    finally:
        reset_provider_circuits()
