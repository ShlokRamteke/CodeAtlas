"""System One Client and Calibrated Protocol Adapter.

Connects to non-autoregressive decision model servers implementing /v1/systemone.
Provides calibrated probability parsing, strict confidence gating (>= 0.85),
deterministic fallbacks, and a mock provider for fast offline unit testing.
"""

from __future__ import annotations

import logging
from typing import Any, Callable

import httpx

from app.core.config import settings
from app.core.provider_circuit import (
    ProviderCircuitBreaker,
    ProviderCircuitOpenError,
    classify_provider_failure,
    get_provider_circuit,
)
from app.semantic.systemone import (
    ChoiceAnswer,
    ChoiceQuestion,
    DecisionResult,
    NoulAnswer,
    NoulQuestion,
    ScoreAnswer,
    ScoreQuestion,
    SystemOneAnswer,
    SystemOneQuestion,
    SystemOneRequest,
    SystemOneResponse,
)

logger = logging.getLogger(__name__)


CLOUDFLARE_MAX_QUESTIONS = 64
MAX_SYSTEMONE_TIMEOUT_SECONDS = 30.0
INDEXING_CLASSIFIER_FLAGS = {
    "symbol_roles": "DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED",
    "commit_intent": "DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED",
    "container_roles": "DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED",
}


