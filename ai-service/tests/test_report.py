import os
import pytest
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

def test_generate_report_aggregates_only():
    secret = os.getenv("AI_SERVICE_SECRET", "test-secret")
    headers = {"X-AI-Secret": secret}
    payload = {
        "jobTitle": "Backend Engineer",
        "area": "Software Engineering",
        "difficulty": "MEDIUM",
        "experienceLevel": "MID",
        "score": 8,
        "total": 10,
        "percentage": 80.0,
        "timeTakenSeconds": 900,
        "skills": [
            {
                "skillId": "sk-1",
                "skillName": "Python",
                "correct": 5,
                "total": 5,
                "percentage": 100.0,
            },
            {
                "skillId": "sk-2",
                "skillName": "SQL",
                "correct": 3,
                "total": 5,
                "percentage": 60.0,
            },
        ],
    }
    res = client.post("/v1/report/generate", json=payload, headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert "summary" in data
    assert "strengths" in data
    assert "improvements" in data
    assert "nextSteps" in data
    # Assert every skill mentioned in strengths/improvements is in the provided skills
    valid_skills = {"Python", "SQL"}
    for item in data.get("strengths", []):
        assert item["skill"] in valid_skills
    for item in data.get("improvements", []):
        assert item["skill"] in valid_skills
