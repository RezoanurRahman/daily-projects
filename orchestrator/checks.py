"""Quality gates executed by the orchestrator, not judged by a model.

install -> lint -> typecheck -> test -> build -> smoke. The first failure stops the chain.
The smoke gate starts the server, polls smoke_url until it answers 2xx, then kills the server.
"""

from __future__ import annotations

import asyncio
import os
import signal
import urllib.error
import urllib.request
from pathlib import Path

from .schemas import GateReport, GateResult, Gates

TAIL = 4000


def _tail(s: str) -> str:
    return s[-TAIL:]


async def _run(cmd: str, cwd: Path, timeout_s: int) -> tuple[int | None, str]:
    proc = await asyncio.create_subprocess_shell(
        cmd, cwd=cwd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
        return proc.returncode, out.decode(errors="replace")
    except asyncio.TimeoutError:
        _kill_group(proc)
        return None, f"timed out after {timeout_s}s"


def _kill_group(proc: asyncio.subprocess.Process) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def _http_ok(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=5) as r:  # noqa: S310
            return 200 <= r.status < 300
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ConnectionError):
        return False


async def _smoke(start: str, url: str, cwd: Path, wait_s: int) -> GateResult:
    proc = await asyncio.create_subprocess_shell(
        start, cwd=cwd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True
    )
    ok = False
    deadline = asyncio.get_event_loop().time() + wait_s
    while asyncio.get_event_loop().time() < deadline:
        if proc.returncode is not None:
            break
        if await asyncio.to_thread(_http_ok, url):
            ok = True
            break
        await asyncio.sleep(2)
    _kill_group(proc)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=10)
        log = out.decode(errors="replace")
    except asyncio.TimeoutError:
        log = ""
    msg = f"GET {url} -> {'2xx' if ok else 'no 2xx within ' + str(wait_s) + 's'}\n{log}"
    return GateResult(name="smoke", command=f"{start} && GET {url}", passed=ok, exit_code=proc.returncode, output_tail=_tail(msg))


async def run_gates(gates: Gates, cwd: Path, *, step_timeout_s: int = 900, smoke_wait_s: int = 90) -> GateReport:
    results: list[GateResult] = []
    for name in ("install", "lint", "typecheck", "test", "build"):
        cmd = getattr(gates, name)
        if not cmd:
            continue
        code, out = await _run(cmd, cwd, step_timeout_s)
        r = GateResult(name=name, command=cmd, passed=code == 0, exit_code=code, output_tail=_tail(out))
        results.append(r)
        if not r.passed:
            return GateReport(all_passed=False, results=results)
    if gates.start and gates.smoke_url:
        r = await _smoke(gates.start, gates.smoke_url, cwd, smoke_wait_s)
        results.append(r)
        if not r.passed:
            return GateReport(all_passed=False, results=results)
    return GateReport(all_passed=True, results=results)
