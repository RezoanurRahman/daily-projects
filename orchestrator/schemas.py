"""Structured data that flows between the overseer, its tools, and the pipeline.

The orchestrator never parses prose. Every boundary is one of these models.
"""

from __future__ import annotations

from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, StringConstraints, field_validator

Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=40)]
TaskId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$", max_length=40)]


class ProjectMeta(BaseModel):
    """Written by the overseer through init_project. Persisted at the repository root."""

    name: str = Field(description="Human readable project name.")
    slug: Slug = Field(description="Lowercase, hyphens only, max 40 chars. Becomes the name of the public GitHub repository, so it must read like a real product name, e.g. 'gearloop' or 'ledger-lane'. No dates, no generic words like 'app' or 'project'.")
    summary: str = Field(description="One or two sentences for the portfolio table.")
    frontend: str = Field(description="Frontend framework, e.g. 'React 19 + Vite'.")
    backend: str = Field(description="Backend framework, e.g. 'Fastify 5'.")
    storage: Literal["sqlite", "in-memory"] = Field(description="'sqlite' or 'in-memory'. No external services.")
    language: str = Field(default="typescript")


class BuilderTask(BaseModel):
    id: TaskId = Field(description="Short stable id, unique within the run, e.g. 'b01'.")
    title: str
    prompt: str = Field(
        description="Complete, self-contained instructions for one builder. Names every file to create or "
        "change, the public interface, the tests, and the command that must pass."
    )
    files: list[str] = Field(
        default_factory=list,
        description="Files this task owns, relative to the project folder. Two concurrent tasks must not own the same file.",
    )


class BuilderReport(BaseModel):
    id: str
    ok: bool
    merged: bool
    final_message: str
    files_changed: str = Field(description="Output of git diff --stat for this builder's commit.")
    stderr_tail: str = ""
    usd: float


class Gates(BaseModel):
    """Mandatory checks run from the project folder; none may be omitted or blank."""

    install: Literal["npm ci && npx playwright install chromium"]
    lint: Literal["npm run lint && npm run format:check"]
    typecheck: Literal["npm run typecheck"]
    test: Literal["npm test"]
    integration: Literal["npm run test:integration"]
    build: Literal["npm run build"]
    e2e: Literal["npm run test:e2e"]
    start: Literal["npm start"]
    smoke_url: str = Field(description="HTTP URL on 127.0.0.1 with an explicit port, e.g. http://127.0.0.1:3000/api/health")

    @field_validator("smoke_url")
    @classmethod
    def validate_smoke_url(cls, value: str) -> str:
        url = urlsplit(value)
        if (url.scheme != "http" or url.hostname != "127.0.0.1"
                or not url.port or url.username or url.password or url.fragment):
            raise ValueError("Smoke URL must be an HTTP loopback address with an explicit port")
        return value


class GateResult(BaseModel):
    name: str
    command: str
    passed: bool
    exit_code: int | None
    output_tail: str


class GateReport(BaseModel):
    all_passed: bool
    results: list[GateResult]


class FinalReport(BaseModel):
    verdict: Literal["accept", "reject"] = Field(description="'accept' or 'reject'. 'accept' only if every gate passed and the app matches the spec.")
    summary: str = Field(description="What was built, in two or three sentences for the portfolio.")
    highlights: list[str] = Field(default_factory=list, description="Up to five notable engineering points.")
    known_issues: list[str] = Field(default_factory=list)
