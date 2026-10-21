"""Synthetic generation shapes; fixed projector only, never server or worker I/O."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import reason_summary as M

OPS = Path(os.environ.get('REASON_TEST_OPS', r'C:/Users/pp/Documents/Codex/ido-claude-full-20261013/ops/creation-review11-release-20261021'))
SOURCE = (OPS / 'compatibility-composition-paths.py').read_bytes()
ORIGINAL = {}
exec(compile(SOURCE, 'unmodified-fixture-projector', 'exec'), ORIGINAL)
PRIVATE = 'PRIVATE_UNKNOWN_KEY_VALUE_MUST_NOT_APPEAR'


def row():
    return {'snapshot': {
        'template': {}, 'attributes': {}, 'design': {}, 'referenceCatalog': None,
        'referenceMaterialIds': [], 'command': {
            'id': 'g', 'agent': 'creative', 'projectId': 'p', 'expectedPriceVersion': 'v1',
            'fingerprint': 'a' * 64,
            'input': {'creative_agent': {
                'project_id': 'p', 'idempotency_key': 'i', 'creative': {'text': PRIVATE},
                'image': {'composition': {'process': '数码直喷'}}},
                'designer_origin': {'safe': PRIVATE}},
        },
    }}


def changed(path, replacement=None, remove=False):
    result = row()
    target = result
    for key in path[:-1]:
        target = target[key]
    if remove:
        del target[path[-1]]
    else:
        target[path[-1]] = replacement
    return result


def snapshot(rows):
    value = {'format': 'ido-review11-process-snapshot-v1',
             'tables': {table: {'totalRows': 0, 'rows': []} for table in M.TABLES}}
    value['tables'][M.TABLE] = {'totalRows': len(rows), 'rows': rows}
    return value


def report(value, classifier_unknown=0):
    counts = {'rows': 0, 'compatible': 0, 'incompatible': 0, 'unknown': 0, 'absent': 0, 'valuesClassified': 0}
    for item in value['tables'][M.TABLE]['rows']:
        projected = ORIGINAL['project_compositions'](M.TABLE, item)
        counts['rows'] += 1
        if projected['status'] == 'present':
            counts['compatible'] += 1
            counts['valuesClassified'] += len(projected['compositions'])
        else:
            counts[projected['status']] += 1
    counts['compatible'] -= classifier_unknown
    counts['unknown'] += classifier_unknown
    return {'snapshotSha256': hashlib.sha256(M.canonical(value)).hexdigest(), 'tables': {M.TABLE: counts}}


class ReasonSummaryTests(unittest.TestCase):
    def summarize(self, rows, classifier_unknown=0):
        value = snapshot(rows)
        verdict = report(value, classifier_unknown)
        before = copy.deepcopy((value, verdict))
        result = M.summarize(value, verdict, SOURCE)
        self.assertEqual((value, verdict), before)
        self.assertNotIn(PRIVATE, json.dumps(result))
        self.assertFalse(result['rawValuesEmitted'])
        self.assertFalse(result['rolloutReady'])
        self.assertTrue(result['snapshotUnchanged'])
        self.assertEqual(sum(result['unknownReasonCounts'].values()), result['unknown'])
        self.assertEqual(sum(item['rows'] for item in result['failureSites']), result['unknown'])
        self.assertEqual(result['snapshotSha256'], verdict['snapshotSha256'])
        return result

    def test_empty_and_present_have_no_unknown_diagnostic(self):
        for rows in ([], [row()]):
            result = self.summarize(rows)
            self.assertEqual(result['rows'], len(rows))
            self.assertEqual(result['present'], len(rows))
            self.assertEqual(result['unknown'], 0)
            self.assertEqual(result['failureSites'], [])

    def test_missing_snapshot_command_reports_only_fixed_expected_name(self):
        result = self.summarize([changed(('snapshot', 'command'), remove=True)])
        self.assertEqual(result['missingExpectedFields'], [{'site': 'SNAPSHOT_REQUIRED', 'field': 'command', 'rows': 1}])
        failure = result['failureSites'][0]
        self.assertEqual((failure['reason'], failure['site'], failure['condition']), ('ROOT_SHAPE', 'SNAPSHOT_REQUIRED', 'REQUIRED_FIELDS'))
        self.assertEqual(failure['callChain'][0], {'function': 'obj', 'line': 87})
        self.assertEqual(failure['callChain'][1], {'function': 'designer', 'line': 163})

    def test_secret_extra_keys_emit_counts_only(self):
        extra = changed(('snapshot', PRIVATE), {PRIVATE: PRIVATE})
        extra['snapshot'][PRIVATE + '2'] = PRIVATE
        result = self.summarize([extra, extra])
        self.assertEqual(result['extraFieldCounts'], [{'site': 'SNAPSHOT_ALLOWED', 'rows': 2, 'totalExtraFields': 4, 'maximumExtraFields': 2}])
        self.assertEqual(result['failureSites'][0]['rows'], 2)

    def test_wrong_agent_is_a_binding_requirement_not_snapshot_shape(self):
        result = self.summarize([changed(('snapshot', 'command', 'agent'), PRIVATE)])
        self.assertEqual(result['unknownReasonCounts'], {'AGENT_BINDING': 1})
        self.assertEqual(result['failureSites'][0]['site'], 'COMMAND_AGENT')
        self.assertEqual(result['failureSites'][0]['callChain'][0], {'function': 'designer', 'line': 184})

    def test_nested_image_shape_and_private_extra_have_specific_sites(self):
        root = ('snapshot', 'command', 'input', 'creative_agent')
        result = self.summarize([changed((*root, 'image'), []), changed((*root, 'image', PRIVATE), PRIVATE)])
        self.assertEqual(result['unknownReasonCounts'], {'ROOT_SHAPE': 2})
        self.assertEqual({item['condition'] for item in result['failureSites']}, {'OBJECT_TYPE', 'ALLOWED_FIELDS'})
        self.assertEqual({item['site'] for item in result['failureSites']}, {'IMAGE'})
        self.assertEqual(result['extraFieldCounts'], [{'site': 'IMAGE', 'rows': 1, 'totalExtraFields': 1, 'maximumExtraFields': 1}])

    def test_missing_image_is_known_absent_and_classifier_unknown_is_separate(self):
        absent = changed(('snapshot', 'command', 'input', 'creative_agent', 'image'), remove=True)
        missing = changed(('snapshot', 'command'), remove=True)
        result = self.summarize([row(), absent, missing], classifier_unknown=1)
        self.assertEqual((result['rows'], result['present'], result['absent'], result['unknown'], result['valuesClassified'], result['classifierUnknownRows']), (3, 1, 1, 1, 1, 1))

    def test_all_static_root_shape_sites_preserve_original_verdicts(self):
        root = ('snapshot', 'command', 'input', 'creative_agent')
        changes = [
            ((PRIVATE,), PRIVATE), (('snapshot',), None),
            (('snapshot', 'template'), []), (('snapshot', 'referenceCatalog'), []),
            (('snapshot', 'referenceMaterialIds'), None), (('snapshot', 'command'), None),
            (('snapshot', 'command'), {}), (('snapshot', 'command', PRIVATE), PRIVATE),
            (('snapshot', 'command', 'input'), []), (('snapshot', 'command', 'input'), {}),
            (('snapshot', 'command', 'input', PRIVATE), PRIVATE),
            (('snapshot', 'command', 'input', 'designer_origin'), []),
            (root, []), ((*root, PRIVATE), PRIVATE), ((*root, 'creative'), []),
            ((*root, 'creative'), {}), ((*root, 'project_id'), None),
            ((*root, 'skip_presentation'), PRIVATE), ((*root, 'presentation'), []),
            ((*root, 'image', 'composition'), []),
        ]
        for path, value in changes:
            with self.subTest(path=path[:-1]):
                result = self.summarize([changed(path, value)])
                self.assertEqual(result['unknown'], 1)
                self.assertNotEqual(result['failureSites'][0]['site'], 'UNTRACED_SOURCE_EXCEPTION')

    def test_missing_production_fields_are_fixed_whitelist_only(self):
        root = ('snapshot', 'command', 'input', 'creative_agent')
        item = changed((*root, 'creative'), remove=True)
        result = self.summarize([item])
        self.assertEqual(result['missingExpectedFields'], [{'site': 'PRODUCTION', 'field': 'creative', 'rows': 1}])

    def test_other_table_content_is_not_projected_but_still_digest_bound(self):
        value = snapshot([row()])
        value['tables']['agent_runtime_tasks'] = {'totalRows': 1, 'rows': [{PRIVATE: PRIVATE}]}
        verdict = report(value)
        result = M.summarize(value, verdict, SOURCE)
        self.assertEqual(result['rows'], 1)
        self.assertNotIn(PRIVATE, json.dumps(result))
        value['tables']['agent_runtime_tasks']['rows'][0][PRIVATE] += 'changed'
        with self.assertRaisesRegex(M.SummaryRefused, 'REPORT_DIGEST'):
            M.summarize(value, verdict, SOURCE)

    def test_original_counts_cannot_be_reclassified_or_underaccounted(self):
        value = snapshot([changed(('snapshot', 'command'), remove=True), row()])
        good = report(value)
        edits = [lambda c: c.update(valuesClassified=0),
                 lambda c: c.update(unknown=0, compatible=2),
                 lambda c: c.update(absent=1, compatible=0),
                 lambda c: c.update(rows=True), lambda c: c.update(rows=3)]
        for edit in edits:
            bad = copy.deepcopy(good)
            edit(bad['tables'][M.TABLE])
            with self.assertRaises(M.SummaryRefused):
                M.summarize(value, bad, SOURCE)

    def test_changed_source_is_refused_before_execution(self):
        value = snapshot([row()])
        with self.assertRaisesRegex(M.SummaryRefused, 'SOURCE_PIN'):
            M.summarize(value, report(value), SOURCE[:-1] + b'!')

    def test_bounded_output_histograms_count_rows_without_per_row_details(self):
        item = changed(('snapshot', 'command'), remove=True)
        result = self.summarize([copy.deepcopy(item) for _ in range(500)])
        self.assertEqual(result['unknown'], 500)
        self.assertEqual(len(result['failureSites']), 1)
        self.assertEqual(result['failureSites'][0]['rows'], 500)
        self.assertLess(len(json.dumps(result).encode()), 4096)

    def test_node_limit_with_deep_alternating_recursion_retains_fixed_sites(self):
        value = [None] * 50001
        for index in range(34):
            value = {'nested': value} if index % 2 == 0 else [value]
        item = changed(('snapshot', 'template'), {'nested': value})
        result = self.summarize([item])
        self.assertEqual(result['unknownReasonCounts'], {'INPUT_LIMIT': 1})
        site = result['failureSites'][0]
        self.assertEqual(site['site'], 'INPUT_NODES_OR_DEPTH')
        self.assertEqual(site['callChain'][0], {'function': 'bounded.visit', 'line': 63})
        self.assertEqual(site['callChain'][-1]['function'], 'project_compositions')
        self.assertLess(len(site['callChain']), 10)
        self.assertTrue(result['callChainsCollapseRepeatedRecursiveSites'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
