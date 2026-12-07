from fastapi import APIRouter

from app.api.v1.endpoints import (
    audit,
    engineering,
    github_app,
    health,
    history,
    investigations,
    repositories,
    usage,
)

api_router = APIRouter()
api_router.include_router(health.router, tags=["health"])
api_router.include_router(github_app.router, prefix="/github", tags=["github"])
api_router.include_router(usage.router, prefix="/usage", tags=["usage"])
api_router.include_router(audit.router, prefix="/audit", tags=["audit"])
api_router.include_router(repositories.router, prefix="/repositories", tags=["repositories"])
api_router.include_router(history.router, prefix="/repositories", tags=["history"])
api_router.include_router(engineering.router, prefix="/repositories", tags=["engineering"])
api_router.include_router(investigations.router, prefix="/investigations", tags=["investigations"])
