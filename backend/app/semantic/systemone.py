"""System One (/v1/systemone) Protocol & Schema Definitions.

Implements the typed, non-autoregressive decision model protocol:
- choice: categorical classification over defined options
- noul: boolean yes/no probabilistic assessment
- score: ordered numeric evaluation with scale legend
"""

from __future__ import annotations

from typing import Annotated, Any, Generic, Literal, TypeVar, Union

from pydantic import BaseModel, Field, model_validator

QuestionType = Literal["noul", "choice", "score"]


class NoulQuestion(BaseModel):
    """Boolean yes/no question returning a probability in [0, 1]."""

    type: Literal["noul"] = "noul"
    instructions: str
    criteria: dict[str, Any] | None = None

    def to_wire_dict(self) -> dict[str, Any]:
        """Serialize to the TypeSafe / Kev /v1/systemone wire shape."""
        payload: dict[str, Any] = {
            "type": self.type,
            "instructions": self.instructions,
        }
        if self.criteria is not None:
            payload["criteria"] = self.criteria
        return payload


class ChoiceQuestion(BaseModel):
    """Categorical question selecting from discrete options or criteria descriptions."""

    type: Literal["choice"] = "choice"
    instructions: str
    options: list[str] | None = None
    criteria: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _validate_options_or_criteria(self) -> ChoiceQuestion:
        keys = self.option_keys()
        if not keys:
            raise ValueError("ChoiceQuestion requires at least one option or criteria entry")
        if len(keys) > 255:
            raise ValueError("ChoiceQuestion supports at most 255 options")
        return self

    def option_keys(self) -> list[str]:
        """Return ordered discrete option keys regardless of options/criteria form."""
        if self.criteria is not None:
            return list(self.criteria.keys())
        return list(self.options or [])

    def to_wire_dict(self) -> dict[str, Any]:
        """Serialize to TypeSafe / Kev wire format using criteria mapping."""
        criteria_map = (
            self.criteria
            if self.criteria is not None
            else {opt: None for opt in (self.options or [])}
        )
        return {
            "type": self.type,
            "instructions": self.instructions,
            "criteria": criteria_map,
        }


class ScoreQuestion(BaseModel):
    """Continuous or discrete rating against an ordered scale."""

    type: Literal["score"] = "score"
    instructions: str
    legend: list[str] | None = None
    criteria: list[Any] | None = None

    @model_validator(mode="after")
    def _validate_legend_or_criteria(self) -> ScoreQuestion:
        levels = self.criteria if self.criteria is not None else self.legend
        if not levels or len(levels) < 2:
            raise ValueError("ScoreQuestion requires at least 2 legend/criteria levels")
        if len(levels) > 255:
            raise ValueError("ScoreQuestion supports at most 255 levels")
        return self

    def to_wire_dict(self) -> dict[str, Any]:
        """Serialize to TypeSafe / Kev wire format using ordered criteria list."""
        levels = self.criteria if self.criteria is not None else (self.legend or [])
        return {
            "type": self.type,
            "instructions": self.instructions,
            "criteria": list(levels),
        }


SystemOneQuestion = Annotated[
    Union[NoulQuestion, ChoiceQuestion, ScoreQuestion],
    Field(discriminator="type"),
]


class NoulAnswer(BaseModel):
    """Answer for a noul question containing raw probability of 'yes'."""

    type: Literal["noul"] = "noul"
    noul: float = Field(ge=0.0, le=1.0)

    @property
    def certainty(self) -> float:
        """Calibrated certainty distance from 0.5 uncertainty."""
        return max(self.noul, 1.0 - self.noul)

    @property
    def boolean_value(self) -> bool:
        """Binary resolution above 0.5 midpoint."""
        return self.noul >= 0.5


class ChoiceAnswer(BaseModel):
    """Answer for a choice question with distribution and top confidence."""

    type: Literal["choice"] = "choice"
    choice: str
    probabilities: dict[str, float] = Field(default_factory=dict)
    confidence: float = Field(ge=0.0, le=1.0)


class ScoreAnswer(BaseModel):
    """Answer for a score question with numeric score and confidence."""

    type: Literal["score"] = "score"
    score: float
    confidence: float = Field(ge=0.0, le=1.0)
    legend: dict[str, str] | list[str] = Field(default_factory=dict)
    probabilities: dict[str, float] = Field(default_factory=dict)


SystemOneAnswer = Annotated[
    Union[NoulAnswer, ChoiceAnswer, ScoreAnswer],
    Field(discriminator="type"),
]


class SystemOneUsage(BaseModel):
    """Token telemetry reported by System One runtime."""

    input_tokens: int = 0
    output_tokens: int = 0
    state_tokens: int | None = None
    state_tokens_used: int | None = None


class SystemOneRequest(BaseModel):
    """Wire request payload for POST /v1/systemone or Cloudflare Workers AI Clef."""

    model: str = "clef-flash"
    state: Any
    questions: dict[str, SystemOneQuestion]

    def to_wire_payload(self, model_override: str | None = None) -> dict[str, Any]:
        """Serialize request to TypeSafe / Kev / Cloudflare Clef JSON shape."""
        return {
            "model": model_override or self.model,
            "state": self.state,
            "questions": {q_id: q.to_wire_dict() for q_id, q in self.questions.items()},
        }


class SystemOneResponse(BaseModel):
    """Wire response payload from POST /v1/systemone."""

    model: str
    answers: dict[str, SystemOneAnswer]
    usage: SystemOneUsage | None = None
    latency_ms: float | None = None
    truncated: bool | None = None


T = TypeVar("T")


class DecisionResult(BaseModel, Generic[T]):
    """Calibrated decision outcome with deterministic fallback traceability."""

    accepted: bool
    value: T
    confidence: float
    source: Literal["model", "fallback"]
    raw_answer: SystemOneAnswer | None = None
    fallback_reason: str | None = None
