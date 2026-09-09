from abc import ABC, abstractmethod
from typing import Any, Generic, TypeVar, cast

from langchain_core.runnables import Runnable
from langgraph.graph import StateGraph

StateT = TypeVar("StateT")


class BaseWorkflow(ABC, Generic[StateT]):
    """Base builder for LangGraph workflows."""

    @abstractmethod
    def build(self) -> StateGraph[Any]:
        """Return an uncompiled graph so subclasses remain easy to extend and test."""

    def compile(self) -> Runnable[StateT, StateT]:
        return cast(Runnable[StateT, StateT], self.build().compile())
