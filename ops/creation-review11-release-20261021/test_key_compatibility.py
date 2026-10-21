"""Full retained long keys in runtime metadata; real pinned business contracts."""
import base64
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import types
import unittest
from unittest.mock import patch

TABLES = ('product_templates', 'ai_designer_turns', 'ai_designer_generations',
          'ai_generation_jobs', 'ai_agent_submissions', 'agent_runtime_tasks')
LONG_KEY = '合成记录字段' * 65
PRIVATE = 'PRIVATE_SYNTHETIC_KEY_FIXTURE_VALUE'
OLD_SHA = '3f5a557be430ecdf1da1e13e8635e62af91bef2c9e0b7f5532d6563ec12f0625'
V2_SHA = 'b5119dcc5e868deaa8212932dc3f6c031051a411d47afcc4dc61e6741a2d8ef7'


def composition(process='数码直喷'):
    return {
        'zone': {'kind': 'area', 'option': 'synthetic', 'view': 'front',
                 'center_x': 50, 'center_y': 50, 'max_width_cm': 1, 'max_height_cm': 1,
                 'px_per_cm': 20, 'processes': [process]},
        'photo': {'url': 'https://synthetic.invalid/private.png', 'sha256': 'a' * 64},
        'process': process, 'artwork': {'prompt': PRIVATE, 'background': 'white'},
    }


def runtime(process='数码直喷'):
    return {
        'task_id': 't', 'task_version': 3, 'workflow': 'creative_runtime_v3',
        'status': 'completed', 'result': {}, 'error': None,
        'created_at': '2026-10-21T00:00:00Z', 'updated_at': '2026-10-21T00:00:01Z',
        'context': {'task_id': 't', 'project_id': 'p', 'user_id': 'u',
                    'category': 'creative_production',
                    'input': {'creative': {'text': PRIVATE}, 'skip_presentation': True,
                              'image': {'composition': composition(process)}},
                    'intermediate_results': {}, 'status': 'completed', 'metadata': {},
                    'updated_at': '2026-10-21T00:00:01Z'},
    }


def runtime_rows():
    rows = []
    for process, field in (('数码直喷', 'metadata'), ('数码直喷', 'intermediate_results'),
                           ('UV 打印', 'intermediate_results')):
        item = runtime(process)
        item['context'][field] = {LONG_KEY: PRIVATE, **{f'field{i}': i for i in range(8)}}
        rows.append({'snapshot': item})
    item = runtime()
    item['context']['input']['image']['composition'][LONG_KEY] = PRIVATE
    rows.append({'snapshot': item})
    return rows


def snapshot(include_zones=False):
    result = {'format': 'ido-review11-process-snapshot-v1',
              'tables': {table: {'totalRows': 0, 'rows': []} for table in TABLES}}
    result['tables']['agent_runtime_tasks'] = {'totalRows': 4, 'rows': runtime_rows()}
    if include_zones:
        rows = []
        for process in ('数码直喷', 'UV 打印'):
            comp = composition(process)
            zone = comp['zone'] | {'photo': {'url': 'https://staging.fcztcx.com/public/SYNTHETIC_PRIVATE.png',
                                            'sha256': 'a' * 64}}
            rows.append({'manufacturing_rules': {'design_zones': [zone]}})
        result['tables']['product_templates'] = {'totalRows': 2, 'rows': rows}
    return result


def module(raw, name):
    value = types.ModuleType(name)
    exec(compile(raw, name, 'exec'), value.__dict__)
    return value


def old_aggregate():
    path = Path(os.environ.get('KEY_COMPAT_SEALED_V2', '/sealed.py'))
    raw = path.read_bytes()
    if len(raw) != 369797 or hashlib.sha256(raw).hexdigest() != V2_SHA:
        raise AssertionError('fixed v2 changed')
    entry = module(raw, 'key_compat_sealed_fixture')
    original = base64.b64decode(entry.PACK['files']['compatibility-process-scan.py']['data'], validate=True)
    if hashlib.sha256(original).hexdigest() != OLD_SHA:
        raise AssertionError('fixed old aggregator changed')
    return module(original, 'key_compat_old_aggregate')


def candidate(name):
    root = Path(os.environ.get('KEY_COMPAT_CANDIDATE', '/candidate'))
    path = root / (name + '.py')
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


class KeyCompatibilityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = old_aggregate()
        cls.new = candidate('compatibility-process-scan')
        cls.worker = candidate('process-scan-worker')

    def test_original_rejects_long_metadata_key(self):
        self.assertEqual(len(LONG_KEY), 390)
        self.assertEqual(len(LONG_KEY.encode()), 1170)
        with self.assertRaisesRegex(self.old.ScanRefused, 'INPUT_LIMIT'):
            self.old.copy_json(snapshot())

    def test_new_copy_retains_every_key_value_and_whole_snapshot_digest(self):
        data = snapshot(True)
        before = copy.deepcopy(data)
        copied, digest = self.new.copy_json(data)
        self.assertEqual(data, before)
        self.assertEqual(copied, before)
        self.assertIsNot(copied, data)
        encoded = json.dumps(before, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
        self.assertEqual(digest, hashlib.sha256(encoded).hexdigest())
        copied['tables']['agent_runtime_tasks']['rows'][0]['snapshot']['context']['metadata'][LONG_KEY] = 'changed'
        self.assertEqual(data, before)
        self.assertNotEqual(self.new.copy_json(copied)[1], digest)

    def test_real_worker_accepts_metadata_but_still_blocks_new_process_and_extra_composition_key(self):
        data = snapshot()
        before = copy.deepcopy(data)
        result = self.worker.scan(data, [])
        self.assertEqual(data, before)
        counts = result['tables']['agent_runtime_tasks']
        self.assertEqual((counts['rows'], counts['compatible'], counts['incompatible'], counts['unknown']), (4, 2, 1, 1))
        self.assertEqual(counts['valuesClassified'], 4)
        self.assertTrue(result['pythonModuleProvenanceVerified'])
        self.assertTrue(result['processBlockersPresent'])
        self.assertFalse(result['rolloutReady'])
        self.assertNotIn(PRIVATE, json.dumps(result))
        self.assertNotIn(LONG_KEY, json.dumps(result, ensure_ascii=False))
        self.assertEqual(result['snapshotSha256'], self.new.copy_json(data)[1])

    def test_business_schema_explicitly_rejects_extra_composition_key(self):
        old_schema, old_renderer = self.worker.contracts(self.worker.OLD)
        new_schema, _ = self.worker.contracts(self.worker.NEW)
        classify = self.worker.components()['rollback-composition-compatibility.py'].classify_composition
        value = composition()
        value[LONG_KEY] = PRIVATE
        result = classify(value, old_schema, new_schema, old_renderer)
        self.assertEqual(result, {'compatible': 0, 'incompatible': 0, 'unknown': 1,
                                  'reason': 'CANDIDATE_SCHEMA_REJECTED'})

    def test_ascii_key_exact_single_row_budget_and_one_over(self):
        self.assertEqual(self.new.MAX_KEY_BYTES, 1024 * 1024)
        value = {'k' * self.new.MAX_KEY_BYTES: None}
        self.assertEqual(self.new.copy_json(value)[0], value)
        with self.assertRaisesRegex(self.new.ScanRefused, 'INPUT_LIMIT'):
            self.new.copy_json({'k' * (self.new.MAX_KEY_BYTES + 1): None})

    def test_unicode_key_budget_counts_utf8_bytes(self):
        budget = self.new.MAX_KEY_BYTES
        key = '中' * (budget // 3) + 'x' * (budget % 3)
        self.assertEqual(len(key.encode()), budget)
        self.assertEqual(self.new.copy_json({key: None})[0], {key: None})
        with self.assertRaisesRegex(self.new.ScanRefused, 'INPUT_LIMIT'):
            self.new.copy_json({key + 'x': None})

    def test_key_scalar_total_still_refuses_before_whole_encoding(self):
        with patch.object(self.new, 'MAX_BYTES', 1024), patch.object(self.new.json, 'dumps', side_effect=AssertionError('MUST_NOT_ENCODE')):
            with self.assertRaisesRegex(self.new.ScanRefused, 'INPUT_LIMIT'):
                self.new.copy_json({'a' * 600: None, 'b' * 600: None})

    def test_escaped_key_still_obeys_final_serialized_budget(self):
        with patch.object(self.new, 'MAX_BYTES', 128):
            with self.assertRaisesRegex(self.new.ScanRefused, 'INPUT_LIMIT'):
                self.new.copy_json({'\n' * 60: 'v' * 8})

    def test_key_type_invalid_unicode_and_other_budgets_remain(self):
        for value in ({1: None}, {'\ud800': None}):
            with self.assertRaisesRegex(self.new.ScanRefused, 'NON_JSON'):
                self.new.copy_json(value)
        self.assertEqual((self.new.MAX_BYTES, self.new.MAX_ROWS, self.new.MAX_NODES,
                          self.new.MAX_DEPTH, self.new.MAX_VALUES),
                         (24 * 1024 * 1024, 5000, 200000, 48, 20000))


if __name__ == '__main__':
    unittest.main(verbosity=2)
