from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.schemas.wearable_display import WearableDisplayInput, wearable_views
from app.skills.wearable_display import wearable_prompt


def image(name: str) -> dict[str, str]:
    return {
        "url": f"https://assets.example/{name}.png",
        "mime_type": "image/png",
        "content_sha256": "a" * 64,
    }


def item(slot: str) -> dict[str, object]:
    return {"item_id": str(uuid4()), "slot": slot, "image": image(slot)}


def body(slots: list[str], view: str, anchor: bool = False) -> dict[str, object]:
    return {"contract_version": "wearable_display_v1", "person": image("person"),
            "items": [item(slot) for slot in slots], "view": view, "scene": "自然光",
            **({"overall_anchor": image("overall")} if anchor else {})}


@pytest.mark.parametrize("slot", ["hand", "ear", "neck"])
def test_single_jewelry_opens_its_wearing_area(slot: str) -> None:
    value = WearableDisplayInput.model_validate(body([slot], slot))
    assert wearable_views(value.items) == (slot, ())
    prompt = wearable_prompt(value)
    assert prompt.reference_urls == [value.person.url, value.items[0].image.url]
    assert "clearly inspectable scale" in prompt.prompt
    assert (prompt.width, prompt.height) == (1024, 1024)
    with pytest.raises(ValidationError):
        WearableDisplayInput.model_validate(body([slot], "overall"))


def test_mixed_outfit_has_one_overall_and_only_selected_detail_entries() -> None:
    value = WearableDisplayInput.model_validate(body(["top", "bottom", "hand", "ear"], "overall"))
    assert wearable_views(value.items) == ("overall", ("hand", "ear"))
    prompt = wearable_prompt(value)
    assert prompt.reference_urls == [value.person.url, *(item.image.url for item in value.items)]
    assert "full-body outfit" in prompt.prompt
    assert (prompt.width, prompt.height) == (1024, 1536)


def test_detail_uses_accepted_overall_person_and_matching_item_only() -> None:
    value = WearableDisplayInput.model_validate(
        body(["top", "bottom", "hand", "ear"], "hand", True)
    )
    prompt = wearable_prompt(value)
    ring = next(item for item in value.items if item.slot == "hand")
    assert prompt.reference_urls == [value.overall_anchor.url, value.person.url, ring.image.url]
    assert "accepted overall result" in prompt.prompt
    assert "natural hand" in prompt.prompt
    with pytest.raises(ValidationError):
        WearableDisplayInput.model_validate(body(["top", "hand"], "hand"))
    with pytest.raises(ValidationError):
        WearableDisplayInput.model_validate(body(["top", "hand"], "ear", True))


@pytest.mark.parametrize(
    "slots", [["top", "top"], ["one_piece", "bottom"], ["outerwear_bottom", "outerwear"]]
)
def test_conflicting_positions_fail_before_generation(slots: list[str]) -> None:
    with pytest.raises(ValidationError):
        WearableDisplayInput.model_validate(body(slots, "overall"))
