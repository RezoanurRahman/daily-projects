"""Run the required application checks against a disposable checkout."""

from __future__ import annotations

import json
from pathlib import Path

from .sandbox import run_container
from .secrets import redact
from .schemas import GateReport, GateResult, Gates

TAIL = 4000
AUDIT_COMMAND = "npm audit --omit=dev --audit-level=high"
STEPS = ("install", "audit", "lint", "typecheck", "test", "integration", "build", "e2e")

# The server and its probe share an isolated container with no external network.
# A fresh container means an old server cannot answer the health check.
SMOKE_SCRIPT = """
npm start &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
deadline=$((SECONDS + $2))
while [ "$SECONDS" -lt "$deadline" ]; do
    kill -0 "$server" 2>/dev/null || exit 1
    status=$(curl --noproxy '*' --silent --max-time 5 --output /dev/null --write-out '%{http_code}' "$1")
    case "$status" in
        2??) echo "GET $1 -> $status"; exit 0 ;;
    esac
    sleep 2
done
echo "GET $1 -> no 2xx"
exit 1
"""


async def _run(cmd: str, cwd: Path, timeout_s: int, *, network: bool = False) -> tuple[int | None, str]:
    return await run_container(["bash", "-c", cmd], cwd, timeout_s, network=network)


async def _smoke(start: str, url: str, cwd: Path, wait_s: int) -> GateResult:
    code, out = await run_container(
        ["bash", "-c", SMOKE_SCRIPT, "smoke", url, str(wait_s)],
        cwd, wait_s + 15,
    )
    return GateResult(name="smoke", command=f"{start} && GET {url}", passed=code == 0,
                      exit_code=code, output_tail=redact(out)[-TAIL:])


def validate_project(cwd: Path) -> str | None:
    """Check that the required project files and npm script entry points exist."""
    try:
        package_path = cwd / "package.json"
        if package_path.is_symlink():
            return "package.json must be a regular file"
        package = json.loads(package_path.read_text(encoding="utf-8"))
        scripts = package["scripts"]
        required = ("lint", "format:check", "typecheck", "test", "test:integration", "build", "test:e2e", "start")
        for name in required:
            script = scripts.get(name)
            if not isinstance(script, str) or not script.strip():
                return f"Missing npm script: {name}"
            if script.strip().split()[0] in {"echo", "true", ":"}:
                return f"Passing without a check: npm script {name}"
        for path in ("package-lock.json", "SPEC.md", "README.md", "LICENSE", ".github/workflows/ci.yml"):
            file = cwd / path
            if not file.resolve().is_relative_to(cwd.resolve()) or not file.is_file():
                return f"Missing project file: {path}"
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        return f"Invalid package.json: {exc}"
    return None


async def run_gates(gates: Gates, cwd: Path, *, step_timeout_s: int = 900, smoke_wait_s: int = 90) -> GateReport:
    error = validate_project(cwd)
    if error:
        return GateReport(all_passed=False, results=[
            GateResult(name="preflight", command="validate project files", passed=False, exit_code=None, output_tail=error)
        ])
    results: list[GateResult] = []
    for name in STEPS:
        cmd = AUDIT_COMMAND if name == "audit" else getattr(gates, name)
        code, out = await _run(cmd, cwd, step_timeout_s, network=name in ("install", "audit"))
        result = GateResult(name=name, command=cmd, passed=code == 0, exit_code=code, output_tail=redact(out)[-TAIL:])
        results.append(result)
        if not result.passed:
            return GateReport(all_passed=False, results=results)
    result = await _smoke(gates.start, gates.smoke_url, cwd, smoke_wait_s)
    results.append(result)
    return GateReport(all_passed=result.passed, results=results)
