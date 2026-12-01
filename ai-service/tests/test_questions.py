import os
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["TESTING"] = "1"
os.environ["XAI_API_KEY"] = "mock-key"
os.environ["XAI_MODEL"] = "grok-2-latest"
os.environ["AI_SERVICE_SECRET"] = "test-secret"

from fastapi.testclient import TestClient
from main import app, GenerateQuestionsResponse, GeneratedQuestion, GeneratedOption


class TestQuestionGeneration(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_generate_questions_auth_required(self):
        payload = {
            "count": 2,
            "difficulty": "MEDIUM",
            "skills": [{"id": "s1", "name": "Python"}],
        }
        res = self.client.post("/v1/questions/generate", json=payload)
        self.assertEqual(res.status_code, 422)

    @patch("main.generate_structured")
    def test_generate_questions_success_and_validation(self, mock_generate):
        mock_output = GenerateQuestionsResponse(
            questions=[
                GeneratedQuestion(
                    skillId="s1",
                    question="What is the output of print(2 ** 3)?",
                    options=[
                        GeneratedOption(text="6", isCorrect=False),
                        GeneratedOption(text="8", isCorrect=True),
                        GeneratedOption(text="9", isCorrect=False),
                        GeneratedOption(text="5", isCorrect=False),
                    ],
                    explanation="2 to the power of 3 is 8.",
                ),
                GeneratedQuestion(
                    skillId="s999",  # unlisted skill
                    question="Which keyword defines a function in Python?",
                    options=[
                        GeneratedOption(text="def", isCorrect=True),
                        GeneratedOption(text="func", isCorrect=False),
                        GeneratedOption(text="function", isCorrect=False),
                        GeneratedOption(text="lambda", isCorrect=False),
                    ],
                    explanation="def defines a function.",
                ),
            ]
        )
        mock_generate.return_value = mock_output

        payload = {
            "count": 2,
            "difficulty": "EASY",
            "jobTitle": "Backend Engineer",
            "skills": [{"id": "s1", "name": "Python"}],
            "existingQuestionTexts": [],
        }

        res = self.client.post(
            "/v1/questions/generate",
            json=payload,
            headers={"X-AI-Secret": "test-secret"},
        )

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["questions"]), 2)
        # s999 got reassigned to valid candidate s1
        self.assertEqual(data["questions"][0]["skillId"], "s1")
        self.assertEqual(data["questions"][1]["skillId"], "s1")
        self.assertEqual(len(data["questions"][0]["options"]), 4)


if __name__ == "__main__":
    unittest.main()
