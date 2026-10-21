"""Offline path projection checks against fixed Git TS modules, without DB/network."""

import copy
import hashlib
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

OPS = Path(__file__).resolve().parent
REPO = OPS.parents[1]
NODE = Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
BASELINE = "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb"
MANUFACTURING_SHA = "45303cd174762ecb2df2d83fb2be7f9487b53196d26caf6f58fc05e0edf5cc47"
PINS = {
    SOURCE: {
        "design-zones.ts": "4cd0f8383f929ed7888a974a7953c6e7f9474ab41659768daeeb98c0e4c387b9",
        "design-styles.ts": "e330f0ec29df4515e1f0cc3e7017689ab22812e3ad349b5fcebf1413bfcb3fe1",
    },
    BASELINE: {
        "design-zones.ts": "ee1eee4dbccc6f8397ca40df28c2c85e299d65f4341383c82d64dd56da94c620",
        "design-styles.ts": "59923c2d754bca3a8206f7c06909fbc3febf1ee8e6e1bc2b57b9976606aadd43",
    },
}
for pins in PINS.values():
    pins.update(
        {
            "design-text.ts": "7615e4f75b6e4f970f0bc2865071e1f32e100d862a59ace3e309e02186c76ae3",
            "manufacturing-constraints.ts": MANUFACTURING_SHA,
        }
    )

NODE_FIXTURE = r"""
import {pathToFileURL} from 'node:url';
const base=process.argv[1];
const load=async (commit,name)=>import(pathToFileURL(`${base}/${commit}/${name}.ts`).href);
const s=await load(process.argv[2],'manufacturing-constraints');
const a=await load(process.argv[3],'manufacturing-constraints');
const z=await load(process.argv[2],'design-zones');
const processes=['数码直喷','热转印','电脑刺绣','贴片刺绣','反光贴膜',
  'UV 打印','热升华','丝网印刷','烫金','激光雕刻图案'];
const photo={url:'https://staging.fcztcx.com/public/fixture.png',
  sha256:'a'.repeat(64),mime_type:'image/png'};
const raw=processes.map(p=>({kind:'area',option:'front',processes:[p],photo,
  view:'front',center_x:40,center_y:40,
  max_width_cm:3,max_height_cm:3,px_per_cm:20}));
raw.push({kind:'band',option:'outer',processes:['激光刻字'],photo,
  side:'outer',center_x:100,center_y:100,
  radius_x:60,radius_y:30,letter_height_px:10,
  letter_height_mm:1,max_arc_degrees:30,max_characters:10});
raw.push({kind:'plate',option:'plate',processes:['激光刻字'],photo,
  view:'front',center_x:100,center_y:100,width_px:100,height_px:40,
  letter_height_mm:1,max_characters:10});
const rows={template:{status:'active',fixed_attributes:[{label:'base',value:'unchanged'}],
  editable_attributes:[{label:'position',options:['front','outer','plate']}],
  manufacturing_rules:{allowed_processes:[...processes,'激光刻字'],required_materials:[],design_zones:raw}},
 profile:{status:'active',materials:[],process:[...processes,'激光刻字'],limitations:[]},category:null};
const constraints=s.resolveManufacturingConstraints(rows);
const history=structuredClone(constraints);
const overrideHistory=structuredClone(history);
overrideHistory.designZones=overrideHistory.designZones.slice(0,1);
Object.assign(overrideHistory.designZones[0].geometry,{
  kind:'plate',option:'ignored',processes:['not-a-process'],photo:{ignored:true}});
const guides={};
for (const source of ['product_template','store_profile','platform_category']) {
  const c=source==='product_template'?constraints:s.resolveManufacturingConstraints({
    ...rows,template:null,...(source==='platform_category'?{profile:null,category:{manufacturing_requirements:{
    allowed_processes:['UV 打印'],allowed_materials:[],required_limitations:[]}}}:{})});
  guides[source]=s.manufacturingGuideView(c);
}
console.log(JSON.stringify({raw,history,guides,
  sourceRestored:s.restoreManufacturingConstraints(history),
  oldRestored:a.restoreManufacturingConstraints(history),
  overrideHistory,overrideRestored:s.restoreManufacturingConstraints(overrideHistory),
  none:s.NO_MANUFACTURING_CONSTRAINTS,noneGuide:s.manufacturingGuideView(s.NO_MANUFACTURING_CONSTRAINTS),
  parsed:z.designZones(raw)}));
"""


