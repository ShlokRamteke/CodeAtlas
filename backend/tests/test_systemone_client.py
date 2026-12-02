"""Unit & Integration Tests for System One Client & Protocol Adapter."""

from __future__ import annotations

import httpx
import pytest

from app.semantic.client import MockSystemOneClient, SystemOneClient
from app.semantic.systemone import (
    ChoiceAnswer,
    ChoiceQuestion,
    NoulAnswer,
    NoulQuestion,
    ScoreAnswer,
    ScoreQuestion,
    SystemOneRequest,
    SystemOneResponse,
)


def test_systemone_request_serialization():
    """Verify request schema serialization for choice, noul, and score questions."""
    req = SystemOneRequest(
        model="laya-v1",
        state={"file_path": "app/api/endpoints.py", "lines": 42},
        questions={
            "q_arch": ChoiceQuestion(
                instructions="Classify symbol role",
                options=["controller", "service", "repository"],
            ),
            "q_invariant": NoulQuestion(instructions="Is this an architectural invariant?"),
            "q_complexity": ScoreQuestion(
                instructions="Rate complexity",
                legend=["simple", "moderate", "complex"],
            ),
        },
    )

    data = req.model_dump()
    assert data["model"] == "laya-v1"
    assert data["questions"]["q_arch"]["type"] == "choice"
    assert data["questions"]["q_arch"]["options"] == ["controller", "service", "repository"]
    assert data["questions"]["q_invariant"]["type"] == "noul"
    assert data["questions"]["q_complexity"]["type"] == "score"
    assert data["questions"]["q_complexity"]["legend"] == ["simple", "moderate", "complex"]


def test_systemone_response_deserialization():
    """Verify polymorphic answer parsing for response payload."""
    payload = {
        "model": "laya-v1",
        "answers": {
            "q_arch": {
                "type": "choice",
                "choice": "controller",
                "confidence": 0.96,
                "probabilities": {"controller": 0.96, "service": 0.04},
            },
            "q_invariant": {
                "type": "noul",
                "noul": 0.92,
            },
            "q_complexity": {
                "type": "score",
                "score": 0.75,
                "confidence": 0.88,
                "legend": ["simple", "moderate", "complex"],
            },
        },
        "usage": {"input_tokens": 85, "output_tokens": 12},
    }

    res = SystemOneResponse.model_validate(payload)
    assert res.model == "laya-v1"
    assert isinstance(res.answers["q_arch"], ChoiceAnswer)
    assert res.answers["q_arch"].choice == "controller"
    assert res.answers["q_arch"].confidence == 0.96

    assert isinstance(res.answers["q_invariant"], NoulAnswer)
    assert res.answers["q_invariant"].noul == 0.92
    assert res.answers["q_invariant"].certainty == 0.92
    assert res.answers["q_invariant"].boolean_value is True

    assert isinstance(res.answers["q_complexity"], ScoreAnswer)
    assert res.answers["q_complexity"].score == 0.75
    assert res.answers["q_complexity"].confidence == 0.88


@pytest.mark.asyncio
async def test_decide_noul_calibrated_thresholds():
    """Verify noul decision certainty thresholds and fallback behaviour."""
    mock = MockSystemOneClient(confidence_threshold=0.85)

    # 1. High confidence positive (noul = 0.95 -> certainty 0.95 >= 0.85)
    mock.set_noul_response("q_noul", 0.95)
    res = await mock.decide_noul(state="sample", instructions="test", fallback=False)
    assert res.accepted is True
    assert res.value is True
    assert res.confidence == 0.95
    assert res.source == "model"

    # 2. High confidence negative (noul = 0.05 -> certainty 0.95 >= 0.85)
    mock.set_noul_response("q_noul", 0.05)
    res = await mock.decide_noul(state="sample", instructions="test", fallback=True)
    assert res.accepted is True
    assert res.value is False
    assert res.confidence == pytest.approx(0.95)
    assert res.source == "model"

    # 3. Ambiguous confidence (noul = 0.60 -> certainty 0.60 < 0.85) -> triggers fallback
    mock.set_noul_response("q_noul", 0.60)
    res = await mock.decide_noul(state="sample", instructions="test", fallback=False)
    assert res.accepted is False
    assert res.value is False  # Fallback value returned
    assert res.confidence == pytest.approx(0.60)
    assert res.source == "fallback"
    assert "below_threshold" in res.fallback_reason


