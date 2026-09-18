"""Run one Codex CLI builder as a subprocess and return structured usage.

Codex CLI 0.154 has no MCP server mode. `codex exec --json` is the stable non-interactive
interface. It emits one JSON event per line. The `turn.completed` event carries token usage,
which feeds the cost cap.

Builders run on DeepSeek through Codex's OpenAI-compatible provider mechanism. The provider is
declared in a run-local CODEX_HOME so the user's own ~/.codex/config.toml is never touched.
"""

from __future__ import annotations

import asyncio
import json
import os
from dataclasses import dataclass, field
from pathlib import Path

BUILDER_MODEL = os.environ.get("BUILDER_MODEL", "deepseek-v4.1-flash")
BUILDER_PROVIDER = os.environ.get("BUILDER_PROVIDER", "deepseek")
BUILDER_EFFORT = os.environ.get("BUILDER_EFFORT", "max")
DEEPSEEK_BASE_URL = os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1")  # must serve the Responses API

CODEX_CONFIG = f"""
model = "{BUILDER_MODEL}"
model_provider = "{BUILDER_PROVIDER}"
model_reasoning_effort = "{BUILDER_EFFORT}"

[model_providers.deepseek]
name = "DeepSeek"
base_url = "{DEEPSEEK_BASE_URL}"
env_key = "DEEPSEEK_API_KEY"
wire_api = "responses"
"""


@dataclass
class CodexResult:
    ok: bool
    final_message: str
    input_tokens: int = 0
    cached_tokens: int = 0
    output_tokens: int = 0
    stderr: str = ""
    events: list[dict] = field(default_factory=list)


def ensure_codex_home(run_dir: Path) -> Path:
    """Create a run-local CODEX_HOME with the DeepSeek provider. Returns the path."""
    home = run_dir / ".codex-home"
    home.mkdir(parents=True, exist_ok=True)
    (home / "config.toml").write_text(CODEX_CONFIG.strip() + "\n")
    return home


def _sandbox_args() -> list[str]:
    # The GitHub runner is disposable, so bypassing the Codex sandbox there is acceptable.
    # On a developer machine use the workspace-write sandbox. Never set CODEX_UNSAFE_OK locally.
    if os.environ.get("CODEX_UNSAFE_OK") == "1":
        return ["--dangerously-bypass-approvals-and-sandbox"]
    return ["--sandbox", "workspace-write"]


async def run_codex(
    prompt: str,
    cwd: Path,
    *,
    codex_home: Path,
    timeout_s: int = 2700,
    model: str | None = None,
) -> CodexResult:
    cmd = [
        "codex",
        "exec",
        "--json",
        "--skip-git-repo-check",
        "-C",
        str(cwd),
        "-m",
        model or BUILDER_MODEL,
        *_sandbox_args(),
        "-",  # read prompt from stdin
    ]
    env = dict(os.environ)
    env["CODEX_HOME"] = str(codex_home)
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(prompt.encode()), timeout=timeout_s)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        return CodexResult(ok=False, final_message="", stderr=f"codex exec timed out after {timeout_s}s")

    result = CodexResult(ok=proc.returncode == 0, final_message="", stderr=err.decode(errors="replace"))
    for line in out.decode(errors="replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        result.events.append(ev)
        t = ev.get("type")
        if t == "item.completed" and ev.get("item", {}).get("type") == "agent_message":
            result.final_message = ev["item"].get("text", "")
        elif t == "turn.completed":
            u = ev.get("usage", {})
            result.input_tokens += int(u.get("input_tokens", 0))
            result.cached_tokens += int(u.get("cached_input_tokens", 0))
            result.output_tokens += int(u.get("output_tokens", 0))
        elif t == "turn.failed" or t == "error":
            result.ok = False
            result.stderr += "\n" + json.dumps(ev)
    return result
