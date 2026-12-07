from __future__ import annotations

import uuid
from datetime import datetime
from typing import List

from pydantic import BaseModel, Field


class ModelUsage(BaseModel):
    provider: str
    model: str
    total_tokens: int = 0
    model_calls: int = 0
    cost_usd: float = 0.0


class UsageSummary(BaseModel):
    tenant_id: uuid.UUID
    period_start: datetime
    period_end: datetime
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    model_calls: int = 0
    cost_usd: float = 0.0
    investigation_count: int = 0
    monthly_token_budget: int = 0
    monthly_cost_budget_usd: float = 0.0
    token_budget_used_percent: float = 0.0
    cost_budget_used_percent: float = 0.0
    by_model: List[ModelUsage] = Field(default_factory=list)
