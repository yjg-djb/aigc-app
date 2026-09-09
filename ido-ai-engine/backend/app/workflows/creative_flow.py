from typing import NotRequired, TypedDict

from langchain_core.runnables import Runnable
from langgraph.graph import END, START, StateGraph

from app.schemas.creative import DesignBrief
from app.workflows.base import BaseWorkflow


class CreativeFlowState(TypedDict):
    brief: DesignBrief
    status: NotRequired[str]
    completed_nodes: NotRequired[list[str]]


def prepare_request(state: CreativeFlowState) -> CreativeFlowState:
    completed = [*state.get("completed_nodes", []), "prepare_request"]
    return {**state, "status": "prepared", "completed_nodes": completed}


class CreativeWorkflow(BaseWorkflow[CreativeFlowState]):
    """Phase 0 START -> prepare_request -> END graph.

    Business generation nodes intentionally belong to a later phase.
    """

    def build(self) -> StateGraph[CreativeFlowState]:
        graph = StateGraph(CreativeFlowState)
        graph.add_node("prepare_request", prepare_request)
        graph.add_edge(START, "prepare_request")
        graph.add_edge("prepare_request", END)
        return graph


def create_creative_workflow() -> Runnable[CreativeFlowState, CreativeFlowState]:
    return CreativeWorkflow().compile()
