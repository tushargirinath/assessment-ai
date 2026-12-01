import base64
import json
import logging
import math
import os
import shutil
import subprocess
import time
import uuid
from typing import Any, Dict, List, Optional
import httpx
from pydantic import BaseModel

logger = logging.getLogger("ai_service.runner")

def get_runner_mode() -> str:
    return os.getenv("CODE_RUNNER_MODE", "docker").strip().lower()


def get_environment() -> str:
    return os.getenv("ENVIRONMENT", "development").strip().lower()


PYTHON_IMAGE = os.getenv("RUNNER_PYTHON_IMAGE", "python:3.12-slim")
NODE_IMAGE = os.getenv("RUNNER_NODE_IMAGE", "node:22-slim")

TEST_TIMEOUT_SECONDS = 5.0
SUBMISSION_OVERALL_TIMEOUT_SECONDS = 20.0
MAX_OUTPUT_BYTES = 64 * 1024  # 64 KB cap on stdout/stderr
MAX_CODE_BYTES = 20 * 1024  # 20 KB code limit

_last_docker_check_time = 0.0
_last_docker_reachable = False
_checked_images = set()


class TestCaseInput(BaseModel):
    name: Optional[str] = None
    input: Any  # JSON-parsed argument array
    expectedOutput: Any  # JSON-parsed expected output


class TestResultOutput(BaseModel):
    name: Optional[str] = None
    passed: bool
    actual: Optional[Any] = None
    expected: Optional[Any] = None
    error: Optional[str] = None
    runtimeMs: float


class ExecutionResult(BaseModel):
    results: List[TestResultOutput]
    overallRuntimeMs: float
    timedOut: bool = False
    runnerError: Optional[str] = None


