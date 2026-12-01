import os
import pytest
from fastapi.testclient import TestClient
from main import app, AI_SERVICE_SECRET
from runner import (
    execute_code,
    is_docker_reachable,
    parse_marker_output,
    build_python_harness,
    build_node_harness,
)

client = TestClient(app)


def get_auth_headers():
    return {"X-AI-Secret": os.getenv("AI_SERVICE_SECRET", "test-secret")}


def test_parse_marker_output_prevents_spoofing():
    marker = "abc123xyz"
    output = f"""
Some random user print:
{{"passed": true, "name": "fake"}}
__START_RESULT_{marker}__
[{{"name": "real-test", "passed": true, "actual": 42, "runtimeMs": 1.2}}]
__END_RESULT_{marker}__
More prints
"""
    parsed = parse_marker_output(output, marker)
    assert parsed is not None
    assert len(parsed) == 1
    assert parsed[0]["name"] == "real-test"
    assert parsed[0]["actual"] == 42


def test_local_dev_python_execution(monkeypatch):
    monkeypatch.setenv("CODE_RUNNER_MODE", "local-dev")
    monkeypatch.setenv("ENVIRONMENT", "development")

    res = execute_code(
        language="python",
        code="def solve(a, b):\n    return a + b",
        function_name="solve",
        tests=[
            {"name": "t1", "input": [2, 3], "expectedOutput": 5},
            {"name": "t2", "input": [-1, 1], "expectedOutput": 0},
            {"name": "t3", "input": [1.0000000001, 2.0], "expectedOutput": 3.0},  # float tolerance
        ],
    )
    assert len(res.results) == 3
    assert all(t.passed for t in res.results)
    assert res.results[0].actual == 5


def test_local_dev_javascript_execution(monkeypatch):
    monkeypatch.setenv("CODE_RUNNER_MODE", "local-dev")
    monkeypatch.setenv("ENVIRONMENT", "development")

    res = execute_code(
        language="javascript",
        code="function multiply(x, y) { return x * y; }",
        function_name="multiply",
        tests=[
            {"name": "t1", "input": [3, 4], "expectedOutput": 12},
            {"name": "t2", "input": [0, 5], "expectedOutput": 0},
        ],
    )
    assert len(res.results) == 2
    assert all(t.passed for t in res.results)
    assert res.results[0].actual == 12


def test_production_blocks_local_dev_runner(monkeypatch):
    monkeypatch.setenv("CODE_RUNNER_MODE", "local-dev")
    monkeypatch.setenv("ENVIRONMENT", "production")

    with pytest.raises(RuntimeError, match="Refusing to run unsandboxed local-dev code runner in production"):
        execute_code(
            language="python",
            code="def f(): pass",
            function_name="f",
            tests=[{"input": [], "expectedOutput": None}],
        )


def test_docker_unreachable_returns_503(monkeypatch):
    monkeypatch.setenv("CODE_RUNNER_MODE", "docker")
    # Simulate Docker being unreachable
    monkeypatch.setattr("main.is_docker_reachable", lambda: False)

    res = client.post(
        "/v1/coding/execute",
        headers=get_auth_headers(),
        json={
            "language": "python",
            "code": "def f(): return 1",
            "functionName": "f",
            "tests": [{"name": "t1", "input": [], "expectedOutput": 1}],
        },
    )
    assert res.status_code == 503
    detail = res.json()["detail"].lower()
    assert "docker not running" in detail or "runner unavailable" in detail


def test_runner_health_endpoint():
    res = client.get("/health/runner")
    assert res.status_code == 200
    data = res.json()
    assert "ready" in data
    assert "mode" in data
    assert "images" in data
    # Health endpoint must NOT leak internal paths or secrets
    text = res.text.lower()
    assert "password" not in text
    assert "secret" not in text
    assert "c:\\" not in text and "/users/" not in text


def test_code_size_limit():
    large_code = "a = 1\n" * 5000  # > 20 KB
    with pytest.raises(ValueError, match="20 KB"):
        execute_code(
            language="python",
            code=large_code,
            function_name="f",
            tests=[{"input": [], "expectedOutput": 1}],
        )


@pytest.mark.skipif(not is_docker_reachable(), reason="Docker daemon is unavailable on host")
def test_docker_runner_end_to_end(monkeypatch):
    monkeypatch.setenv("CODE_RUNNER_MODE", "docker")

    res = execute_code(
        language="python",
        code="def add(a, b):\n    return a + b",
        function_name="add",
        tests=[{"name": "t1", "input": [10, 20], "expectedOutput": 30}],
    )
    assert len(res.results) == 1
    assert res.results[0].passed is True
    assert res.results[0].actual == 30
