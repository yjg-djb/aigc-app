"""Independent trust-boundary regressions; local/synthetic, never host evidence."""
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('archive_fixture_peer', HERE/'test_archive_inspector.py')
F = importlib.util.module_from_spec(spec)
spec.loader.exec_module(F)
M = F.M


class IndependentArchiveTests(unittest.TestCase):
    def test_blob_integrity_does_not_replace_uncompressed_diffid(self):
        original = F.tar([('original', b'one')])
        changed = F.tar([('changed', b'two')])
        files, binding = F.fixture([original], compressed=[gzip.compress(changed, mtime=0)])
        value = F.inspect(files, binding)
        self.assertEqual(value['code'], 'ARCHIVE_LAYER_DIFFID_MISMATCH')
        self.assertTrue(value['outerBlobDigestsVerified'])
        self.assertFalse(value['allDiffIdsVerified'])
        self.assertFalse(value['flattenReady'])

    def test_total_expansion_is_bounded_across_layers(self):
        layers = [F.tar([('one', b'a'*8000)]), F.tar([('two', b'b'*8000)])]
        files, binding = F.fixture(layers)
        value = F.inspect(files, binding, limits={'expandedBytes':15000})
        self.assertEqual(value['code'], 'ARCHIVE_EXPANSION_LIMIT')
        self.assertEqual(value['reasonCategory'], 'resource')
        self.assertFalse(value['allDiffIdsVerified'])

    def test_archive_fd_metadata_change_is_detected_after_parse(self):
        files, binding = F.fixture()
        archive = F.tar(list(files.items()))
        with tempfile.TemporaryDirectory(prefix='ido-archive-peer-') as folder:
            target = Path(folder) / 'fixture.tar'
            with target.open('w+b') as stream:
                stream.write(archive)
                stream.flush()
                before = os.fstat(stream.fileno())
                calls = 0
                def changed():
                    nonlocal calls
                    calls += 1
                    if calls == 2:
                        os.utime(target, ns=(before.st_atime_ns, before.st_mtime_ns+1000000))
                    return False
                value = M.inspect_archive(stream, binding, cancelled=changed)
        self.assertEqual(value['code'], 'ARCHIVE_FILE_CHANGED')
        self.assertEqual(value['status'], 'archive-refused')
        self.assertFalse(value['hostArchiveVerified'])

    def test_layer_order_replaced_in_manifest_is_not_accepted(self):
        layers = [F.tar([('one', b'one')]), F.tar([('two', b'two')])]
        files, binding = F.fixture(layers, compressed=[gzip.compress(layers[1]),gzip.compress(layers[0])])
        value = F.inspect(files, binding)
        self.assertEqual(value['code'], 'ARCHIVE_LAYER_DIFFID_MISMATCH')
        self.assertTrue(value['orderedDiffIdsBound'])
        self.assertFalse(value['allDiffIdsVerified'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
