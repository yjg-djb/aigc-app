from fastapi.testclient import TestClient

from app.evaluation.dependencies import get_evaluation_engine
from app.evaluation.engine import EvaluationRuleEngine
from app.knowledge.dependencies import get_knowledge_service
from app.main import app
from app.prompts.dependencies import get_prompt_manager
from tests.test_knowledge_prompt_system import build_phase5_services


def test_phase5_knowledge_prompt_and_evaluation_apis() -> None:
    _, knowledge, prompts = build_phase5_services()
    evaluation = EvaluationRuleEngine()
    app.dependency_overrides[get_knowledge_service] = lambda: knowledge
    app.dependency_overrides[get_prompt_manager] = lambda: prompts
    app.dependency_overrides[get_evaluation_engine] = lambda: evaluation

    try:
        with TestClient(app) as client:
            created_knowledge = client.post(
                "/api/v1/knowledge/items",
                json={
                    "category": "material",
                    "title": "Brushed titanium",
                    "content": "Brushed titanium gives a restrained technical surface.",
                    "tags": ["titanium", "technical"],
                },
            )
            searched = client.post(
                "/api/v1/knowledge/search",
                json={"query": "technical titanium", "limit": 3},
            )
            created_prompt = client.post(
                "/api/v1/prompts",
                json={
                    "key": "creative.material",
                    "name": "Material direction",
                    "template": "Design {product}. {knowledge_context}",
                    "variables": ["product"],
                },
            )
            prompt_id = created_prompt.json()["prompt_id"]
            rendered = client.post(
                f"/api/v1/prompts/{prompt_id}/render",
                json={
                    "variables": {"product": "watch"},
                    "knowledge_query": "technical titanium",
                },
            )
            created_rule = client.post(
                "/api/v1/evaluation/rules",
                json={
                    "name": "Quality gate",
                    "metric_key": "quality",
                    "operator": "gte",
                    "threshold": 0.8,
                },
            )
            evaluated = client.post(
                "/api/v1/evaluation/evaluate", json={"metrics": {"quality": 0.9}}
            )
    finally:
        app.dependency_overrides.clear()

    assert created_knowledge.status_code == 201
    assert searched.json()["hits"][0]["item"]["title"] == "Brushed titanium"
    assert created_prompt.status_code == 201
    assert "Brushed titanium" in rendered.json()["content"]
    assert created_rule.status_code == 201
    assert evaluated.json()["passed"] is True
