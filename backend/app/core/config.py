from __future__ import annotations

from typing import Any

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    PROJECT_NAME: str = "CodeAtlas"
    VERSION: str = "0.1.0"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = "development"

    # Database
    POSTGRES_USER: str = "postgres"
    POSTGRES_PASSWORD: str = "postgres"
    POSTGRES_HOST: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "codeatlas"
    DATABASE_URL: str | None = None

    # External APIs & Authentication
    GITHUB_TOKEN: str | None = None

    # GitHub App (read-only MVP, ADR-003)
    GITHUB_APP_ID: str | None = None
    GITHUB_APP_PRIVATE_KEY: str | None = None
    GITHUB_APP_CLIENT_ID: str | None = None
    GITHUB_APP_CLIENT_SECRET: str | None = None
    GITHUB_APP_SLUG: str = "codeatlas"
    GITHUB_APP_NAME: str = "CodeAtlas"
    GITHUB_APP_WEBHOOK_SECRET: str | None = None
    GITHUB_OAUTH_REDIRECT_URL: str | None = None
    BACKEND_PUBLIC_URL: str = "http://localhost:8000"
    FRONTEND_URL: str = "http://localhost:3000"
    SESSION_SECRET: str | None = None
    REDIS_URL: str = "redis://localhost:6379/0"
    INDEXING_JOB_MAX_ATTEMPTS: int = 3
    INDEXING_JOB_TIMEOUT_SECONDS: int = 900

    # Rate limiting (Redis fixed window)
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_REQUESTS_PER_MINUTE: int = 120
    RATE_LIMIT_WINDOW_SECONDS: int = 60

    # LLM usage budget and cost accounting
    LLM_INPUT_COST_PER_MILLION: float = 3.0
    LLM_OUTPUT_COST_PER_MILLION: float = 15.0
    LLM_MONTHLY_TOKEN_BUDGET: int = 1_000_000
    LLM_MONTHLY_COST_BUDGET_USD: float = 10.0

    # Caching & audit logging
    CACHE_ENABLED: bool = True
    CACHE_TTL_SECONDS: int = 60
    AUDIT_LOG_ENABLED: bool = True
    OPENAI_API_KEY: str | None = None
    OPENAI_MODEL: str = "gpt-4o"
    OPENROUTER_API_KEY: str | None = None
    OPENROUTER_MODEL: str = "anthropic/claude-3.5-sonnet"
    OPENROUTER_BASE_URL: str = "https://openrouter.ai/api/v1"
    OPENROUTER_TIMEOUT: float = 90.0

    # Semantic Decision Models (System One: Cloudflare Workers AI Clef / Kev)
    DECISION_MODEL_PROVIDER: str = "cloudflare"
    DECISION_MODEL_URL: str = "https://api.cloudflare.com/client/v4"
    DECISION_MODEL_NAME: str = "clef-flash"
    DECISION_MODEL_API_KEY: str | None = None
    CLOUDFLARE_ACCOUNT_ID: str | None = None
    CLOUDFLARE_AUTH_TOKEN: str | None = None
    DECISION_MODEL_ENABLED: bool = True
    # Indexing enrichment stays off until a classifier clears the PH7-05 benchmark gate.
    DECISION_MODEL_INDEXING_ENABLED: bool = False
    DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED: bool = False
    DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED: bool = False
    DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED: bool = False
    DECISION_MODEL_TIMEOUT: float = 10.0
    DECISION_CONFIDENCE_THRESHOLD: float = 0.85
    PROVIDER_CIRCUIT_FAILURE_THRESHOLD: int = 3
    PROVIDER_CIRCUIT_COOLDOWN_SECONDS: float = 60.0
    PROVIDER_CIRCUIT_QUOTA_COOLDOWN_SECONDS: float = 300.0
    PROVIDER_CIRCUIT_AUTH_COOLDOWN_SECONDS: float = 300.0

    # Observability (Phase 8) - external exporters stay off by default
    OBSERVABILITY_ENABLED: bool = False
    OTEL_SERVICE_NAME: str = "codeatlas-backend"
    OTEL_EXPORTER_OTLP_ENDPOINT: str | None = None
    SENTRY_DSN: str | None = None
    SENTRY_TRACES_SAMPLE_RATE: float = 0.0
    LANGFUSE_PUBLIC_KEY: str | None = None
    LANGFUSE_SECRET_KEY: str | None = None
    LANGFUSE_HOST: str = "https://cloud.langfuse.com"

    # CORS
    BACKEND_CORS_ORIGINS: Any = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Any) -> list[str]:
        if isinstance(v, str):
            if v.startswith("[") and v.endswith("]"):
                import json

                try:
                    return json.loads(v)
                except Exception:
                    pass
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, (list, tuple)):
            return [str(i) for i in v]
        return ["http://localhost:3000", "http://127.0.0.1:3000"]

    @property
    def async_database_url(self) -> str:
        if self.DATABASE_URL:
            if self.DATABASE_URL.startswith("postgresql://"):
                return self.DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)
            return self.DATABASE_URL
        return (
            f"postgresql+asyncpg://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}@"
            f"{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )

    @property
    def sync_database_url(self) -> str:
        if self.DATABASE_URL:
            if self.DATABASE_URL.startswith("postgresql+asyncpg://"):
                return self.DATABASE_URL.replace("postgresql+asyncpg://", "postgresql://", 1)
            return self.DATABASE_URL
        return (
            f"postgresql://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}@"
            f"{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )


settings = Settings()