def is_docker_reachable(max_age_seconds: float = 10.0) -> bool:
    """Checks whether Docker daemon is active, caching success for 10s (never caching failure)."""
    global _last_docker_check_time, _last_docker_reachable
    now = time.time()
    if _last_docker_reachable and (now - _last_docker_check_time < max_age_seconds):
        return True

    if not shutil.which("docker"):
        _last_docker_reachable = False
        return False

    try:
        proc = subprocess.run(
            ["docker", "info"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3.0,
        )
        if proc.returncode == 0:
            _last_docker_reachable = True
            _last_docker_check_time = now
            return True
        else:
            _last_docker_reachable = False
            return False
    except Exception:
        _last_docker_reachable = False
        return False


def is_image_present(image_name: str) -> bool:
    """Checks if a Docker image is present locally."""
    try:
        proc = subprocess.run(
            ["docker", "image", "inspect", image_name],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3.0,
        )
        return proc.returncode == 0
    except Exception:
        return False


def ensure_runner_image(image_name: str) -> bool:
    """Checks if runner image is present; pulls once outside execution if missing."""
    global _checked_images
    if image_name in _checked_images:
        return True

    if is_image_present(image_name):
        _checked_images.add(image_name)
        return True

    logger.info(f"Preparing runner: pulling image {image_name}...")
    try:
        proc = subprocess.run(
            ["docker", "pull", image_name],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=120.0,
        )
        if proc.returncode == 0:
            _checked_images.add(image_name)
            logger.info(f"Successfully prepared runner image: {image_name}")
            return True
        else:
            logger.error(f"Failed to pull runner image {image_name}: {proc.stderr}")
            return False
    except Exception as e:
        logger.error(f"Error pulling runner image {image_name}: {e}")
        return False


def get_runner_health() -> Dict[str, Any]:
    """Safe runner health check that does not expose internal paths or env values."""
    mode = get_runner_mode()
    if mode == "disabled":
        return {
            "ready": False,
            "mode": "disabled",
            "reason": "runner unavailable",
            "images": {"python": False, "javascript": False},
        }
    if mode == "judge0":
        has_key = bool(os.getenv("JUDGE0_API_KEY", "").strip())
        if not has_key:
            return {
                "ready": False,
                "mode": "judge0",
                "reason": "JUDGE0_API_KEY is not configured",
                "images": {"python": False, "javascript": False},
            }
        return {
            "ready": True,
            "mode": "judge0",
            "reason": None,
            "images": {"python": True, "javascript": True},
        }
    if mode == "local-dev":
        if get_environment() == "production":
            return {
                "ready": False,
                "mode": "disabled",
                "reason": "runner unavailable",
                "images": {"python": False, "javascript": False},
            }
        return {
            "ready": True,
            "mode": "local-dev",
            "reason": None,
            "images": {"python": True, "javascript": True},
        }

    reachable = is_docker_reachable()
    if not reachable:
        return {
            "ready": False,
            "mode": "docker",
            "reason": "Docker not running",
            "images": {"python": False, "javascript": False},
        }

    py_ok = is_image_present(PYTHON_IMAGE)
    node_ok = is_image_present(NODE_IMAGE)
    if not py_ok or not node_ok:
        missing = []
        if not py_ok:
            missing.append(PYTHON_IMAGE)
        if not node_ok:
            missing.append(NODE_IMAGE)
        return {
            "ready": False,
            "mode": "docker",
            "reason": f"Runner image missing: {', '.join(missing)}",
            "images": {"python": py_ok, "javascript": node_ok},
        }

    return {
        "ready": True,
        "mode": "docker",
        "reason": None,
        "images": {"python": True, "javascript": True},
    }


def build_python_harness(code: str, function_name: str, tests_json: str, marker: str) -> str:
    """
    Constructs a standalone Python script containing user code, test cases,
    deep comparison with float tolerance, and protected output markers.
    """
    return f"""import json
import math
import sys
import time

def _deep_compare(a, b, tol=1e-9):
    if a == b:
        return True
    if isinstance(a, float) and isinstance(b, (float, int)):
        return math.isclose(a, b, rel_tol=tol, abs_tol=tol)
    if isinstance(b, float) and isinstance(a, (float, int)):
        return math.isclose(a, b, rel_tol=tol, abs_tol=tol)
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return False
        return all(_deep_compare(x, y, tol) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        if len(a) != len(b):
            return False
        return all(k in b and _deep_compare(a[k], b[k], tol) for k in a)
    return False

# --- User Code ---
{code}
# -----------------

def _run():
    tests = json.loads({json.dumps(tests_json)})
    results = []

    target_func = globals().get({json.dumps(function_name)})
    if not callable(target_func):
        err = f"Function '{function_name}' is not defined or callable"
        for t in tests:
            results.append({{"name": t.get("name"), "passed": False, "actual": None, "error": err, "runtimeMs": 0.0}})
        return results

    for t in tests:
        args = t.get("input", [])
        if not isinstance(args, list):
            args = [args]
        expected = t.get("expectedOutput")

        t0 = time.perf_counter()
        passed = False
        actual = None
        err_msg = None

        try:
            actual = target_func(*args)
            passed = _deep_compare(actual, expected)
        except Exception as e:
            err_msg = f"{{type(e).__name__}}: {{str(e)}}"
            passed = False
        t1 = time.perf_counter()
        runtime_ms = round((t1 - t0) * 1000.0, 2)

        results.append({{
            "name": t.get("name"),
            "passed": passed,
            "actual": actual,
            "expected": expected,
            "error": err_msg,
            "runtimeMs": runtime_ms,
        }})

    return results

out = _run()
sys.stdout.write(f"\\n__START_RESULT_{marker}__\\n")
sys.stdout.write(json.dumps(out))
sys.stdout.write(f"\\n__END_RESULT_{marker}__\\n")
sys.stdout.flush()
"""


def build_node_harness(code: str, function_name: str, tests_json: str, marker: str) -> str:
    """
    Constructs a standalone Node.js script containing user code, test cases,
    deep comparison with float tolerance, and protected output markers.
    """
    return f"""const fs = require('fs');

function deepCompare(a, b, tol = 1e-9) {{
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') {{
        return Math.abs(a - b) <= tol;
    }}
    if (Array.isArray(a) && Array.isArray(b)) {{
        if (a.length !== b.length) return false;
        return a.every((val, i) => deepCompare(val, b[i], tol));
    }}
    if (a && b && typeof a === 'object' && typeof b === 'object') {{
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        return keysA.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepCompare(a[k], b[k], tol));
    }}
    return false;
}}

// --- User Code ---
{code}
// -----------------

function run() {{
    const tests = JSON.parse({json.dumps(tests_json)});
    const results = [];

    const targetFunc = typeof {function_name} === 'function' ? {function_name} : null;
    if (!targetFunc) {{
        const err = "Function '{function_name}' is not defined or not a function";
        for (const t of tests) {{
            results.push({{ name: t.name, passed: false, actual: null, error: err, runtimeMs: 0.0 }});
        }}
        return results;
    }}

    for (const t of tests) {{
        let args = t.input;
        if (!Array.isArray(args)) {{
            args = [args];
        }}
        const expected = t.expectedOutput;

        const t0 = process.hrtime.bigint();
        let passed = false;
        let actual = null;
        let errMsg = null;

        try {{
            actual = targetFunc(...args);
            passed = deepCompare(actual, expected);
        }} catch (e) {{
            errMsg = e && e.message ? e.message : String(e);
            passed = false;
        }}
        const t1 = process.hrtime.bigint();
        const runtimeMs = Number(t1 - t0) / 1000000;

        results.push({{
            name: t.name,
            passed: passed,
            actual: actual,
            expected: expected,
            error: errMsg,
            runtimeMs: Math.round(runtimeMs * 100) / 100,
        }});
    }}

    return results;
}}

const out = run();
process.stdout.write('\\n__START_RESULT_{marker}__\\n');
process.stdout.write(JSON.stringify(out));
process.stdout.write('\\n__END_RESULT_{marker}__\\n');
"""


def parse_marker_output(output: str, marker: str) -> Optional[List[Dict[str, Any]]]:
    """
    Extracts JSON result between unique random markers.
    Uses the last occurrence to ensure user code print statements cannot forge results.
    """
    start_tag = f"__START_RESULT_{marker}__"
    end_tag = f"__END_RESULT_{marker}__"
    start_idx = output.rfind(start_tag)
    end_idx = output.rfind(end_tag)

    if start_idx != -1 and end_idx != -1 and end_idx > start_idx:
        part = output[start_idx + len(start_tag):end_idx].strip()
        try:
            return json.loads(part)
        except Exception as e:
            logger.error(f"Failed to parse marker JSON: {e}")
            return None
    return None


def execute_in_subprocess(
    harness_code: str,
    language: str,
    marker: str,
    total_timeout: float,
) -> ExecutionResult:
    """Executes code via local subprocess for local-dev fallback."""
    cmd = ["python", "-"] if language == "python" else ["node", "-"]
    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            cmd,
            input=harness_code,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=total_timeout,
        )
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        parsed = parse_marker_output(proc.stdout, marker)
        if parsed is not None:
            results = [TestResultOutput(**item) for item in parsed]
            return ExecutionResult(results=results, overallRuntimeMs=total_time_ms)

        error_msg = proc.stderr.strip() or proc.stdout.strip() or "Process terminated without output"
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            runnerError=error_msg[:1000],
        )
    except subprocess.TimeoutExpired:
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            timedOut=True,
            runnerError="Execution timed out",
        )
    except Exception as e:
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            runnerError=f"Runner error: {str(e)}",
        )


