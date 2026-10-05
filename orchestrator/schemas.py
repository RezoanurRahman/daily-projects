"""Structured data that flows between the overseer, its tools, and the pipeline.

The orchestrator never parses prose. Every boundary is one of these models.
"""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

RequiredCommand = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class ProjectMeta(BaseModel):
    """Written by the overseer through init_project. Persisted at the repository root."""

    name: str = Field(description="Human readable project name.")
    slug: str = Field(description="Lowercase, hyphens only, max 40 chars. Becomes the name of the public GitHub repository, so it must read like a real product name, e.g. 'gearloop' or 'ledger-lane'. No dates, no generic words like 'app' or 'project'.")
    summary: str = Field(description="One or two sentences for the portfolio table.")
    frontend: str = Field(description="Frontend framework, e.g. 'React 19 + Vite'.")
    backend: str = Field(description="Backend framework, e.g. 'Fastify 5'.")
    storage: str = Field(description="'sqlite' or 'in-memory'. No external services.")
    language: str = Field(default="typescript")


class BuilderTask(BaseModel):
    id: str = Field(description="Short stable id, unique within the run, e.g. 'b01'.")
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

    install: RequiredCommand = Field(description="Reproducible install, e.g. 'npm ci'; include browser test setup.")
    lint: RequiredCommand = Field(description="Lint AND formatting check, e.g. 'npm run lint && npm run format:check'.")
    typecheck: RequiredCommand = Field(description="e.g. 'npm run typecheck'")
    test: RequiredCommand = Field(description="Unit tests for domain rules, e.g. 'npm test'.")
    integration: RequiredCommand = Field(description="API and storage integration tests, e.g. 'npm run test:integration'.")
    build: RequiredCommand = Field(description="e.g. 'npm run build'")
    e2e: RequiredCommand = Field(description="Browser workflow tests, e.g. 'npm run test:e2e'; command manages its own server.")
    start: RequiredCommand = Field(description="Long-running command that starts the production server, e.g. 'npm start'.")
    smoke_url: RequiredCommand = Field(description="URL that must answer 2xx while start runs, e.g. 'http://127.0.0.1:3000/api/health'.")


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
    verdict: str = Field(description="'accept' or 'reject'. 'accept' only if every gate passed and the app matches the spec.")
    summary: str = Field(description="What was built, in two or three sentences for the portfolio.")
    highlights: list[str] = Field(default_factory=list, description="Up to five notable engineering points.")
    known_issues: list[str] = Field(default_factory=list)
