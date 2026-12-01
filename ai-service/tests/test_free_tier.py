import os
import sys
import unittest
from unittest.mock import MagicMock, patch

# Ensure ai-service root is in sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["TESTING"] = "1"
os.environ["LLM_BASE_URL"] = "https://openrouter.ai/api/v1"
os.environ["LLM_API_KEY"] = "mock-free-tier-test-key"
os.environ["LLM_MODEL"] = "deepseek/deepseek-chat:free"
os.environ["LLM_FALLBACK_MODELS"] = "meta-llama/llama-3.3-70b-instruct:free,qwen/qwen-2.5-coder-32b-instruct:free"
os.environ["AI_SERVICE_SECRET"] = "test-secret"

from fastapi.testclient import TestClient
from pydantic import BaseModel
from llm import (
    repair_json_string,
    generate_structured,
    reset_llm_request_count,
    get_llm_request_count,
)
from main import app, validate_startup_env
from runner import get_runner_health, execute_code


class DummyResponse(BaseModel):
    name: str
    count: int


class TestStatelessAIService(unittest.TestCase):
    def test_json_repair_noisy_and_fenced_markdown(self):
        """Asserts json repair step extracts valid JSON from markdown fences, commentary and trailing commas."""
        noisy_output = """
        Here is the requested output:
        ```json
        {
            "name": "Test Item",
            "count": 42,
        }
        ```
        Hope this helps!
        """
        repaired = repair_json_string(noisy_output)
        parsed = DummyResponse.model_validate_json(repaired)
        self.assertEqual(parsed.name, "Test Item")
        self.assertEqual(parsed.count, 42)

    def test_fallback_model_chain_and_request_counting(self):
        """Asserts model chain falls back on 429 and counts exact LLM requests made (including retries)."""
        mock_client = MagicMock()
        from openai import RateLimitError

        rate_limit_err = RateLimitError(
            message="Rate limit exceeded",
            response=MagicMock(status_code=429, headers={}),
            body=None,
        )

        mock_choice = MagicMock()
        mock_choice.message.content = '{"name": "Fallback Item", "count": 10}'
        mock_success = MagicMock(choices=[mock_choice])

        mock_client.chat.completions.create.side_effect = [rate_limit_err, mock_success]

        reset_llm_request_count()
        result = generate_structured(
            prompt="Generate dummy",
            schema=DummyResponse,
            client=mock_client,
        )

        self.assertEqual(result.name, "Fallback Item")
        self.assertEqual(result.count, 10)
        self.assertEqual(get_llm_request_count(), 2)
        self.assertEqual(mock_client.chat.completions.create.call_count, 2)
        self.assertEqual(
            mock_client.chat.completions.create.call_args_list[0].kwargs["model"],
            "deepseek/deepseek-chat:free",
        )
        self.assertEqual(
            mock_client.chat.completions.create.call_args_list[1].kwargs["model"],
            "meta-llama/llama-3.3-70b-instruct:free",
        )

    def test_startup_env_validation_fails_when_missing(self):
        """Startup validation must fail clearly when required env vars are missing."""
        with patch.dict(os.environ, {"LLM_API_KEY": ""}, clear=False):
            with self.assertRaises(RuntimeError) as ctx:
                validate_startup_env()
            self.assertIn("LLM_API_KEY", str(ctx.exception))

    def test_runner_disabled_mode(self):
        """CODE_RUNNER_MODE=disabled reports ready=False without touching Docker and blocks execution."""
        with patch.dict(os.environ, {"CODE_RUNNER_MODE": "disabled", "ENVIRONMENT": "production"}):
            health = get_runner_health()
            self.assertFalse(health["ready"])
            self.assertEqual(health["mode"], "disabled")

            with self.assertRaises(RuntimeError) as ctx:
                execute_code("python", "def f(x): return x", "f", [{"input": [1], "expectedOutput": 1}])
            self.assertIn("runner unavailable", str(ctx.exception))

            client = TestClient(app)
            res = client.post(
                "/v1/coding/execute",
                headers={"X-AI-Secret": "test-secret"},
                json={
                    "language": "python",
                    "code": "def f(x): return x",
                    "functionName": "f",
                    "tests": [{"input": [1], "expectedOutput": 1}],
                },
            )
            self.assertEqual(res.status_code, 503)
            self.assertEqual(res.json()["detail"], "runner unavailable")

    def test_production_refuses_local_dev_runner(self):
        """ENVIRONMENT=production must refuse CODE_RUNNER_MODE=local-dev."""
        with patch.dict(os.environ, {"CODE_RUNNER_MODE": "local-dev", "ENVIRONMENT": "production"}):
            with self.assertRaises(RuntimeError) as ctx:
                execute_code("python", "def f(x): return x", "f", [{"input": [1], "expectedOutput": 1}])
            self.assertIn("production", str(ctx.exception).lower())


if __name__ == "__main__":
    unittest.main()