@pytest.mark.asyncio
async def test_decide_choice_confidence_and_options_validation():
    """Verify choice classification confidence gating and option validation."""
    mock = MockSystemOneClient(confidence_threshold=0.85)

    # 1. High confidence valid choice
    mock.set_choice_response("q_choice", "service", confidence=0.92)
    res = await mock.decide_choice(
        state="class UserService",
        instructions="Pick role",
        options=["controller", "service", "repository"],
        fallback="utility",
    )
    assert res.accepted is True
    assert res.value == "service"
    assert res.confidence == 0.92
    assert res.source == "model"

    # 2. Low confidence choice -> fallback
    mock.set_choice_response("q_choice", "controller", confidence=0.72)
    res = await mock.decide_choice(
        state="ambiguous code",
        instructions="Pick role",
        options=["controller", "service"],
        fallback="utility",
    )
    assert res.accepted is False
    assert res.value == "utility"
    assert res.confidence == 0.72
    assert res.source == "fallback"

    # 3. Choice not in options -> fallback
    mock.set_choice_response("q_choice", "unknown_role", confidence=0.99)
    res = await mock.decide_choice(
        state="class UserService",
        instructions="Pick role",
        options=["controller", "service"],
        fallback="utility",
    )
    assert res.accepted is False
    assert res.value == "utility"
    assert res.source == "fallback"
    assert "not_in_options" in res.fallback_reason


@pytest.mark.asyncio
async def test_decide_score_calibrated_confidence():
    """Verify continuous score evaluation with confidence gating."""
    mock = MockSystemOneClient(confidence_threshold=0.85)

    # 1. High confidence score
    mock.set_score_response("q_score", score=0.82, confidence=0.91)
    res = await mock.decide_score(
        state="code metrics",
        instructions="Score risk",
        legend=["low", "high"],
        fallback=0.1,
    )
    assert res.accepted is True
    assert res.value == 0.82
    assert res.confidence == 0.91
    assert res.source == "model"

    # 2. Low confidence score -> fallback
    mock.set_score_response("q_score", score=0.82, confidence=0.65)
    res = await mock.decide_score(
        state="code metrics",
        instructions="Score risk",
        legend=["low", "high"],
        fallback=0.0,
    )
    assert res.accepted is False
    assert res.value == 0.0
    assert res.confidence == 0.65
    assert res.source == "fallback"


@pytest.mark.asyncio
async def test_evaluate_batch_heterogeneous_questions():
    """Verify batch evaluation of multiple question types in one forward pass."""
    mock = MockSystemOneClient(confidence_threshold=0.85)

    mock.set_choice_response("role", "repository", confidence=0.94)
    mock.set_noul_response("has_side_effects", 0.02)  # High confidence False
    mock.set_score_response("risk_score", 0.35, confidence=0.60)  # Low confidence -> fallback

    questions = {
        "role": ChoiceQuestion(
            instructions="Role",
            options=["service", "repository", "controller"],
        ),
        "has_side_effects": NoulQuestion(instructions="Has side effects?"),
        "risk_score": ScoreQuestion(
            instructions="Risk score",
            legend=["low", "medium", "high"],
        ),
    }
    fallbacks = {
        "role": "utility",
        "has_side_effects": True,
        "risk_score": 0.5,
    }

    results = await mock.evaluate_batch(
        state="class UserRepository: ...",
        questions=questions,
        fallbacks=fallbacks,
    )

    assert len(results) == 3

    assert results["role"].accepted is True
    assert results["role"].value == "repository"
    assert results["role"].source == "model"

    assert results["has_side_effects"].accepted is True
    assert results["has_side_effects"].value is False
    assert results["has_side_effects"].source == "model"

    assert results["risk_score"].accepted is False
    assert results["risk_score"].value == 0.5  # Used fallback
    assert results["risk_score"].source == "fallback"


@pytest.mark.asyncio
async def test_offline_connection_fallback():
    """Verify simulated network disconnect triggers deterministic fallback cleanly."""
    mock = MockSystemOneClient(offline=True)

    res = await mock.decide_noul(
        state="data",
        instructions="Check offline",
        fallback=False,
    )
    assert res.accepted is False
    assert res.value is False
    assert res.source == "fallback"
    assert "ConnectError" in res.fallback_reason


@pytest.mark.asyncio
async def test_client_disabled_configuration():
    """Verify client immediately uses fallback when DECISION_MODEL_ENABLED=False."""
    client = SystemOneClient(enabled=False)

    res = await client.decide_choice(
        state="data",
        instructions="Check disabled",
        options=["a", "b"],
        fallback="default",
    )
    assert res.accepted is False
    assert res.value == "default"
    assert res.fallback_reason == "client_disabled"


