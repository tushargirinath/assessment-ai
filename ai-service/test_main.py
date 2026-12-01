import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
os.environ["TESTING"] = "1"
os.environ["XAI_API_KEY"] = "mock-key"
os.environ["XAI_MODEL"] = "grok-2-latest"

from fastapi.testclient import TestClient
from main import app, AI_SERVICE_SECRET


class TestAIService(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_health_check_unauthenticated(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["service"], "assessment-ai-service")
        self.assertIn("timestamp", data)

    def test_secure_route_missing_secret(self):
        response = self.client.post("/v1/jd/generate", json={})
        self.assertEqual(response.status_code, 422)  # missing required X-AI-Secret header

    def test_secure_route_invalid_secret(self):
        response = self.client.post(
            "/v1/jd/generate",
            json={"jobTitle": "Dev", "area": "Tech", "experienceLevel": "MID"},
            headers={"X-AI-Secret": "invalid-secret"},
        )
        self.assertEqual(response.status_code, 401)


if __name__ == "__main__":
    unittest.main()
