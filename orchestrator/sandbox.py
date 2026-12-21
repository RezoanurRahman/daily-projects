"""Run generated code in a container with access only to its project directory."""

from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path

IMAGE = os.environ.get("GENERATED_CODE_IMAGE", "daily-projects-runner:local")


def container_args(
    name: str,
    cwd: Path,
    command: list[str],
    *,
    network: bool = False,
    codex_home: Path | None = None,
) -> list[str]:
    uid = os.getuid() if hasattr(os, "getuid") else 1000
    gid = os.getgid() if hasattr(os, "getgid") else 1000
    args = [
        "docker", "run", "--rm", "--init", "--name", name,
        "--user", f"{uid}:{gid}", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges", "--pids-limit", "512",
        "--shm-size", "1g", "--network", "bridge" if network else "none",
        "--mount", f"type=bind,source={cwd.resolve()},target=/work",
        "--workdir", "/work", "--env", "HOME=/tmp",
        "--env", "CI=true",
        "--env", "PLAYWRIGHT_BROWSERS_PATH=/work/.cache/ms-playwright",
    ]
    if codex_home is not None:
        # Only the builder's provider credential is passed into this container.
        args.extend([
            "--mount", f"type=bind,source={codex_home.resolve()},target=/codex-home",
            "--env", "CODEX_HOME=/codex-home", "--env", "DEEPSEEK_API_KEY",
        ])
    return [*args, "-i", IMAGE, *command]


async def _remove_container(name: str) -> None:
    proc = await asyncio.create_subprocess_exec(
        "docker", "rm", "-f", name,
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        await asyncio.wait_for(proc.wait(), timeout=15)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()


async def run_container(
    command: list[str],
    cwd: Path,
    timeout_s: int,
    *,
    network: bool = False,
    codex_home: Path | None = None,
    stdin: bytes | None = None,
) -> tuple[int | None, str]:
    """Return exit status/output. A timeout or cancellation removes the entire container."""
    name = f"daily-projects-{uuid.uuid4().hex}"
    proc = await asyncio.create_subprocess_exec(
        *container_args(name, cwd, command, network=network, codex_home=codex_home),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    communicate = asyncio.create_task(proc.communicate(stdin))
    try:
        out, _ = await asyncio.wait_for(asyncio.shield(communicate), timeout=timeout_s)
        return proc.returncode, out.decode(errors="replace")
    except (asyncio.TimeoutError, asyncio.CancelledError) as exc:
        # Killing the Docker CLI alone does not stop child processes in a container.
        try:
            await _remove_container(name)
        finally:
            if proc.returncode is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
            try:
                out, _ = await asyncio.wait_for(communicate, timeout=10)
            except asyncio.TimeoutError:
                out = b""
        if isinstance(exc, asyncio.CancelledError):
            raise
        return None, out.decode(errors="replace") + f"\nTimed out after {timeout_s}s"
