from hashlib import sha256
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Request, status

from app.agents.creative import CREATIVE_AGENT_NAME
from app.agents.image import IMAGE_AGENT_NAME
from app.api.task_access import (
    SubmissionKeyDependency,
    require_ai_submission_binding,
    require_task_service,
    schedule_task,
    submit_task,
)
from app.schemas.creative import CreativeAgentOutput
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.production import (
    CreateCreativeProductionRequest,
    CreateCreativeRevisionRequest,
    CreativeProductionInput,
)
from app.schemas.tasks import CreateTaskRequest, TaskResponse, TaskStatus
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.store import TaskNotFoundError
from app.tasks.submissions import TaskSubmissionKey, TaskSubmissionLookup
from app.workflows.creative_workflow import CREATIVE_PRODUCTION_CATEGORY

router = APIRouter(dependencies=[Depends(require_task_service)])
TaskOrchestratorDependency = Annotated[TaskOrchestrator, Depends(get_task_orchestrator)]


@router.post(
    "/tasks",
    response_model=TaskResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_ai_submission_binding)],
)
async def create_production_task(
    request: CreateCreativeProductionRequest,
    http_request: Request,
    background_tasks: BackgroundTasks,
    orchestrator: TaskOrchestratorDependency,
    submission_key: SubmissionKeyDependency,
) -> TaskResponse:
    production_input = CreativeProductionInput.model_validate(
        request.model_dump(exclude={"project_id", "user_id"})
    )
    task = await submit_task(
        orchestrator,
        CreateTaskRequest(
            project_id=request.project_id,
            user_id=request.user_id,
            category=CREATIVE_PRODUCTION_CATEGORY,
            input=production_input.model_dump(mode="json", exclude_none=True),
            metadata={"source": "production_api", "phase": 5},
        ),
        submission_key,
        "production.create",
        sha256(await http_request.body()).hexdigest(),
    )
    schedule_task(background_tasks, orchestrator, task.task_id)
    return task.for_client()


@router.get("/submissions/{idempotency_key}", response_model=TaskSubmissionLookup)
async def find_production_submission(
    idempotency_key: Annotated[str, Path(pattern=r"^[A-Za-z0-9._:-]{16,128}$")],
    user_id: UUID,
    project_id: UUID,
    orchestrator: TaskOrchestratorDependency,
) -> TaskSubmissionLookup:
    try:
        lookup = await orchestrator.find_submission(
            TaskSubmissionKey(
                user_id=user_id,
                project_id=project_id,
                operation="production.create",
                idempotency_key=idempotency_key,
            )
        )
        return lookup.model_copy(update={"task": lookup.task.for_client()})
    except TaskNotFoundError as exc:
        raise HTTPException(404, "Submission not found") from exc


@router.post(
    "/tasks/{source_task_id}/revisions",
    dependencies=[Depends(require_ai_submission_binding)],
    response_model=TaskResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def revise_production_task(
    source_task_id: UUID,
    request: CreateCreativeRevisionRequest,
    http_request: Request,
    background_tasks: BackgroundTasks,
    orchestrator: TaskOrchestratorDependency,
    submission_key: SubmissionKeyDependency,
) -> TaskResponse:
    """Create a new version from one sentence without asking for the brief again."""

    try:
        source = await orchestrator.status(source_task_id)
    except TaskNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The source design was not found.",
        ) from exc
    if source.status is not TaskStatus.COMPLETED or source.context is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The source design must be completed before it can be adjusted.",
        )
    try:
        production = CreativeProductionInput.model_validate(source.context.input)
        creative_output = CreativeAgentOutput.model_validate(
            (source.result or {}).get(CREATIVE_AGENT_NAME)
        )
        image_output = ImageAgentOutput.model_validate((source.result or {}).get(IMAGE_AGENT_NAME))
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The source task does not contain a reusable production design.",
        ) from exc
    if not image_output.images:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The source task has no design image to preserve.",
        )

    base_creative = production.creative
    creative = base_creative.model_copy(
        update={
            "text": creative_output.design_spec.original_request,
            "title": creative_output.design_brief.title,
            "product_type": creative_output.design_brief.product_type,
            "target_audience": creative_output.design_brief.target_audience,
            "source_task_id": source_task_id,
            "base_brief": creative_output.design_brief,
            "revision_instruction": request.instruction,
            "profile": creative_output.profile_used,
            "session_signals": base_creative.session_signals.model_copy(
                update={
                    "prior_revision_count": (
                        base_creative.session_signals.prior_revision_count + 1
                    ),
                    "requests_preservation": True,
                    "has_reference_image": True,
                }
            ),
        },
        deep=True,
    )
    image_options = request.image or production.image
    image_options = image_options.model_copy(
        update={
            "reference_images": list(
                dict.fromkeys([image_output.images[0].url, *image_options.reference_images])
            )[:4]
        },
        deep=True,
    )
    revised_input = CreativeProductionInput(
        creative=creative,
        image=image_options,
        presentation=production.presentation,
        skip_presentation=not request.regenerate_presentation,
    )
    task = await submit_task(
        orchestrator,
        CreateTaskRequest(
            project_id=source.context.project_id,
            user_id=source.context.user_id,
            category=CREATIVE_PRODUCTION_CATEGORY,
            input=revised_input.model_dump(mode="json", exclude_none=True),
            metadata={
                **source.context.metadata,
                "source": "production_revision_api",
                "source_task_id": str(source_task_id),
                "revision": request.instruction,
                "fast_preview": not request.regenerate_presentation,
            },
        ),
        submission_key,
        f"production.revise:{source_task_id}",
        sha256(await http_request.body()).hexdigest(),
    )
    schedule_task(background_tasks, orchestrator, task.task_id)
    return task.for_client()
