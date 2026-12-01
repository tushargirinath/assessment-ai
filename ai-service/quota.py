import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Any

class QuotaExceededError(Exception):
    """Base exception for quota limits."""
    pass

class DailyQuotaExceededError(QuotaExceededError):
    """Raised when daily free-tier quota is exhausted."""
    pass

class RateLimitExceededError(QuotaExceededError):
    """Raised when per-minute request rate limit is hit."""
    pass

class QuotaManager:
    def __init__(self, db_path: str = None):
        if db_path is None:
            data_dir = Path(__file__).parent / "data"
            data_dir.mkdir(exist_ok=True)
            db_path = str(data_dir / "quota.db")
        self.db_path = db_path
        self._lock = threading.Lock()
        self._minute_timestamps: list[float] = []
        self._init_db()

    @contextmanager
    def _connection(self):
        conn = sqlite3.connect(self.db_path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
        finally:
            conn.close()

    def _init_db(self):
        with self._lock:
            with self._connection() as conn:
                with conn:
                    conn.execute(
                        """
                        CREATE TABLE IF NOT EXISTS ai_daily_usage (
                            date_utc TEXT PRIMARY KEY,
                            count INTEGER NOT NULL DEFAULT 0,
                            updated_at TEXT NOT NULL
                        )
                        """
                    )

    @property
    def free_tier_mode(self) -> bool:
        val = os.getenv("AI_FREE_TIER_MODE", "1").strip().lower()
        return val in ("1", "true", "yes", "on")

    @property
    def requests_per_minute(self) -> int:
        try:
            return int(os.getenv("AI_REQUESTS_PER_MINUTE", "15"))
        except ValueError:
            return 15

    @property
    def requests_per_day(self) -> int:
        try:
            return int(os.getenv("AI_REQUESTS_PER_DAY", "40"))
        except ValueError:
            return 40

    def _current_utc_date_str(self) -> str:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")

    def get_requests_today(self, date_str: str = None) -> int:
        if date_str is None:
            date_str = self._current_utc_date_str()
        with self._lock:
            with self._connection() as conn:
                row = conn.execute(
                    "SELECT count FROM ai_daily_usage WHERE date_utc = ?", (date_str,)
                ).fetchone()
                return row["count"] if row else 0

    def get_requests_this_minute(self, now: float = None) -> int:
        if now is None:
            now = time.time()
        with self._lock:
            self._clean_minute_window(now)
            return len(self._minute_timestamps)

    def _clean_minute_window(self, now: float):
        cutoff = now - 60.0
        self._minute_timestamps = [t for t in self._minute_timestamps if t > cutoff]

    def check_and_consume_quota(self):
        """
        Atomically checks limits and consumes 1 request credit.
        Raises DailyQuotaExceededError or RateLimitExceededError if limits are breached.
        """
        now_ts = time.time()
        date_str = self._current_utc_date_str()
        iso_now = datetime.now(timezone.utc).isoformat()

        daily_limit = self.requests_per_day
        minute_limit = self.requests_per_minute

        with self._lock:
            with self._connection() as conn:
                # 1. Check daily budget
                row = conn.execute(
                    "SELECT count FROM ai_daily_usage WHERE date_utc = ?", (date_str,)
                ).fetchone()
                current_daily_count = row["count"] if row else 0

                if self.free_tier_mode and current_daily_count >= daily_limit:
                    raise DailyQuotaExceededError(
                        "The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work."
                    )

                # 2. Check minute rate limit
                self._clean_minute_window(now_ts)
                if len(self._minute_timestamps) >= minute_limit:
                    raise RateLimitExceededError(
                        "The AI service is experiencing high demand. Please wait a moment before trying again."
                    )

                # 3. Consume quota
                with conn:
                    conn.execute(
                        """
                        INSERT INTO ai_daily_usage (date_utc, count, updated_at)
                        VALUES (?, 1, ?)
                        ON CONFLICT(date_utc) DO UPDATE SET
                            count = count + 1,
                            updated_at = excluded.updated_at
                        """,
                        (date_str, iso_now),
                    )

                self._minute_timestamps.append(now_ts)

    def get_status(self) -> Dict[str, Any]:
        """Returns safe telemetry without leaking secrets or provider IDs."""
        date_str = self._current_utc_date_str()
        today_count = self.get_requests_today(date_str)
        minute_count = self.get_requests_this_minute()

        return {
            "freeTierMode": self.free_tier_mode,
            "requestsToday": today_count,
            "dailyLimit": self.requests_per_day,
            "requestsThisMinute": minute_count,
            "minuteLimit": self.requests_per_minute,
            "resetAt": "00:00 UTC (5:30 AM IST)",
        }

# Global singleton quota manager
quota_manager = QuotaManager()
