import re
from datetime import UTC, datetime
from uuid import UUID

from app.knowledge.service import KnowledgeService
from app.prompts.store import PromptStore
from app.schemas.knowledge import KnowledgeSearchRequest
from app.schemas.prompts import (
    CreatePromptRequest,
    CreatePromptVersionRequest,
    PromptDefinition,
    PromptVersion,
    PromptVersionStatus,
    RenderedPrompt,
    RenderPromptRequest,
)

VARIABLE_PATTERN = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}")


class PromptValidationError(ValueError):
    pass


class PromptVersionNotFoundError(LookupError):
    pass


def _validate_template(template: str, variables: list[str]) -> None:
    declared = set(variables)
    if len(declared) != len(variables):
        raise PromptValidationError("Prompt variables must be unique")
    referenced = set(VARIABLE_PATTERN.findall(template))
    unknown = referenced - declared - {"knowledge_context"}
    if unknown:
        raise PromptValidationError(
            f"Template references undeclared variables: {', '.join(sorted(unknown))}"
        )


class PromptManager:
    def __init__(self, store: PromptStore, knowledge: KnowledgeService) -> None:
        self._store = store
        self._knowledge = knowledge

    async def create(self, request: CreatePromptRequest) -> PromptDefinition:
        _validate_template(request.template, request.variables)
        first = PromptVersion(
            version=1,
            template=request.template,
            variables=request.variables,
            status=PromptVersionStatus.ACTIVE,
            change_note="Initial version",
        )
        definition = PromptDefinition(
            project_id=request.project_id,
            key=request.key,
            name=request.name,
            description=request.description,
            tags=request.tags,
            versions=[first],
            active_version=1,
        )
        await self._store.create(definition)
        return definition.model_copy(deep=True)

    async def get(self, prompt_id: UUID) -> PromptDefinition:
        return await self._store.get(prompt_id)

    async def add_version(
        self, prompt_id: UUID, request: CreatePromptVersionRequest
    ) -> PromptDefinition:
        _validate_template(request.template, request.variables)
        definition = await self._store.get(prompt_id)
        next_version = max(version.version for version in definition.versions) + 1
        version = PromptVersion(
            version=next_version,
            template=request.template,
            variables=request.variables,
            change_note=request.change_note,
        )
        updated = definition.model_copy(
            update={
                "versions": [*definition.versions, version],
                "updated_at": datetime.now(UTC),
            },
            deep=True,
        )
        await self._store.save(updated)
        return updated.model_copy(deep=True)

    async def activate(self, prompt_id: UUID, version_number: int) -> PromptDefinition:
        definition = await self._store.get(prompt_id)
        if not any(version.version == version_number for version in definition.versions):
            raise PromptVersionNotFoundError(
                f"Prompt '{prompt_id}' has no version {version_number}"
            )
        versions = [
            version.model_copy(
                update={
                    "status": (
                        PromptVersionStatus.ACTIVE
                        if version.version == version_number
                        else PromptVersionStatus.ARCHIVED
                    )
                }
            )
            for version in definition.versions
        ]
        updated = definition.model_copy(
            update={
                "versions": versions,
                "active_version": version_number,
                "updated_at": datetime.now(UTC),
            },
            deep=True,
        )
        await self._store.save(updated)
        return updated.model_copy(deep=True)

    async def render(self, prompt_id: UUID, request: RenderPromptRequest) -> RenderedPrompt:
        definition = await self._store.get(prompt_id)
        version_number = request.version or definition.active_version
        if version_number is None:
            raise PromptVersionNotFoundError(f"Prompt '{prompt_id}' has no active version")
        try:
            version = next(item for item in definition.versions if item.version == version_number)
        except StopIteration as exc:
            raise PromptVersionNotFoundError(
                f"Prompt '{prompt_id}' has no version {version_number}"
            ) from exc

        hits = []
        knowledge_context = ""
        if request.knowledge_query:
            search = await self._knowledge.search(
                KnowledgeSearchRequest(
                    query=request.knowledge_query,
                    project_id=definition.project_id,
                    limit=request.knowledge_limit,
                )
            )
            hits = search.hits
            knowledge_context = "\n".join(
                f"[{hit.item.category.value}] {hit.item.title}: {hit.item.content}" for hit in hits
            )

        values = {key: str(value) for key, value in request.variables.items()}
        values["knowledge_context"] = knowledge_context
        missing = [name for name in version.variables if name not in values]
        if missing:
            raise PromptValidationError(f"Missing prompt variables: {', '.join(sorted(missing))}")
        content = VARIABLE_PATTERN.sub(lambda match: values[match.group(1)], version.template)
        if knowledge_context and "{knowledge_context}" not in version.template:
            content = f"{content}\n\nKnowledge context:\n{knowledge_context}"
        return RenderedPrompt(
            prompt_id=prompt_id,
            version=version.version,
            content=content,
            knowledge_hits=hits,
        )
