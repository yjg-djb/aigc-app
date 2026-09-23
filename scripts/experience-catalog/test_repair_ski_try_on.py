import copy
import importlib.util
import json
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("repair", HERE / "repair-ski-try-on.py")
repair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repair)


def rows():
    manifest = json.loads((HERE / "catalog-manifest.json").read_text(encoding="utf-8"))
    return [item for item in manifest["products"] if item["id"] in repair.IDS]


def test_scope_matches_only_the_five_documented_single_ski_jackets():
    repair.validate(rows())
    source = json.loads((HERE / "products-source.json").read_text(encoding="utf-8"))
    jackets = [item for item in source["products"] if item["group"] == "ski"]
    assert len(jackets) == 5 and all("ski jacket" in item["subject"] for item in jackets)
    relative = rows()
    for row in relative:
        row["cover_url"] = row["cover_url"].removeprefix("https://staging.fcztcx.com")
        row["catalog_attributes"]["try_on_slot"] = "outerwear"
    repair.validate(relative)


@pytest.mark.parametrize("field,value", [
    ("id", "00000000-0000-4000-8000-000000000000"), ("sku", "changed"),
    ("cover_url", "https://other.example/image.png"), ("status", "inactive"),
    ("metadata", {"source": "experience-20260916-v1", "testOnly": False}),
    ("catalog_attributes", {"try_on_slot": "outerwear_bottom"}),
])
def test_changed_product_or_explicit_slot_cannot_be_overwritten(field, value):
    changed = copy.deepcopy(rows())
    changed[0][field] = value
    with pytest.raises(ValueError):
        repair.validate(changed)


def test_incomplete_scope_is_rejected():
    with pytest.raises(ValueError):
        repair.validate(rows()[:-1])
