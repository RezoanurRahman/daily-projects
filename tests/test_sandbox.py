"""Container isolation tests; CI builds the runner image before running these."""

import asyncio
import json
import os

import pytest

from orchestrator.checks import _smoke
from orchestrator.sandbox import container_args, run_container


def test_only_builder_key_is_forwarded(tmp_path, monkeypatch):
    monkeypatch.setenv("DAILY_BOT_PAT", "dummy-pat")
    monkeypatch.setenv("OPENAI_API_KEY", "dummy-openai")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "dummy-deepseek")
    args = container_args("builder", tmp_path, ["echo", "hello"], network=True, codex_home=tmp_path)
    assert "DEEPSEEK_API_KEY" in args
    for secret in ("DAILY_BOT_PAT", "OPENAI_API_KEY", "GH_TOKEN", "dummy-deepseek"):
        assert secret not in args
    args = container_args("test", tmp_path, ["echo", "hello"])
    assert "DEEPSEEK_API_KEY" not in args
    assert "none" in args
    assert "--privileged" not in args


@pytest.mark.skipif(os.environ.get("RUN_CONTAINER_TESTS") != "1", reason="requires the built Docker image")
def test_real_container_cannot_read_host_credentials(tmp_path, monkeypatch):
    monkeypatch.setenv("DAILY_BOT_PAT", "dummy-pat")
    monkeypatch.setenv("OPENAI_API_KEY", "dummy-openai")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "dummy-deepseek")
    code, output = asyncio.run(run_container(
        ["node", "-e", "console.log(JSON.stringify([process.env.DAILY_BOT_PAT, process.env.OPENAI_API_KEY, process.env.DEEPSEEK_API_KEY])); require('fs').writeFileSync('marker.txt','ok')"],
        tmp_path, 30,
    ))
    assert code == 0, output
    assert "[null,null,null]" in output
    assert (tmp_path / "marker.txt").read_text() == "ok"


@pytest.mark.skipif(os.environ.get("RUN_CONTAINER_TESTS") != "1", reason="requires the built Docker image")
def test_real_production_smoke(tmp_path):
    (tmp_path / "package.json").write_text(json.dumps({"scripts": {"start": "node server.js"}}))
    (tmp_path / "server.js").write_text("require('http').createServer((req,res)=>{res.end('ok')}).listen(8765,'127.0.0.1')")
    result = asyncio.run(_smoke("npm start", "http://127.0.0.1:8765/health", tmp_path, 15))
    assert result.passed, result.output_tail


@pytest.mark.skipif(os.environ.get("RUN_CONTAINER_TESTS") != "1", reason="requires the built Docker image")
def test_real_container_times_out_with_child_process(tmp_path):
    code, output = asyncio.run(run_container(["bash", "-c", "sleep 100 & wait"], tmp_path, 3))
    assert code is None
    assert "Timed out" in output
