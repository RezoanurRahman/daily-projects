"""Run one Codex CLI builder as a subprocess and return structured usage.

Codex CLI 0.154 has no MCP server mode. `codex exec --json` is the stable non-interactive
interface. It emits one JSON event per line. The `turn.completed` event carries token usage,
which feeds the estimated cost ledger.

Builders run on DeepSeek through Codex's OpenAI-compatible provider mechanism. The provider is
declared in a run-local CODEX_HOME so the user's own ~/.codex/config.toml is never touched.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

from .sandbox import run_container

BUILDER_MODEL = os.environ.get("BUILDER_MODEL", "deepseek-flash")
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
    usage_complete: bool = False


def ensure_codex_home(run_dir: Path) -> Path:
    """Create a run-local CODEX_HOME with the DeepSeek provider. Returns the path."""
    home = run_dir / ".codex-home"
    home.mkdir(parents=True, exist_ok=True)
    (home / "config.toml").write_text(CODEX_CONFIG.strip() + "\n")
    return home


async def run_codex(
    prompt: str,
    cwd: Path,
    *,
    codex_home: Path,
    timeout_s: int = 2700,
    model: str | None = None,
) -> CodexResult:
    # Codex runs inside an isolated container, with only the project and its own config mounted.
    cmd = [
        "codex",
        "exec",
        "--json",
        "--skip-git-repo-check",
        "-C",
        "/work",
        "-m",
        model or BUILDER_MODEL,
        "--dangerously-bypass-approvals-and-sandbox",
        "-",  # read prompt from stdin
    ]
    code, output = await run_container(
        cmd, cwd, timeout_s, network=True, codex_home=codex_home, stdin=prompt.encode(),
    )
    result = CodexResult(ok=code == 0, final_message="")
    if code is None:
        result.stderr = f"codex exec timed out after {timeout_s}s"
    for line in output.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            result.stderr = (result.stderr + "\n" + line)[-2000:]
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        t = ev.get("type")
        if t == "item.completed" and ev.get("item", {}).get("type") == "agent_message":
            result.final_message = ev["item"].get("text", "")
        elif t == "turn.completed":
            result.usage_complete = code == 0
            u = ev.get("usage", {})
            result.input_tokens += int(u.get("input_tokens", 0))
            result.cached_tokens += int(u.get("cached_input_tokens", 0))
            result.output_tokens += int(u.get("output_tokens", 0))
        elif t == "turn.failed" or t == "error":
            result.ok = False
            result.stderr += "\n" + json.dumps(ev)
    if not result.usage_complete:
        result.ok = False
    return result
