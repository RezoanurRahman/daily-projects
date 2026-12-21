"""Acceptance requires every check, including real integration and browser test commands."""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import ValidationError

from orchestrator.checks import AUDIT_COMMAND, run_gates
from orchestrator.schemas import GateResult, Gates

COMMANDS = {
    "install": "npm ci && npx playwright install chromium",
    "lint": "npm run lint && npm run format:check",
    "typecheck": "npm run typecheck",
    "test": "npm test",
    "integration": "npm run test:integration",
    "build": "npm run build",
    "e2e": "npm run test:e2e",
    "start": "npm start",
    "smoke_url": "http://127.0.0.1:3000/api/health",
}
STEPS = ["install", "audit", "lint", "typecheck", "test", "integration", "build", "e2e"]


@pytest.mark.parametrize("name", COMMANDS)
@pytest.mark.parametrize("value", [None, "", " \t\n"])
def test_missing_or_blank_gate_cannot_be_accepted(name, value):
    commands = dict(COMMANDS)
    if value is None:
        del commands[name]
    else:
        commands[name] = value
    with pytest.raises(ValidationError):
        Gates(**commands)


@pytest.fixture(autouse=True)
def project_files(tmp_path):
    import json
    scripts = {name: "node check.js" for name in ("lint", "format:check", "typecheck", "test", "test:integration", "build", "test:e2e", "start")}
    (tmp_path / "package.json").write_text(json.dumps({"scripts": scripts}), encoding="utf-8")
    for path in ("package-lock.json", "SPEC.md", "README.md", "LICENSE", ".github/workflows/ci.yml"):
        file = tmp_path / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("fixture", encoding="utf-8")


def smoke_result(passed=True):
    return GateResult(name="smoke", command="npm start && GET health", passed=passed,
                      exit_code=0 if passed else 1, output_tail="health response")


def test_success_requires_all_steps_and_production_smoke(tmp_path):
    run = AsyncMock(return_value=(0, "passed"))
    smoke = AsyncMock(return_value=smoke_result())
    with patch("orchestrator.checks._run", run), patch("orchestrator.checks._smoke", smoke):
        report = asyncio.run(run_gates(Gates(**COMMANDS), tmp_path))
    assert report.all_passed
    assert [result.name for result in report.results] == STEPS + ["smoke"]
    assert [call.args[0] for call in run.call_args_list] == [AUDIT_COMMAND if name == "audit" else COMMANDS[name] for name in STEPS]
    smoke.assert_awaited_once_with(COMMANDS["start"], COMMANDS["smoke_url"], tmp_path, 90)


@pytest.mark.parametrize("failed_step", STEPS)
def test_failure_blocks_acceptance_and_stops_later_steps(tmp_path, failed_step):
    index = STEPS.index(failed_step)
    run = AsyncMock(side_effect=[(0, "passed")] * index + [(1, "failed")])
    smoke = AsyncMock()
    with patch("orchestrator.checks._run", run), patch("orchestrator.checks._smoke", smoke):
        report = asyncio.run(run_gates(Gates(**COMMANDS), tmp_path))
    assert not report.all_passed
    assert [result.name for result in report.results] == STEPS[:index + 1]
    assert not report.results[-1].passed
    smoke.assert_not_awaited()


def test_production_smoke_failure_blocks_acceptance(tmp_path):
    with patch("orchestrator.checks._run", AsyncMock(return_value=(0, "passed"))), \
         patch("orchestrator.checks._smoke", AsyncMock(return_value=smoke_result(False))):
        report = asyncio.run(run_gates(Gates(**COMMANDS), tmp_path))
    assert not report.all_passed
    assert report.results[-1].name == "smoke"


@pytest.mark.parametrize("name", [name for name in COMMANDS if name != "smoke_url"])
def test_noop_gate_command_rejected(name):
    with pytest.raises(ValidationError):
        Gates(**{**COMMANDS, name: "echo passed"})


@pytest.mark.parametrize("url", ["https://example.com", "http://127.0.0.1@example.com:80/",
                                 "http://localhost:3000/", "http://127.0.0.1/"])
def test_non_loopback_or_ambiguous_smoke_url_rejected(url):
    with pytest.raises(ValidationError):
        Gates(**{**COMMANDS, "smoke_url": url})


def test_project_with_missing_contract_is_rejected(tmp_path):
    (tmp_path / "SPEC.md").unlink()
    with patch("orchestrator.checks._run", AsyncMock()) as run:
        result = asyncio.run(run_gates(Gates(**COMMANDS), tmp_path))
    assert not result.all_passed
    assert "SPEC.md" in result.results[0].output_tail
    run.assert_not_called()


def test_noop_package_script_is_rejected(tmp_path):
    import json
    manifest = tmp_path / "package.json"
    package = json.loads(manifest.read_text())
    package["scripts"]["test:integration"] = "echo passed"
    manifest.write_text(json.dumps(package))
    result = asyncio.run(run_gates(Gates(**COMMANDS), tmp_path))
    assert not result.all_passed
    assert "test:integration" in result.results[0].output_tail