class SystemOneClient:
    """Async client for System One decision models (Cloudflare Clef & Kev) with fallback."""

    def __init__(
        self,
        base_url: str | None = None,
        timeout: float | None = None,
        enabled: bool | None = None,
        confidence_threshold: float | None = None,
        model: str | None = None,
        api_key: str | None = None,
        provider: str | None = None,
        account_id: str | None = None,
        http_client: httpx.AsyncClient | None = None,
        circuit_breaker: ProviderCircuitBreaker | None = None,
    ) -> None:
        self.base_url = (base_url or settings.DECISION_MODEL_URL).rstrip("/")
        raw_timeout = timeout if timeout is not None else settings.DECISION_MODEL_TIMEOUT
        self.timeout = max(0.1, min(float(raw_timeout), MAX_SYSTEMONE_TIMEOUT_SECONDS))
        self.enabled = enabled if enabled is not None else settings.DECISION_MODEL_ENABLED
        self.confidence_threshold = (
            confidence_threshold
            if confidence_threshold is not None
            else settings.DECISION_CONFIDENCE_THRESHOLD
        )
        if provider is not None:
            self.provider = provider.lower()
        elif base_url is not None and not self._looks_like_cloudflare_url(self.base_url):
            # Explicit non-Cloudflare URL (e.g. local Kev server or test mock) uses /v1/systemone
            self.provider = "systemone"
        else:
            self.provider = settings.DECISION_MODEL_PROVIDER.lower()

        if model is not None:
            self.model = model
        elif self.provider == "cloudflare":
            self.model = settings.DECISION_MODEL_NAME
        elif settings.DECISION_MODEL_NAME in (
            "clef",
            "clef-flash",
            "@cf/cloudflare/clef",
            "@cf/cloudflare/clef-flash",
        ):
            self.model = "kev-latest"
        else:
            self.model = settings.DECISION_MODEL_NAME

        self.account_id = account_id if account_id is not None else settings.CLOUDFLARE_ACCOUNT_ID
        self.api_key = (
            api_key
            if api_key is not None
            else (
                settings.DECISION_MODEL_API_KEY
                or (settings.CLOUDFLARE_AUTH_TOKEN if self.provider == "cloudflare" else None)
            )
        )
        self._http_client = http_client
        self._circuit = circuit_breaker or get_provider_circuit(
            f"systemone:{self.provider}:{self.base_url}:{self.model}"
        )
        self.last_usage: dict[str, int] = {
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "latency_ms": 0,
        }

    @classmethod
    def for_indexing(cls, classifier: str | None = None) -> SystemOneClient:
        """Return a client scoped by the master indexing flag and optional classifier flag."""
        enabled = settings.DECISION_MODEL_ENABLED and settings.DECISION_MODEL_INDEXING_ENABLED
        if classifier is not None:
            try:
                flag_name = INDEXING_CLASSIFIER_FLAGS[classifier]
            except KeyError as exc:
                raise ValueError(f"Unknown indexing classifier: {classifier}") from exc
            enabled = enabled and bool(getattr(settings, flag_name))
        return cls(enabled=enabled)

    @property
    def circuit_status(self) -> dict[str, Any]:
        return self._circuit.snapshot()

    @staticmethod
    def _looks_like_cloudflare_url(url: str) -> bool:
        return "api.cloudflare.com" in url or "/ai/run/" in url

    def _is_cloudflare(self) -> bool:
        return self.provider == "cloudflare" or self._looks_like_cloudflare_url(self.base_url)

    @staticmethod
    def _cloudflare_model_slug(model: str) -> str:
        slug = model.strip()
        if slug.startswith("@cf/cloudflare/"):
            slug = slug.removeprefix("@cf/cloudflare/")
        if slug in ("clef", "clef-flash"):
            return slug
        return "clef-flash"

    def _unavailable_reason(self) -> str | None:
        if not self.enabled:
            return "client_disabled"
        if (
            self._is_cloudflare()
            and "/ai/run/" not in self.base_url
            and (not self.account_id or not self.api_key)
        ):
            return "cloudflare_credentials_missing"
        circuit_reason = self._circuit.denial_reason()
        if circuit_reason is not None:
            return circuit_reason
        return None

    def _endpoint_url(self, model: str | None = None) -> str:
        if not self._is_cloudflare():
            return f"{self.base_url}/v1/systemone"
        if "/ai/run/" in self.base_url:
            return self.base_url
        if not self.account_id:
            raise ValueError("CLOUDFLARE_ACCOUNT_ID is required for Cloudflare Workers AI Clef")
        slug = self._cloudflare_model_slug(model or self.model)
        return f"{self.base_url}/accounts/{self.account_id}/ai/run/@cf/cloudflare/{slug}"

    def _headers(self) -> dict[str, str]:
        if self.api_key:
            return {"Authorization": f"Bearer {self.api_key}"}
        return {}

    async def _get_client(self) -> httpx.AsyncClient:
        if self._http_client is not None:
            return self._http_client
        return httpx.AsyncClient(timeout=self.timeout)

    async def ask(self, request: SystemOneRequest) -> SystemOneResponse:
        """Issue wire request through the provider circuit breaker."""
        denial = self._circuit.acquire()
        if denial:
            raise ProviderCircuitOpenError(denial)
        try:
            response = await self._ask_provider(request)
        except Exception as exc:
            self._circuit.record_failure(
                **classify_provider_failure(exc),
                error=f"{type(exc).__name__}: {exc}",
            )
            raise
        self._circuit.record_success()
        return response

    async def _ask_provider(self, request: SystemOneRequest) -> SystemOneResponse:
        is_cf = self._is_cloudflare()
        model_override = self._cloudflare_model_slug(request.model) if is_cf else None
        endpoint = self._endpoint_url(request.model)
        payload = request.to_wire_payload(model_override=model_override)

        client = await self._get_client()
        should_close = self._http_client is None
        try:
            response = await client.post(endpoint, json=payload, headers=self._headers())
            response.raise_for_status()
            body = response.json()
            if isinstance(body, dict) and "result" in body and "answers" not in body:
                if body.get("success") is False:
                    raise RuntimeError(f"Cloudflare Workers AI error: {body.get('errors')}")
                body = body["result"]
            return SystemOneResponse.model_validate(body)
        finally:
            if should_close:
                await client.aclose()

    async def check_health(self) -> bool:
        """Check if Cloudflare Workers AI Clef or System One server is reachable."""
        if self._unavailable_reason() is not None:
            return False
        client = await self._get_client()
        should_close = self._http_client is None
        headers = self._headers()
        try:
            if self._is_cloudflare():
                if not self.account_id:
                    return False
                response = await client.get(
                    f"{self.base_url}/accounts/{self.account_id}/ai/models/search",
                    params={"search": "clef"},
                    headers=headers,
                )
                return response.status_code == 200
            # Kev exposes GET /v1/models; fall back to GET /health for legacy servers
            response = await client.get(f"{self.base_url}/v1/models", headers=headers)
            if response.status_code == 200:
                return True
            if response.status_code == 404:
                fallback = await client.get(f"{self.base_url}/health", headers=headers)
                return fallback.status_code == 200
            return False
        except Exception:
            return False
        finally:
            if should_close:
                await client.aclose()

    async def decide_noul(
        self,
        state: Any,
        instructions: str,
        fallback: bool,
        threshold: float | None = None,
        question_id: str = "q_noul",
    ) -> DecisionResult[bool]:
        """Evaluate a boolean yes/no question with calibrated certainty gating."""
        target_threshold = threshold if threshold is not None else self.confidence_threshold

        if reason := self._unavailable_reason():
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=reason,
            )

        question = NoulQuestion(instructions=instructions)
        request = SystemOneRequest(
            model=self.model,
            state=state,
            questions={question_id: question},
        )

        try:
            response = await self.ask(request)
            raw_ans = response.answers.get(question_id)
            if not isinstance(raw_ans, NoulAnswer):
                return DecisionResult(
                    accepted=False,
                    value=fallback,
                    confidence=0.0,
                    source="fallback",
                    raw_answer=raw_ans,
                    fallback_reason="missing_or_invalid_answer_type",
                )

            certainty = raw_ans.certainty
            if certainty >= target_threshold:
                return DecisionResult(
                    accepted=True,
                    value=raw_ans.boolean_value,
                    confidence=certainty,
                    source="model",
                    raw_answer=raw_ans,
                )
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=certainty,
                source="fallback",
                raw_answer=raw_ans,
                fallback_reason=f"confidence_{certainty:.3f}_below_threshold_{target_threshold:.3f}",
            )
        except ProviderCircuitOpenError as exc:
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=exc.reason,
            )
        except Exception as exc:
            logger.warning("SystemOne noul decision failed, invoking fallback: %s", exc)
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=f"error_{type(exc).__name__}: {exc}",
            )

    async def decide_choice(
        self,
        state: Any,
        instructions: str,
        options: list[str],
        fallback: str,
        threshold: float | None = None,
        question_id: str = "q_choice",
    ) -> DecisionResult[str]:
        """Evaluate categorical choice with calibrated confidence gating."""
        target_threshold = threshold if threshold is not None else self.confidence_threshold

        if reason := self._unavailable_reason():
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=reason,
            )

        question = ChoiceQuestion(instructions=instructions, options=options)
        request = SystemOneRequest(
            model=self.model,
            state=state,
            questions={question_id: question},
        )

        try:
            response = await self.ask(request)
            raw_ans = response.answers.get(question_id)
            if not isinstance(raw_ans, ChoiceAnswer):
                return DecisionResult(
                    accepted=False,
                    value=fallback,
                    confidence=0.0,
                    source="fallback",
                    raw_answer=raw_ans,
                    fallback_reason="missing_or_invalid_answer_type",
                )

            if raw_ans.choice not in options:
                return DecisionResult(
                    accepted=False,
                    value=fallback,
                    confidence=raw_ans.confidence,
                    source="fallback",
                    raw_answer=raw_ans,
                    fallback_reason=f"choice_{raw_ans.choice}_not_in_options",
                )

            if raw_ans.confidence >= target_threshold:
                return DecisionResult(
                    accepted=True,
                    value=raw_ans.choice,
                    confidence=raw_ans.confidence,
                    source="model",
                    raw_answer=raw_ans,
                )
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=raw_ans.confidence,
                source="fallback",
                raw_answer=raw_ans,
                fallback_reason=f"confidence_{raw_ans.confidence:.3f}_below_threshold_{target_threshold:.3f}",
            )
        except ProviderCircuitOpenError as exc:
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=exc.reason,
            )
        except Exception as exc:
            logger.warning("SystemOne choice decision failed, invoking fallback: %s", exc)
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=f"error_{type(exc).__name__}: {exc}",
            )

    async def decide_score(
        self,
        state: Any,
        instructions: str,
        legend: list[str],
        fallback: float,
        threshold: float | None = None,
        question_id: str = "q_score",
    ) -> DecisionResult[float]:
        """Evaluate continuous/ordinal score rating with confidence gating."""
        target_threshold = threshold if threshold is not None else self.confidence_threshold

        if reason := self._unavailable_reason():
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=reason,
            )

        question = ScoreQuestion(instructions=instructions, legend=legend)
        request = SystemOneRequest(
            model=self.model,
            state=state,
            questions={question_id: question},
        )

        try:
            response = await self.ask(request)
            raw_ans = response.answers.get(question_id)
            if not isinstance(raw_ans, ScoreAnswer):
                return DecisionResult(
                    accepted=False,
                    value=fallback,
                    confidence=0.0,
                    source="fallback",
                    raw_answer=raw_ans,
                    fallback_reason="missing_or_invalid_answer_type",
                )

            if raw_ans.confidence >= target_threshold:
                return DecisionResult(
                    accepted=True,
                    value=raw_ans.score,
                    confidence=raw_ans.confidence,
                    source="model",
                    raw_answer=raw_ans,
                )
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=raw_ans.confidence,
                source="fallback",
                raw_answer=raw_ans,
                fallback_reason=f"confidence_{raw_ans.confidence:.3f}_below_threshold_{target_threshold:.3f}",
            )
        except ProviderCircuitOpenError as exc:
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=exc.reason,
            )
        except Exception as exc:
            logger.warning("SystemOne score decision failed, invoking fallback: %s", exc)
            return DecisionResult(
                accepted=False,
                value=fallback,
                confidence=0.0,
                source="fallback",
                fallback_reason=f"error_{type(exc).__name__}: {exc}",
            )

    async def evaluate_batch(
        self,
        state: Any,
        questions: dict[str, SystemOneQuestion],
        fallbacks: dict[str, Any],
        threshold: float | None = None,
    ) -> dict[str, DecisionResult[Any]]:
        """Evaluate a batch of heterogeneous questions in a single forward pass."""
        target_threshold = threshold if threshold is not None else self.confidence_threshold
        results: dict[str, DecisionResult[Any]] = {}
        accumulated_prompt = 0
        accumulated_completion = 0
        accumulated_latency = 0.0

        if reason := self._unavailable_reason():
            for q_id, fb in fallbacks.items():
                results[q_id] = DecisionResult(
                    accepted=False,
                    value=fb,
                    confidence=0.0,
                    source="fallback",
                    fallback_reason=reason,
                )
            self.last_usage = {
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "latency_ms": 0,
            }
            return results

        if not questions:
            self.last_usage = {
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "latency_ms": 0,
            }
            return results

        items = list(questions.items())
        chunk_size = CLOUDFLARE_MAX_QUESTIONS if self._is_cloudflare() else len(items)

        for start in range(0, len(items), chunk_size):
            chunk_questions = dict(items[start : start + chunk_size])
            request = SystemOneRequest(
                model=self.model,
                state=state,
                questions=chunk_questions,
            )

            try:
                response = await self.ask(request)
                if response.usage is not None:
                    accumulated_prompt += int(response.usage.input_tokens or 0)
                    accumulated_completion += int(response.usage.output_tokens or 0)
                if response.latency_ms is not None:
                    accumulated_latency += float(response.latency_ms)
                for q_id, q_spec in chunk_questions.items():
                    fb = fallbacks.get(q_id)
                    ans = response.answers.get(q_id)

                    if ans is None:
                        results[q_id] = DecisionResult(
                            accepted=False,
                            value=fb,
                            confidence=0.0,
                            source="fallback",
                            fallback_reason="question_id_not_in_response",
                        )
                    elif isinstance(ans, NoulAnswer):
                        cert = ans.certainty
                        if cert >= target_threshold:
                            results[q_id] = DecisionResult(
                                accepted=True,
                                value=ans.boolean_value,
                                confidence=cert,
                                source="model",
                                raw_answer=ans,
                            )
                        else:
                            results[q_id] = DecisionResult(
                                accepted=False,
                                value=fb,
                                confidence=cert,
                                source="fallback",
                                raw_answer=ans,
                                fallback_reason=f"confidence_{cert:.3f}_below_threshold_{target_threshold:.3f}",
                            )
                    elif isinstance(ans, ChoiceAnswer):
                        options = q_spec.option_keys() if isinstance(q_spec, ChoiceQuestion) else []
                        if options and ans.choice not in options:
                            results[q_id] = DecisionResult(
                                accepted=False,
                                value=fb,
                                confidence=ans.confidence,
                                source="fallback",
                                raw_answer=ans,
                                fallback_reason=f"choice_{ans.choice}_not_in_options",
                            )
                        elif ans.confidence >= target_threshold:
                            results[q_id] = DecisionResult(
                                accepted=True,
                                value=ans.choice,
                                confidence=ans.confidence,
                                source="model",
                                raw_answer=ans,
                            )
                        else:
                            results[q_id] = DecisionResult(
                                accepted=False,
                                value=fb,
                                confidence=ans.confidence,
                                source="fallback",
                                raw_answer=ans,
                                fallback_reason=f"confidence_{ans.confidence:.3f}_below_threshold_{target_threshold:.3f}",
                            )
                    elif isinstance(ans, ScoreAnswer):
                        if ans.confidence >= target_threshold:
                            results[q_id] = DecisionResult(
                                accepted=True,
                                value=ans.score,
                                confidence=ans.confidence,
                                source="model",
                                raw_answer=ans,
                            )
                        else:
                            results[q_id] = DecisionResult(
                                accepted=False,
                                value=fb,
                                confidence=ans.confidence,
                                source="fallback",
                                raw_answer=ans,
                                fallback_reason=f"confidence_{ans.confidence:.3f}_below_threshold_{target_threshold:.3f}",
                            )
                    else:
                        results[q_id] = DecisionResult(
                            accepted=False,
                            value=fb,
                            confidence=0.0,
                            source="fallback",
                            raw_answer=ans,
                            fallback_reason="unsupported_answer_type",
                        )
            except ProviderCircuitOpenError as exc:
                logger.debug(
                    "SystemOne circuit open (%s); returning deterministic fallbacks", exc.reason
                )
                for q_id in chunk_questions:
                    results[q_id] = DecisionResult(
                        accepted=False,
                        value=fallbacks.get(q_id),
                        confidence=0.0,
                        source="fallback",
                        fallback_reason=exc.reason,
                    )
            except Exception as exc:
                logger.warning("SystemOne batch evaluation failed, falling back: %s", exc)
                for q_id in chunk_questions:
                    results[q_id] = DecisionResult(
                        accepted=False,
                        value=fallbacks.get(q_id),
                        confidence=0.0,
                        source="fallback",
                        fallback_reason=f"error_{type(exc).__name__}: {exc}",
                    )
            finally:
                self.last_usage = {
                    "prompt_tokens": accumulated_prompt,
                    "completion_tokens": accumulated_completion,
                    "latency_ms": int(accumulated_latency),
                }
        self.last_usage = {
            "prompt_tokens": accumulated_prompt,
            "completion_tokens": accumulated_completion,
            "latency_ms": int(accumulated_latency),
        }
        return results


