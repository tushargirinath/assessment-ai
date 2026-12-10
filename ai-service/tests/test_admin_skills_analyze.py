import os
import json
from unittest.mock import MagicMock, patch
from fastapi.testclient import TestClient

os.environ["TESTING"] = "1"
os.environ["AI_SERVICE_SECRET"] = "test-secret"
os.environ["LLM_API_KEY"] = "test-key"
os.environ["LLM_MODEL"] = "test-model"

from main import app  # noqa: E402
import llm as llm_module  # noqa: E402

client = TestClient(app)


def _mock_openai_response(content: str):
    msg = MagicMock()
    msg.content = content
    choice = MagicMock()
    choice.message = msg
    resp = MagicMock()
    resp.choices = [choice]
    return resp


def test_admin_skills_analyze_requires_secret():
    res_missing = client.post(
        "/v1/admin/skills/analyze",
        json={
            "jdText": "Looking for a Python and FastAPI backend engineer.",
            "candidateSkills": [{"id": "skill-python", "name": "Python"}],
            "maxProposals": 5,
        },
    )
    assert res_missing.status_code == 422

    res_wrong = client.post(
        "/v1/admin/skills/analyze",
        headers={"X-AI-Secret": "wrong-secret"},
        json={
            "jdText": "Looking for a Python and FastAPI backend engineer.",
            "candidateSkills": [{"id": "skill-python", "name": "Python"}],
            "maxProposals": 5,
        },
    )
    assert res_wrong.status_code == 401


def test_admin_skills_analyze_enforces_400_on_oversized_inputs():
    res_long_jd = client.post(
        "/v1/admin/skills/analyze",
        headers={"X-AI-Secret": "test-secret"},
        json={
            "jdText": "a" * 8001,
            "candidateSkills": [{"id": "skill-python", "name": "Python"}],
            "maxProposals": 5,
        },
    )
    assert res_long_jd.status_code == 400

    many_skills = [{"id": f"s-{i}", "name": f"Skill {i}"} for i in range(401)]
    res_many = client.post(
        "/v1/admin/skills/analyze",
        headers={"X-AI-Secret": "test-secret"},
        json={
            "jdText": "Looking for a Python and FastAPI backend engineer.",
            "candidateSkills": many_skills,
            "maxProposals": 5,
        },
    )
    assert res_many.status_code == 400


def test_admin_skills_analyze_subset_filter_cap_and_repair():
    noisy_json = (
        "Here is the analysis:\n```json\n"
        + json.dumps(
            {
                "matchedSkillIds": ["skill-python", "invented-id", "skill-python"],
                "proposed": [
                    {"name": "<b>FastAPI</b>", "reason": "Mentioned in JD"},
                    {"name": "X", "reason": "Too short"},
                    {"name": "Terraform", "reason": "Infra tool"},
                    {"name": "Helm", "reason": "K8s charts"},
                ],
            }
        )
        + "\n```"
    )

    mock_client = MagicMock()
    mock_client.chat.completions.create.return_value = _mock_openai_response(
        noisy_json
    )

    orig_generate = llm_module.generate_structured

    def patched_generate(*args, **kwargs):
        kwargs["client"] = mock_client
        return orig_generate(*args, **kwargs)

    with patch("main.generate_structured", side_effect=patched_generate):
        res = client.post(
            "/v1/admin/skills/analyze",
            headers={"X-AI-Secret": "test-secret"},
            json={
                "jdText": "Looking for a Python, FastAPI, Terraform, and Helm engineer.",
                "candidateSkills": [{"id": "skill-python", "name": "Python"}],
                "maxProposals": 2,
            },
        )

    assert res.status_code == 200
    data = res.json()
    assert data["matchedSkillIds"] == ["skill-python"]
    assert len(data["proposed"]) == 2
    assert data["proposed"][0]["name"] == "FastAPI"
    assert data["proposed"][1]["name"] == "Terraform"
    assert data["llmRequestsMade"] == 1
