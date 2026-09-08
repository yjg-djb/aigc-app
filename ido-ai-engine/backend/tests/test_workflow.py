from app.schemas.creative import DesignBrief
from app.workflows.creative_flow import create_creative_workflow


def test_phase_zero_workflow_reaches_end() -> None:
    workflow = create_creative_workflow()
    brief = DesignBrief(title="纪念礼物", user_request="设计一件有纪念意义的礼物")

    result = workflow.invoke({"brief": brief})

    assert result["status"] == "prepared"
    assert result["completed_nodes"] == ["prepare_request"]
