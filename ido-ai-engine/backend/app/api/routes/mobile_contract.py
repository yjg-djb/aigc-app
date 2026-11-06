from typing import Any

from fastapi import APIRouter

from app.mobile_contract.manifest import build_mobile_integration_manifest
from app.models.dependencies import get_model_gateway
from app.schemas.mobile_contract import (
    ConfirmedDesignRecord,
    MobileCancelTaskRequest,
    MobileConfirmDesignRequest,
    MobileCreateTaskRequest,
    MobileResumeTaskRequest,
    MobileTaskSnapshot,
)

router = APIRouter()


@router.get("/wearable-display", response_model=dict[str, Any])
async def get_wearable_display_capability() -> dict[str, object]:
    """Report actual routed adapter support; this does not activate real traffic."""

    return {
        "version": "wearable_display_v1",
        "available": get_model_gateway().supports_wearable_display(),
    }


@router.get("/vehicle-catalog-film", response_model=dict[str, Any])
async def get_vehicle_catalog_film_capability() -> dict[str, object]:
    """An independently versioned capability; old vehicle-transfer hosts do not advertise it."""

    return {
        "version": "vehicle_catalog_film_v1",
        "available": get_model_gateway().supports_vehicle_transfer(),
    }


@router.get("/manifest", response_model=dict[str, Any])
async def get_mobile_integration_manifest() -> dict[str, object]:
    """Non-secret pre-integration contract; it does not enable real-user traffic."""

    return build_mobile_integration_manifest()


@router.get("/schemas", response_model=dict[str, Any])
async def get_mobile_contract_schemas() -> dict[str, object]:
    """Frozen JSON Schemas for mobile implementation; no task execution is enabled here."""

    return {
        "contract_version": "1.0.0",
        "create_task_request": MobileCreateTaskRequest.model_json_schema(),
        "confirm_design_request": MobileConfirmDesignRequest.model_json_schema(),
        "cancel_task_request": MobileCancelTaskRequest.model_json_schema(),
        "resume_task_request": MobileResumeTaskRequest.model_json_schema(),
        "task_snapshot": MobileTaskSnapshot.model_json_schema(),
        "confirmed_design_record_internal": ConfirmedDesignRecord.model_json_schema(),
    }
