"""Negative tests for the v2 history/metadata guards and Linux tar modes. No host execution."""
import copy
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.tmp/crowdfunding-release-20261110-v2'
spec = importlib.util.spec_from_file_location('v2_image', WORK / 'build-image-template.py')
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)
scope = json.loads(Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/crowdfunding-cover-release-20261110-v2/release-scope.json').read_bytes())
B.CHANGED_PATHS = sorted('/app/' + n.removeprefix('payload/') for n in scope['contextChanged'] if n.startswith('payload/'))


def prior():
    return [dict(status='api-hotfix-progress', phase='inputs-verified', contextFiles=130, parentLayers=3, failedLayers=4),
            dict(status='api-hotfix-progress', phase='image-built', layers=4, image='sha256:' + 'a' * 64),
            dict(status='api-hotfix-progress', phase='tree-compared', paths=12860, changedCount=9,
                 changedPaths=sorted(B.CHANGED_PATHS + ['/app/server/engines'])),
            dict(status='api-hotfix-image-failed', code='HOTFIX_TREE_SCOPE', servicesChanged=False, databaseWrites=0, mobileBuilds=0)]


def packed(rows): return ('\n'.join(json.dumps(r) for r in rows) + '\n').encode()


class ImageGuardTests(unittest.TestCase):
    def test_prior_attempt_recognizes_only_observed_failure_shape(self):
        self.assertEqual(B.prior_rows(packed(prior())), 'sha256:' + 'a' * 64)
        variants = []
        rows = prior(); rows[-1]['code'] = 'UNEXPECTED_FAILURE'; variants.append(rows)
        rows = prior(); rows[2]['changedPaths'].append('/app/unrelated'); variants.append(rows)
        rows = prior(); rows[-1]['servicesChanged'] = True; variants.append(rows)
        rows = prior(); rows[0]['parentLayers'] = 2; variants.append(rows)
        variants.extend([prior()[:-1], prior() + [prior()[-1]]])
        for rows in variants:
            with self.subTest(rows=rows), self.assertRaises(ValueError): B.prior_rows(packed(rows))

    def test_live_metadata_cannot_be_relaxed(self):
        with patch.object(B, 'run_node', return_value=json.dumps(B.EXPECTED_METADATA).encode()) as run:
            self.assertEqual(B.verify_metadata('fixture'), B.EXPECTED_METADATA)
            self.assertEqual(run.call_args.args[1][:2], ['--input-type=module', '-e'])
        for key, value in [('mode', '755'), ('uid', 0), ('gid', 0), ('kind', 'file')]:
            changed = copy.deepcopy(B.EXPECTED_METADATA); changed[0][key] = value
            with self.subTest(key=key), patch.object(B, 'run_node', return_value=json.dumps(changed).encode()), self.assertRaisesRegex(ValueError, '^HOTFIX_ENGINE_METADATA_CHANGED$'):
                B.verify_metadata('fixture')

    def test_tar_permissions_and_bytes_match_server(self):
        context = WORK / 'selective-context'
        with tarfile.open(fileobj=io.BytesIO(B.context_tar(context)), mode='r:') as archive:
            members = archive.getmembers()
            self.assertEqual(archive.getmember('payload/server/engines').mode, 0o700)
            self.assertEqual(archive.getmember('payload/server/engines/product-photo-oss-storage.ts').mode, 0o400)
            for item in members:
                if item.isdir(): self.assertEqual(item.mode, 0o700)
                else:
                    self.assertTrue(item.isfile()); self.assertEqual(item.mode, 0o400)
                    self.assertEqual(archive.extractfile(item).read(), (context / item.name).read_bytes())

    def test_receipt_or_changed_v1_script_refuses_before_docker(self):
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / 'receipt.json').write_text('{}')
            with patch.object(B, 'PREVIOUS_FOLDER', folder), patch.object(B, 'image') as image:
                with self.assertRaisesRegex(ValueError, '^HOTFIX_PREVIOUS_RECEIPT_PRESENT$'): B.verify_previous_attempt()
                image.assert_not_called()
        with patch.object(B, 'prior_file', return_value=b'changed script'), patch.object(B, 'image') as image:
            with self.assertRaisesRegex(ValueError, '^HOTFIX_PREVIOUS_SCRIPT_CHANGED$'): B.verify_previous_attempt()
            image.assert_not_called()


if __name__ == '__main__': unittest.main()