def execute_in_docker(
    harness_code: str,
    language: str,
    marker: str,
    total_timeout: float,
) -> ExecutionResult:
    """
    Executes code in disposable, hardened throwaway Docker container.
    Eliminates host volume mounts completely: passes script through stdin (docker run -i ... python -).
    """
    image = PYTHON_IMAGE if language == "python" else NODE_IMAGE
    interpreter = ["python", "-"] if language == "python" else ["node", "-"]

    # Hardened security flags:
    # --network none, --read-only, --tmpfs /tmp with 16m limit, memory 128m, cpus 0.5, pids 64, cap-drop ALL, no-new-privileges, user 1000:1000
    docker_cmd = [
        "docker", "run", "-i", "--rm",
        "--network", "none",
        "--read-only",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m",
        "--memory", "128m",
        "--cpus", "0.5",
        "--pids-limit", "64",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--user", "1000:1000",
        image,
    ] + interpreter

    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            docker_cmd,
            input=harness_code,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=total_timeout,
        )
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        parsed = parse_marker_output(proc.stdout, marker)
        if parsed is not None:
            results = [TestResultOutput(**item) for item in parsed]
            return ExecutionResult(results=results, overallRuntimeMs=total_time_ms)

        error_msg = proc.stderr.strip() or proc.stdout.strip() or "Container exited without valid result"
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            runnerError=error_msg[:1000],
        )
    except subprocess.TimeoutExpired:
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            timedOut=True,
            runnerError="Execution timed out",
        )
    except Exception as e:
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            runnerError=f"Runner error: {str(e)}",
        )


def _b64_encode(text: str) -> str:
    return base64.b64encode(text.encode("utf-8")).decode("ascii")


def _b64_decode(val: Optional[str]) -> str:
    if not val:
        return ""
    try:
        return base64.b64decode(val).decode("utf-8", errors="replace")
    except Exception:
        return ""