def load_component():
    spec = importlib.util.spec_from_file_location("zone_paths", OPS / "compatibility-zone-paths.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def input_row(manufacturing=None, include=True):
    value = {
        "templateId": "fixture",
        "title": "fixture",
        "productType": "fixture",
        "source": "verified_product",
        "prompt": "fixture",
        "attributes": {},
        "history": [],
    }
    if include:
        value["manufacturing"] = copy.deepcopy(manufacturing)
    return {"input": value}


class ZonePaths(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_component()
        cls.source_pins = []
        if not NODE.is_file():
            raise RuntimeError("cached Node required; no skip/download permitted")
        # Exclusive public synthetic source fixtures; no private runtime/config is read.
        with tempfile.TemporaryDirectory(prefix="review11-zone-paths-") as directory:
            root = Path(directory)
            for commit, pins in PINS.items():
                folder = root / commit
                folder.mkdir()
                for name, digest in pins.items():
                    path = "server/context/" + name
                    raw = subprocess.check_output(["git", "show", commit + ":" + path], cwd=REPO)
                    if hashlib.sha256(raw).hexdigest() != digest:
                        raise AssertionError("fixed Git source pin changed")
                    (folder / name).write_bytes(raw)
                    cls.source_pins.append(
                        {"commit": commit, "path": path, "bytes": len(raw), "sha256": digest}
                    )
            process = subprocess.run(
                [str(NODE), "--input-type=module", "-e", NODE_FIXTURE, str(root), SOURCE, BASELINE],
                check=True,
                capture_output=True,
                env={**os.environ, "NODE_NO_WARNINGS": "1"},
            )
            cls.fixture = json.loads(process.stdout)

    def project(self, table, row):
        before = copy.deepcopy(row)
        output = self.module.project_zones(table, row)
        self.assertEqual(row, before)
        if output["status"] != "present":
            self.assertEqual(set(output), {"status", "reason"})
        else:
            self.assertEqual(set(output), {"status", "reason", "zones"})
        return output

    def test_fixed_modules_restore_all_twelve_and_old_drops_five(self):
        self.assertEqual(len(self.fixture["parsed"]), 12)
        self.assertEqual(len(self.fixture["sourceRestored"]["designZones"]), 12)
        self.assertEqual(len(self.fixture["oldRestored"]["designZones"]), 7)
        self.assertEqual(len(self.source_pins), 8)

    def test_raw_template_is_exact_copy_not_normalized(self):
        raw = copy.deepcopy(self.fixture["raw"])
        raw[0]["option"] = " front "
        output = self.project("product_templates", {"manufacturing_rules": {"design_zones": raw}})
        self.assertEqual(output["zones"], raw)
        self.assertIsNot(output["zones"], raw)
        output["zones"][0]["photo"]["url"] = "mutated internal output"
        self.assertNotEqual(output["zones"][0]["photo"]["url"], raw[0]["photo"]["url"])

    def test_historical_conversion_matches_actual_restored_geometry(self):
        output = self.project("ai_designer_turns", input_row(self.fixture["history"]))
        self.assertEqual(output["status"], "present")
        self.assertEqual(output["zones"], self.fixture["raw"])
        for raw, restored in zip(
            output["zones"], self.fixture["sourceRestored"]["designZones"], strict=True
        ):
            self.assertEqual({k: v for k, v in raw.items() if k != "photo"}, restored["geometry"])
            self.assertEqual(raw["photo"], restored["photo"])

    def test_outer_fields_override_geometry_like_actual_restore(self):
        output = self.project("ai_designer_turns", input_row(self.fixture["overrideHistory"]))
        self.assertEqual(output["zones"], self.fixture["raw"][:1])
        self.assertEqual(
            output["zones"][0]["photo"], self.fixture["overrideRestored"]["designZones"][0]["photo"]
        )

    def test_actual_normal_guide_three_sources_are_absent_even_new_processes(self):
        for guide in self.fixture["guides"].values():
            with self.subTest(source=guide["source"]):
                self.assertNotIn("designZones", guide)
                self.assertIn("UV 打印", guide["allowedProcesses"])
                result = self.project("ai_designer_turns", input_row(guide))
                self.assertEqual(
                    result, {"status": "absent", "reason": "ZONE_PATH_GUIDE_WITHOUT_ZONES"}
                )

    def test_none_guide_omission_and_exact_legacy_none(self):
        self.assertIsNone(self.fixture["noneGuide"])
        self.assertEqual(
            self.project("ai_designer_turns", input_row(include=False))["status"], "absent"
        )
        self.assertEqual(
            self.project("ai_designer_turns", input_row(self.fixture["none"]))["status"], "absent"
        )

    def test_catalog_default_and_canonical_rules_without_zone(self):
        for rules in (
            {},
            {key: [] for key in self.module.RULE_KEYS},
            {"allowed_processes": ["UV 打印"]},
        ):
            self.assertEqual(
                self.project("product_templates", {"manufacturing_rules": rules})["status"],
                "absent",
            )

    def test_null_and_malformed_columns_rows_tables_never_absent(self):
        for table, column in [
            ("product_templates", "manufacturing_rules"),
            ("ai_designer_turns", "input"),
        ]:
            for value in (None, [], "", 0, False):
                self.assertEqual(self.project(table, {column: value})["status"], "unknown")
            for row in ({}, {column: {}, "id": "private-id"}):
                self.assertEqual(self.project(table, row)["status"], "unknown")
        self.assertEqual(self.project("unknown", {})["status"], "unknown")
        self.assertEqual(self.project("ai_designer_turns", {"input": {}})["status"], "unknown")

    def test_manufacturing_unknown_or_incomplete_never_absent(self):
        for bad in (None, {}, [], {"source": "product_template"}):
            self.assertEqual(self.project("ai_designer_turns", input_row(bad))["status"], "unknown")
        for change in (
            {"source": "new-source"},
            {"allowedProcesses": []},
            {"verifiedByStore": 1},
            {"extra": "private"},
            {"compositionPositions": [1]},
            {"materials": [None]},
        ):
            guide = {**self.fixture["guides"]["product_template"], **change}
            self.assertEqual(
                self.project("ai_designer_turns", input_row(guide))["status"], "unknown"
            )

    def test_guide_missing_fields_bad_source_or_bad_history_unknown(self):
        for key in (
            "source",
            "templateId",
            "title",
            "productType",
            "prompt",
            "attributes",
            "history",
        ):
            row = input_row(include=False)
            del row["input"][key]
            self.assertEqual(self.project("ai_designer_turns", row)["status"], "unknown")
        for key, value in [
            ("source", "future"),
            ("history", [{"role": "tool", "content": "private"}]),
            ("attributes", {"x": 2}),
        ]:
            row = input_row(include=False)
            row["input"][key] = value
            self.assertEqual(self.project("ai_designer_turns", row)["status"], "unknown")

    def test_rules_alias_unknown_fields_and_malformed_lists_unknown(self):
        for rules in (
            {"designZones": []},
            {"future": True},
            {"allowed_processes": None},
            {"quality_checks": [0]},
        ):
            self.assertEqual(
                self.project("product_templates", {"manufacturing_rules": rules})["status"],
                "unknown",
            )

    def test_present_empty_not_absent_and_nonarray_unknown(self):
        for value in ([], None, {}, "private"):
            rules = {"design_zones": value}
            history = {**self.fixture["history"], "designZones": value}
            for table, row in [
                ("product_templates", {"manufacturing_rules": rules}),
                ("ai_designer_turns", input_row(history)),
            ]:
                output = self.project(table, row)
                self.assertEqual(output["status"], "present" if value == [] else "unknown")
                if value == []:
                    self.assertEqual(output["zones"], [])

    def test_wrong_manufacturing_source_with_zones_unknown(self):
        for source in ("store_profile", "platform_category", "none"):
            history = {**self.fixture["history"], "source": source}
            self.assertEqual(
                self.project("ai_designer_turns", input_row(history))["status"], "unknown"
            )

    def test_parsed_zone_malformed_missing_and_extra_unknown(self):
        zone = self.fixture["parsed"][0]
        invalid = [
            None,
            {},
            {**zone, "extra": "private"},
            {**zone, "geometry": []},
            {**zone, "photo": None},
            {**zone, "processes": [1]},
            {**zone, "processes": []},
        ]
        for key in zone:
            item = copy.deepcopy(zone)
            del item[key]
            invalid.append(item)
        for item in invalid:
            history = {**self.fixture["history"], "designZones": [item]}
            output = self.project("ai_designer_turns", input_row(history))
            self.assertEqual(output, {"status": "unknown", "reason": "ZONE_PATH_PARSED_ZONE_SHAPE"})

    def test_no_silent_drop_binding_filter_or_twelve_truncation(self):
        history = copy.deepcopy(self.fixture["history"])
        history["editableAttributes"] = []  # Actual restore would filter; projection must preserve.
        history["allowedProcesses"] = ["not-in-zones"]
        history["designZones"] = [copy.deepcopy(self.fixture["parsed"][0]) for _ in range(13)]
        history["designZones"][-1]["geometry"]["center_x"] = -1
        output = self.project("ai_designer_turns", input_row(history))
        self.assertEqual(len(output["zones"]), 13)
        self.assertEqual(output["zones"][-1]["center_x"], -1)
        rules = {"design_zones": [None] * 13}
        self.assertEqual(
            self.project("product_templates", {"manufacturing_rules": rules})["zones"], [None] * 13
        )

    def test_resource_limits_are_cumulative_and_fixed_code(self):
        cases = [
            {"design_zones": [None] * 65},
            {"design_zones": [{"x": "x" * 32768} for _ in range(9)]},
            {"design_zones": [["x"] * 256 for _ in range(40)]},
        ]
        nested = []
        for _ in range(20):
            nested = [nested]
        cases.append({"design_zones": nested})
        for rules in cases:
            output = self.project("product_templates", {"manufacturing_rules": rules})
            self.assertEqual(output, {"status": "unknown", "reason": "ZONE_PATH_RESOURCE_LIMIT"})
        self.assertEqual(
            self.module.project_zones(
                "product_templates", {"manufacturing_rules": {"design_zones": ["é" * 32768] * 5}}
            )["status"],
            "unknown",
        )

    def test_non_json_cycles_nonfinite_and_custom_objects_closed(self):
        cyclic = []
        cyclic.append(cyclic)
        for value in (float("nan"), float("inf"), 2**60, object(), {1: "value"}, "\ud800", cyclic):
            output = self.module.project_zones(
                "product_templates", {"manufacturing_rules": {"design_zones": [value]}}
            )
            self.assertEqual(output["status"], "unknown")
            self.assertEqual(set(output), {"status", "reason"})

    def test_unrelated_guide_suggestions_remain_outside_zone_scope(self):
        row = input_row(self.fixture["guides"]["product_template"])
        row["input"]["styleOptions"] = [{"name": "fixture", "processes": ["烫金", "UV 打印"]}]
        row["input"]["compositionLimits"] = [
            {"position": "front", "maxWidthCm": 3, "maxHeightCm": 3}
        ]
        self.assertEqual(self.project("ai_designer_turns", row)["status"], "absent")


if __name__ == "__main__":
    unittest.main()