class MockSystemOneClient(SystemOneClient):
    """In-memory mock decision client for fast deterministic unit & CI testing."""

    def __init__(
        self,
        responses: dict[str, SystemOneAnswer] | None = None,
        handler: Callable[[str, SystemOneQuestion, Any], SystemOneAnswer | None] | None = None,
        offline: bool = False,
        confidence_threshold: float = 0.85,
        enabled: bool = True,
    ) -> None:
        super().__init__(
            base_url="http://mock-systemone:8081",
            confidence_threshold=confidence_threshold,
            enabled=enabled,
        )
        self.preset_responses: dict[str, SystemOneAnswer] = responses or {}
        self.handler = handler
        self.offline = offline

    def set_response(self, question_id: str, answer: SystemOneAnswer) -> None:
        """Register a canned answer for a specific question ID."""
        self.preset_responses[question_id] = answer

    def set_noul_response(self, question_id: str, noul: float) -> None:
        """Register a canned boolean/noul probability answer."""
        self.preset_responses[question_id] = NoulAnswer(noul=noul)

    def set_choice_response(
        self,
        question_id: str,
        choice: str,
        confidence: float = 0.95,
        probabilities: dict[str, float] | None = None,
    ) -> None:
        """Register a canned categorical choice answer."""
        probs = probabilities or {choice: confidence}
        self.preset_responses[question_id] = ChoiceAnswer(
            choice=choice,
            confidence=confidence,
            probabilities=probs,
        )

    def set_score_response(
        self,
        question_id: str,
        score: float,
        confidence: float = 0.95,
        legend: list[str] | None = None,
    ) -> None:
        """Register a canned score answer."""
        self.preset_responses[question_id] = ScoreAnswer(
            score=score,
            confidence=confidence,
            legend=legend or ["low", "high"],
        )

    def set_offline(self, offline: bool = True) -> None:
        """Simulate network disconnection."""
        self.offline = offline

    async def check_health(self) -> bool:
        """Check mock decision server availability."""
        return not self.offline and self.enabled

    async def ask(self, request: SystemOneRequest) -> SystemOneResponse:
        """Process request against registered canned responses or dynamic handler."""
        if self.offline:
            raise httpx.ConnectError(
                "Mock System One server is offline (simulated connection failure)"
            )

        answers: dict[str, SystemOneAnswer] = {}
        for q_id, q_spec in request.questions.items():
            if q_id in self.preset_responses:
                answers[q_id] = self.preset_responses[q_id]
            elif self.handler is not None:
                handled = self.handler(q_id, q_spec, request.state)
                if handled is not None:
                    answers[q_id] = handled

        return SystemOneResponse(
            model=request.model,
            answers=answers,
        )
