import os
import sys
import unittest
from unittest.mock import MagicMock, patch
import tempfile
from pathlib import Path

# Ensure ai-service root is in sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["TESTING"] = "1"
os.environ["AI_FREE_TIER_MODE"] = "1"
os.environ["AI_REQUESTS_PER_MINUTE"] = "3"
os.environ["AI_REQUESTS_PER_DAY"] = "5"
os.environ["LLM_API_KEY"] = "mock-free-tier-test-key"
os.environ["LLM_MODEL"] = "deepseek/deepseek-chat:free"
os.environ["LLM_FALLBACK_MODELS"] = "meta-llama/llama-3.3-70b-instruct:free,qwen/qwen-2.5-coder-32b-instruct:free"

from quota import QuotaManager, DailyQuotaExceededError, RateLimitExceededError
from llm import repair_json_string, generate_structured, get_llm_config
from pydantic import BaseModel

class DummyResponse(BaseModel):
    name: str
    count: int

class TestFreeTierAI(unittest.TestCase):
    def setUp(self):
        # Create fresh isolated database for each test
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.temp_dir.name) / "test_quota.db")
        self.manager = QuotaManager(db_path=self.db_path)

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_daily_counter_persistence_and_limit(self):
        """Asserts daily quota counts up and raises DailyQuotaExceededError when limit is hit."""
        limit = self.manager.requests_per_day  # 5
        # Allow sufficient per-minute capacity during daily counter test
        with patch.object(QuotaManager, "requests_per_minute", 100):
            for _ in range(limit):
                self.manager.check_and_consume_quota()

            self.assertEqual(self.manager.get_requests_today(), limit)

            # 6th call must raise DailyQuotaExceededError
            with self.assertRaises(DailyQuotaExceededError) as ctx:
                self.manager.check_and_consume_quota()
            self.assertIn("The daily free AI quota is used up", str(ctx.exception))
            self.assertIn("5:30 AM IST", str(ctx.exception))

    def test_daily_counter_resets_on_new_utc_day(self):
        """Simulates UTC day rollover and ensures counter starts at 0 for the new date."""
        yesterday_str = "2026-11-29"
        today_str = "2026-11-30"

        # Record requests for yesterday
        with self.manager._lock:
            with self.manager._connection() as conn:
                with conn:
                    conn.execute(
                        "INSERT INTO ai_daily_usage (date_utc, count, updated_at) VALUES (?, ?, ?)",
                        (yesterday_str, 5, "2026-11-29T23:59:59Z")
                    )

        self.assertEqual(self.manager.get_requests_today(yesterday_str), 5)
        self.assertEqual(self.manager.get_requests_today(today_str), 0)

    def test_per_minute_rate_limiter(self):
        """Asserts in-memory sliding window enforces requests per minute."""
        limit = self.manager.requests_per_minute  # 3
        now = 1000.0

        for i in range(limit):
            self.manager._minute_timestamps.append(now + i)

        self.assertEqual(self.manager.get_requests_this_minute(now=now + limit), limit)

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

    def test_fallback_model_chain_on_rate_limit(self):
        """Asserts model chain falls back from primary to secondary model when 429 occurs."""
        mock_client = MagicMock()

        # Primary model returns RateLimitError (429), secondary model succeeds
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

        with patch("llm.quota_manager.check_and_consume_quota"):
            result = generate_structured(
                prompt="Generate dummy",
                schema=DummyResponse,
                client=mock_client,
            )

        self.assertEqual(result.name, "Fallback Item")
        self.assertEqual(result.count, 10)
        # Verify both models in chain were called
        self.assertEqual(mock_client.chat.completions.create.call_count, 2)
        first_call_model = mock_client.chat.completions.create.call_args_list[0].kwargs["model"]
        second_call_model = mock_client.chat.completions.create.call_args_list[1].kwargs["model"]
        self.assertEqual(first_call_model, "deepseek/deepseek-chat:free")
        self.assertEqual(second_call_model, "meta-llama/llama-3.3-70b-instruct:free")

if __name__ == "__main__":
    unittest.main()
