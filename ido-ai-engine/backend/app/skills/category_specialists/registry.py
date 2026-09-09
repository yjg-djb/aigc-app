from app.skills.category_specialists.base import CategorySpecialistRegistry
from app.skills.category_specialists.device_cases import EarbudCaseSkill, PhoneCaseSkill
from app.skills.category_specialists.furniture import DiningChairSkill
from app.skills.category_specialists.market_priority import build_market_priority_catalog
from app.skills.category_specialists.market_priority_controlled import (
    build_market_priority_controlled_catalog,
)
from app.skills.category_specialists.market_priority_p0b import (
    build_market_priority_p0b_catalog,
)
from app.skills.category_specialists.market_priority_p1 import build_market_priority_p1_catalog
from app.skills.category_specialists.mobility import BicycleSkill
from app.skills.category_specialists.supported_catalog import build_supported_catalog
from app.skills.category_specialists.vehicle_wrap import (
    VehicleBodyWrapSkill,
    VehicleWindowFilmSkill,
)


def build_category_specialist_registry() -> CategorySpecialistRegistry:
    """Central catalogue; adding a supported subcategory requires one registered skill."""

    return CategorySpecialistRegistry(
        (
            PhoneCaseSkill(),
            EarbudCaseSkill(),
            VehicleWindowFilmSkill(),
            VehicleBodyWrapSkill(),
            BicycleSkill(),
            DiningChairSkill(),
            *build_market_priority_catalog(),
            *build_market_priority_p0b_catalog(),
            *build_market_priority_p1_catalog(),
            *build_market_priority_controlled_catalog(),
            *build_supported_catalog(),
        )
    )