@pytest.mark.asyncio
async def test_http_mock_transport_integration():
    """Verify SystemOneClient sends TypeSafe/Kev criteria wire payload and parses response."""

    def mock_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/systemone"
        import json

        data = json.loads(request.content)
        assert data["model"] == "kev-latest"
        assert "q1" in data["questions"]
        # Wire format must use TypeSafe/Kev 'criteria' mapping for choice questions
        assert data["questions"]["q1"]["criteria"] == {
            "controller": None,
            "service": None,
        }
        assert "options" not in data["questions"]["q1"]

        return httpx.Response(
            200,
            json={
                "model": "kev-latest",
                "answers": {
                    "q1": {
                        "type": "choice",
                        "choice": "controller",
                        "confidence": 0.98,
                        "probabilities": {"controller": 0.98, "service": 0.02},
                    }
                },
                "usage": {"input_tokens": 24, "output_tokens": 4},
                "latency_ms": 18.4,
            },
        )

    transport = httpx.MockTransport(mock_handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        client = SystemOneClient(
            base_url="http://localhost:8009",
            http_client=http_client,
            confidence_threshold=0.85,
        )

        res = await client.decide_choice(
            state="def get_users(): ...",
            instructions="Pick role",
            options=["controller", "service"],
            fallback="utility",
            question_id="q1",
        )
        assert res.accepted is True
        assert res.value == "controller"
        assert res.confidence == 0.98
        assert res.source == "model"


@pytest.mark.asyncio
async def test_kev_full_wire_contract_auth_and_health():
    """Verify Kev /v1/models health check, Bearer auth, criteria dicts/lists, and dict legend."""
    import json

    def kev_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization") == "Bearer kev-secret-token"

        if request.url.path == "/v1/models":
            return httpx.Response(
                200,
                json={"models": [{"name": "kev-latest"}, {"name": "jev-latest"}]},
            )

        if request.url.path == "/v1/systemone":
            payload = json.loads(request.content)
            assert payload["model"] == "kev-latest"
            qs = payload["questions"]
            assert qs["dept"]["criteria"] == {
                "returns": "Exchanges and refunds",
                "billing": "Charges and invoices",
            }
            assert qs["urgent"]["type"] == "noul"
            assert qs["severity"]["criteria"] == ["low", "medium", "high"]

            return httpx.Response(
                200,
                json={
                    "model": "kev-latest",
                    "answers": {
                        "dept": {
                            "type": "choice",
                            "choice": "billing",
                            "confidence": 0.91,
                            "probabilities": {"returns": 0.04, "billing": 0.96},
                        },
                        "urgent": {"type": "noul", "noul": 0.94},
                        "severity": {
                            "type": "score",
                            "score": 1.88,
                            "confidence": 0.89,
                            "legend": {"0": "low", "1": "medium", "2": "high"},
                            "probabilities": {"0": 0.02, "1": 0.08, "2": 0.90},
                        },
                    },
                    "usage": {
                        "input_tokens": 42,
                        "output_tokens": 12,
                        "state_tokens": 30,
                        "state_tokens_used": 30,
                    },
                    "latency_ms": 22.5,
                    "truncated": False,
                },
            )

        return httpx.Response(404)

    transport = httpx.MockTransport(kev_handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        client = SystemOneClient(
            base_url="http://localhost:8009",
            api_key="kev-secret-token",
            http_client=http_client,
            confidence_threshold=0.85,
        )

        assert await client.check_health() is True

        results = await client.evaluate_batch(
            state="I was charged twice on my invoice.",
            questions={
                "dept": ChoiceQuestion(
                    instructions="Which team handles this?",
                    criteria={
                        "returns": "Exchanges and refunds",
                        "billing": "Charges and invoices",
                    },
                ),
                "urgent": NoulQuestion(instructions="Needs urgent attention?"),
                "severity": ScoreQuestion(
                    instructions="How severe?",
                    criteria=["low", "medium", "high"],
                ),
            },
            fallbacks={"dept": "returns", "urgent": False, "severity": 0.0},
        )

        assert results["dept"].accepted is True
        assert results["dept"].value == "billing"
        assert results["urgent"].accepted is True
        assert results["urgent"].value is True
        assert results["severity"].accepted is True
        assert results["severity"].value == 1.88
        assert isinstance(results["severity"].raw_answer, ScoreAnswer)
        assert results["severity"].raw_answer.legend == {
            "0": "low",
            "1": "medium",
            "2": "high",
        }


@pytest.mark.asyncio
async def test_cloudflare_clef_wire_contract_and_chunking():
    """Verify Cloudflare Workers AI Clef endpoint, result unwrapping, health, and 64-question chunking."""
    import json

    seen_batch_sizes: list[int] = []

    def cf_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization") == "Bearer cf-test-token"

        if request.url.path == "/client/v4/accounts/acct-123/ai/models/search":
            assert request.url.params.get("search") == "clef"
            return httpx.Response(
                200, json={"success": True, "result": [{"name": "@cf/cloudflare/clef-flash"}]}
            )

        if request.url.path == "/client/v4/accounts/acct-123/ai/run/@cf/cloudflare/clef-flash":
            payload = json.loads(request.content)
            assert payload["model"] == "clef-flash"
            qs = payload["questions"]
            seen_batch_sizes.append(len(qs))
            answers = {}
            for q_id, q_spec in qs.items():
                if q_spec["type"] == "choice":
                    first_key = next(iter(q_spec["criteria"].keys()))
                    answers[q_id] = {
                        "type": "choice",
                        "choice": first_key,
                        "confidence": 0.93,
                        "probabilities": {first_key: 0.96},
                    }
                elif q_spec["type"] == "noul":
                    answers[q_id] = {"type": "noul", "noul": 0.95}

            return httpx.Response(
                200,
                json={
                    "success": True,
                    "errors": [],
                    "messages": [],
                    "result": {
                        "model": "clef-flash",
                        "answers": answers,
                        "usage": {"input_tokens": 50, "output_tokens": 0},
                    },
                },
            )

        return httpx.Response(404)

    transport = httpx.MockTransport(cf_handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        client = SystemOneClient(
            provider="cloudflare",
            base_url="https://api.cloudflare.com/client/v4",
            account_id="acct-123",
            api_key="cf-test-token",
            model="@cf/cloudflare/clef-flash",
            http_client=http_client,
            confidence_threshold=0.85,
        )

        assert await client.check_health() is True

        # 70 questions should automatically split into 64 + 6 for Cloudflare's limit
        questions = {
            f"q_{i}": ChoiceQuestion(
                instructions="Classify role",
                options=["service", "utility"],
            )
            for i in range(70)
        }
        fallbacks = {f"q_{i}": "utility" for i in range(70)}

        results = await client.evaluate_batch(
            state="class BillingService: ...",
            questions=questions,
            fallbacks=fallbacks,
        )

        assert seen_batch_sizes == [64, 6]
        assert len(results) == 70
        assert all(r.accepted is True and r.value == "service" for r in results.values())


@pytest.mark.asyncio
async def test_cloudflare_clef_missing_credentials_and_error_envelope():
    """Verify missing Cloudflare credentials or Workers AI failure triggers deterministic fallback."""
    client_no_creds = SystemOneClient(
        provider="cloudflare",
        base_url="https://api.cloudflare.com/client/v4",
        account_id="",
        api_key="",
    )
    assert await client_no_creds.check_health() is False
    res = await client_no_creds.decide_noul(
        state="sample",
        instructions="Is invariant?",
        fallback=False,
    )
    assert res.accepted is False
    assert res.value is False
    assert res.source == "fallback"
    assert res.fallback_reason == "cloudflare_credentials_missing"

    def cf_error_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "success": False,
                "errors": [{"code": 1000, "message": "Workers AI error"}],
                "result": None,
            },
        )

    transport = httpx.MockTransport(cf_error_handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        client_err = SystemOneClient(
            provider="cloudflare",
            base_url="https://api.cloudflare.com/client/v4",
            account_id="acct-123",
            api_key="cf-test-token",
            model="clef",
            http_client=http_client,
        )
        err_res = await client_err.decide_choice(
            state="sample",
            instructions="Pick",
            options=["a", "b"],
            fallback="b",
        )
        assert err_res.accepted is False
        assert err_res.value == "b"
        assert err_res.source == "fallback"
        assert "RuntimeError" in err_res.fallback_reason


def test_systemone_for_indexing_respects_indexing_flag(monkeypatch):
    """Verify SystemOneClient.for_indexing() stays disabled unless explicitly opted in."""
    from app.core.config import settings

    monkeypatch.setattr(settings, "DECISION_MODEL_ENABLED", True)
    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_ENABLED", False)
    assert SystemOneClient.for_indexing().enabled is False

    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_ENABLED", True)
    assert SystemOneClient.for_indexing().enabled is True
