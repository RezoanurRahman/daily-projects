"""Keep credentials out of persisted diagnostics and staged files."""

import os
import subprocess
from pathlib import Path

NAMES = ("OPENAI_API_KEY", "DEEPSEEK_API_KEY", "DAILY_BOT_PAT", "GH_TOKEN")


def values() -> list[str]:
    return [os.environ[name] for name in NAMES if os.environ.get(name)]


def redact(text: str) -> str:
    for secret in values():
        text = text.replace(secret, "[redacted]")
    return text


def check_staged(repo: Path) -> None:
    secrets = values()
    if not secrets:
        return
    result = subprocess.run(
        ["git", "grep", "--cached", "-q", "-F", "-f", "-"],
        input="\n".join(secrets) + "\n", cwd=repo, text=True, capture_output=True,
    )
    if result.returncode == 0:
        subprocess.run(["git", "reset", "--quiet", "HEAD"], cwd=repo, check=True, capture_output=True)
        raise ValueError("A staged file contains a runner credential")
    if result.returncode != 1:
        raise RuntimeError("Could not check staged content for runner credentials")