def execute_in_judge0(
    harness_code: str,
    language: str,
    marker: str,
    total_timeout: float,
) -> ExecutionResult:
    """
    Executes the self-contained test harness on Judge0 CE (RapidAPI or self-hosted).
    """
    api_key = os.getenv("JUDGE0_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("runner unavailable")

    base_url = os.getenv("JUDGE0_API_URL", "https://judge0-ce.p.rapidapi.com").strip().rstrip("/")
    api_host = os.getenv("JUDGE0_API_HOST", "judge0-ce.p.rapidapi.com").strip()

    py_lang_id = int(os.getenv("JUDGE0_PYTHON_LANGUAGE_ID", "71"))
    js_lang_id = int(os.getenv("JUDGE0_NODE_LANGUAGE_ID", "63"))
    language_id = py_lang_id if language == "python" else js_lang_id

    payload = {
        "language_id": language_id,
        "source_code": _b64_encode(harness_code),
        "cpu_time_limit": min(max(total_timeout, 5.0), 15.0),
        "wall_time_limit": min(max(total_timeout + 3.0, 8.0), 20.0),
    }
    headers = {
        "Content-Type": "application/json",
        "X-RapidAPI-Key": api_key,
        "X-RapidAPI-Host": api_host,
    }

    t0 = time.perf_counter()
    try:
        res = httpx.post(
            f"{base_url}/submissions",
            params={"base64_encoded": "true", "wait": "true"},
            json=payload,
            headers=headers,
            timeout=total_timeout + 10.0,
        )
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        if res.status_code >= 400:
            return ExecutionResult(
                results=[],
                overallRuntimeMs=total_time_ms,
                runnerError=f"Remote runner error (HTTP {res.status_code})",
            )

        data = res.json()
        stdout = _b64_decode(data.get("stdout"))
        stderr = _b64_decode(data.get("stderr"))
        compile_out = _b64_decode(data.get("compile_output"))
        message = _b64_decode(data.get("message"))
        status_id = (data.get("status") or {}).get("id")

        if status_id == 5:
            return ExecutionResult(
                results=[],
                overallRuntimeMs=total_time_ms,
                timedOut=True,
                runnerError="Execution timed out",
            )

        parsed = parse_marker_output(stdout, marker)
        if parsed is not None:
            results = [TestResultOutput(**item) for item in parsed]
            return ExecutionResult(results=results, overallRuntimeMs=total_time_ms)

        err = (stderr or compile_out or message or stdout or "Execution failed").strip()
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            runnerError=err[:1000],
        )
    except httpx.TimeoutException:
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            timedOut=True,
            runnerError="Execution timed out",
        )
    except Exception:
        total_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ExecutionResult(
            results=[],
            overallRuntimeMs=total_time_ms,
            runnerError="Remote runner unavailable",
        )


def execute_code(
    language: str,
    code: str,
    function_name: str,
    tests: List[Dict[str, Any]],
) -> ExecutionResult:
    """
    Main entry point for executing user or reference code against test cases.
    Enforces mode checks, timeout bounds, code size limit, and isolation.
    """
    lang = language.strip().lower()
    if lang not in ("python", "javascript"):
        raise ValueError(f"Unsupported language: {language}. Supported: python, javascript")

    # Enforce 20 KB code limit before starting container
    if len(code.encode("utf-8")) > MAX_CODE_BYTES:
        raise ValueError("Submitted code exceeds the maximum allowed size of 20 KB")

    marker = uuid.uuid4().hex
    tests_json = json.dumps(tests)

    if lang == "python":
        harness_code = build_python_harness(code, function_name, tests_json, marker)
    else:
        harness_code = build_node_harness(code, function_name, tests_json, marker)

    # Total timeout cap: at most 5s per test, capped at SUBMISSION_OVERALL_TIMEOUT_SECONDS
    calculated_timeout = min(
        len(tests) * TEST_TIMEOUT_SECONDS + 3.0,
        SUBMISSION_OVERALL_TIMEOUT_SECONDS,
    )

    runner_mode = get_runner_mode()
    env = get_environment()

    if runner_mode == "disabled":
        raise RuntimeError("runner unavailable")
    elif runner_mode == "judge0":
        return execute_in_judge0(harness_code, lang, marker, calculated_timeout)
    elif runner_mode == "docker":
        if not is_docker_reachable():
            raise RuntimeError("Docker not running")

        target_image = PYTHON_IMAGE if lang == "python" else NODE_IMAGE
        if not is_image_present(target_image):
            # Attempt to pull once outside execution if possible
            pulled = ensure_runner_image(target_image)
            if not pulled:
                raise RuntimeError(f"Runner image missing: {target_image}")

        return execute_in_docker(harness_code, lang, marker, calculated_timeout)
    elif runner_mode == "local-dev":
        if env == "production":
            raise RuntimeError("Refusing to run unsandboxed local-dev code runner in production!")
        logger.warning("LOUD WARNING: Running code runner in UNSANDBOXED local-dev mode.")
        return execute_in_subprocess(harness_code, lang, marker, calculated_timeout)
    else:
        raise RuntimeError(f"Unknown CODE_RUNNER_MODE: '{runner_mode}'. Must be 'docker', 'local-dev', 'judge0', or 'disabled'.")
