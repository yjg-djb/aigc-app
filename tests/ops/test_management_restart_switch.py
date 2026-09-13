import copy
import importlib.util
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/management' / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


switch = load('switch-restartable-baseline')
derive = load('derive-restartable-baseline')


class SwitchRecoveryTests(unittest.TestCase):
    def test_uncertain_start_and_later_failure_never_allow_second_apply(self):
        for stages in [['start-intent'], ['start-intent', 'repair-required'], ['start-intent', 'started', 'opened']]:
            with self.assertRaisesRegex(ValueError, 'ALREADY_ATTEMPTED_USE_FINISH'):
                switch.may_start({'events': [{'stage': stage} for stage in stages]})
        switch.may_start({'events': [{'stage': 'prepared'}, {'stage': 'stopping'}]})

    def test_foreign_deployment_and_historical_journal_edits_rejected(self):
        baseline = {'revision': 197, 'phase': 'opened', 'priorAudit': {'count': 10}}
        history_pin = switch.sha(switch.canonical(switch.history(baseline)))
        source_pin = switch.sha(switch.canonical(baseline))
        with patch.object(switch, 'SOURCE_PROGRESS', source_pin), patch.object(switch, 'SOURCE_HISTORY', history_pin):
            switch.validate_progress(baseline, 'delivery')
            resumed = {**baseline, 'revision': 199, 'phase': 'runtime-installed', switch.FIELD: {
                'deliverySha256': 'delivery', 'sourceProgressSha256': source_pin}}
            switch.validate_progress(resumed, 'delivery')
            with self.assertRaises(ValueError):
                switch.validate_progress(resumed, 'other-delivery')
            changed = copy.deepcopy(resumed)
            changed['priorAudit']['count'] = 0
            with self.assertRaises(ValueError):
                switch.validate_progress(changed, 'delivery')
            with self.assertRaises(ValueError):
                switch.validate_progress({**baseline, 'revision': 198}, 'delivery')


@unittest.skipUnless(os.environ.get('MANAGEMENT_RUNTIME_DERIVATION_TEST') == 'local-verified-v3', 'explicit local delivery required')
class RestartDerivationTests(unittest.TestCase):
    def read(self, name):
        return (ROOT / '.tmp/management-check/current-runtime-v3' / name).read_bytes()

    def test_only_launcher_reference_changes_and_service_data_configuration_stays_equal(self):
        result = derive.derive(self.read)
        before = json.loads(self.read(derive.TEMPLATE))
        after = json.loads(result[derive.TEMPLATE])
        normalized = json.loads(derive.canonical(after).replace(derive.AFTER.encode(), derive.BEFORE.encode()))
        normalized['launchers'] = before['launchers']
        self.assertEqual(normalized, before)
        for name in ('operations/api-start.mjs', f'release/{derive.ID}/api-start.mjs'):
            self.assertEqual(result[name].replace(derive.NEW_PROBE.encode(), derive.OLD_PROBE.encode()), self.read(name))
        manifest = json.loads(result['ai-deployment-manifest.json'])
        self.assertEqual(manifest['images'], json.loads(self.read('ai-deployment-manifest.json'))['images'])
        self.assertEqual(len(result), 43)
        for name, value in manifest['files'].items():
            self.assertEqual(value, derive.spec(result[name]))

    def test_tampered_parent_file_rejected(self):
        with self.assertRaises(ValueError):
            derive.derive(lambda name: self.read(name) + b' ' if name == 'operations/api-start.mjs' else self.read(name))


if __name__ == '__main__':
    unittest.main()
