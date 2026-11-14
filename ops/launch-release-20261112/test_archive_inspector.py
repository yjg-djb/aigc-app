"""Synthetic archive regressions; not evidence about the 167-layer host image."""
import copy
import gzip
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import unittest

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('archive_subject', HERE/'archive_inspector.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
SECRET = 'CONFIG_AND_FILE_VALUE_MUST_NOT_ESCAPE'
OCI_INDEX = 'application/vnd.oci.image.index.v1+json'
OCI_MANIFEST = 'application/vnd.oci.image.manifest.v1+json'
OCI_CONFIG = 'application/vnd.oci.image.config.v1+json'
OCI_GZIP = 'application/vnd.oci.image.layer.v1.tar+gzip'


def tar(entries):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode='w', format=tarfile.PAX_FORMAT) as stream:
        for item in entries:
            name, body = item[:2]
            options = item[2] if len(item) > 2 else {}
            info = tarfile.TarInfo(name)
            info.mode, info.uid, info.gid, info.mtime = 0o644, 1000, 1000, 1
            info.size = len(body)
            for key, value in options.items():
                setattr(info, key, value)
            stream.addfile(info, io.BytesIO(body))
    return output.getvalue()


def fixture(layers=None, root='index', media=None, compressed=None, mutate_manifest=None, duplicate_json=False, escaped=True):
    layers = layers or [tar([('data', SECRET.encode())])]
    runtime = {'Env': ['SECRET='+SECRET], 'Cmd': [SECRET], 'WorkingDir': '/app', 'User': '1000:1000'}
    if escaped is not None:
        runtime['ArgsEscaped'] = escaped
    config = dict(architecture='amd64', os='linux', config=runtime,
                  rootfs={'type': 'layers', 'diff_ids': ['sha256:'+M.sha(x) for x in layers]})
    config_raw = M.canonical(config)
    if duplicate_json:
        config_raw = config_raw.replace(b'{', b'{"architecture":"amd64",', 1)
    config_name = 'blobs/sha256/'+M.sha(config_raw)
    blobs = {config_name: config_raw}
    descriptors = []
    for index, layer in enumerate(layers):
        data = compressed[index] if compressed is not None else gzip.compress(layer, mtime=0)
        desc = dict(mediaType=media or OCI_GZIP, digest='sha256:'+M.sha(data), size=len(data))
        descriptors.append(desc)
        blobs['blobs/sha256/'+M.sha(data)] = data
    manifest = dict(schemaVersion=2, mediaType=OCI_MANIFEST,
                    config=dict(mediaType=OCI_CONFIG, digest='sha256:'+M.sha(config_raw), size=len(config_raw)), layers=descriptors)
    if mutate_manifest:
        mutate_manifest(manifest)
    manifest_raw = M.canonical(manifest)
    manifest_desc = dict(mediaType=OCI_MANIFEST, digest='sha256:'+M.sha(manifest_raw), size=len(manifest_raw),
                         platform={'os': 'linux', 'architecture': 'amd64'})
    blobs['blobs/sha256/'+M.sha(manifest_raw)] = manifest_raw
    if root == 'index':
        index_raw = M.canonical(dict(schemaVersion=2, mediaType=OCI_INDEX, manifests=[manifest_desc]))
        root_desc = dict(mediaType=OCI_INDEX, digest='sha256:'+M.sha(index_raw), size=len(index_raw))
        blobs['blobs/sha256/'+M.sha(index_raw)] = index_raw
    else:
        root_desc = manifest_desc
    files = {'oci-layout': M.canonical({'imageLayoutVersion': '1.0.0'}),
             'index.json': M.canonical(dict(schemaVersion=2, mediaType=OCI_INDEX, manifests=[root_desc])),
             'manifest.json': M.canonical([{'Config': config_name, 'RepoTags': [], 'Layers': ['blobs/sha256/'+d['digest'][7:] for d in descriptors]}]), **blobs}
    binding = dict(imageId=root_desc['digest'], os='linux', architecture='amd64', diffIds=config['rootfs']['diff_ids'],
                   configSha256=M.sha(M.canonical(runtime)), argsEscaped={'present': escaped is not None})
    if escaped is not None:
        binding['argsEscaped']['value'] = escaped
    return files, binding


def inspect(files, binding, **kwargs):
    return M.inspect_archive(io.BytesIO(tar(list(files.items()))), binding, **kwargs)


class ArchiveTests(unittest.TestCase):
    def clean(self, report):
        self.assertNotIn(SECRET, json.dumps(report))
        for key in ('fullFilesystemEquivalenceVerified', 'dependencyFilesVerified', 'flattenReady',
                    'buildReady', 'deploymentReady', 'imageLoaded', 'serverImageEquivalenceVerified', 'hostArchiveVerified'):
            self.assertIs(report[key], False)
        for key in ('containersCreated', 'filesExtracted', 'parserFilesWritten'):
            self.assertEqual(report[key], 0)
        return report

    def test_index_id_is_not_confused_with_config_digest(self):
        files, binding = fixture()
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['status'], 'archive-inventory-verified')
        self.assertEqual(value['daemonIdKind'], 'index')
        self.assertNotEqual(value['daemonImageId'], value['configDigest'])
        self.assertTrue(value['allDiffIdsVerified'])
        self.assertTrue(value['descriptorChainVerified'])
        self.assertEqual(value['argsEscaped'], {'present': True, 'value': True})

    def test_manifest_root_and_absent_args_escaped_are_preserved(self):
        files, binding = fixture(root='manifest', escaped=None)
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['daemonIdKind'], 'manifest')
        self.assertEqual(value['argsEscaped'], {'present': False})
        self.assertEqual(value['status'], 'archive-inventory-verified')

    def test_classic_config_identity_and_uncompressed_layer(self):
        layer = tar([('file', b'value')])
        runtime = {'ArgsEscaped': True, 'Env': [SECRET]}
        config = M.canonical(dict(os='linux', architecture='amd64', config=runtime,
                                  rootfs={'type': 'layers', 'diff_ids': ['sha256:'+M.sha(layer)]}))
        name = M.sha(config)+'.json'
        files = {name: config, 'layer/layer.tar': layer,
                 'manifest.json': M.canonical([{'Config': name, 'Layers': ['layer/layer.tar'], 'RepoTags': []}])}
        binding = dict(imageId='sha256:'+M.sha(config), os='linux', architecture='amd64', diffIds=['sha256:'+M.sha(layer)],
                       configSha256=M.sha(M.canonical(runtime)), argsEscaped={'present': True, 'value': True})
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['status'], 'archive-inventory-verified')
        self.assertEqual(value['daemonIdKind'], 'config')
        self.assertEqual(value['daemonImageId'], value['configDigest'])

    def test_blob_tampering_refuses_content_addressing(self):
        files, binding = fixture()
        name = next(n for n in files if n.startswith('blobs/sha256/'))
        files[name] += b'changed'
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['code'], 'ARCHIVE_BLOB_DIGEST_MISMATCH')
        self.assertEqual(value['reasonCategory'], 'integrity')

    def test_descriptor_size_and_digest_are_checked(self):
        for field, changed in (('size', 999999), ('digest', 'sha256:'+'0'*64)):
            files, binding = fixture(mutate_manifest=lambda m: m['layers'][0].update({field: changed}))
            value = self.clean(inspect(files, binding))
            self.assertEqual(value['code'], 'ARCHIVE_DESCRIPTOR_BINDING')

    def test_fixed_daemon_root_and_diffid_order_cannot_be_substituted(self):
        layers = [tar([('a', b'a')]), tar([('b', b'b')])]
        files, binding = fixture(layers)
        wrong = copy.deepcopy(binding)
        wrong['imageId'] = 'sha256:'+'0'*64
        self.assertEqual(inspect(files, wrong)['code'], 'ARCHIVE_DAEMON_ID_NOT_UNIQUE_ROOT')
        wrong = copy.deepcopy(binding)
        wrong['diffIds'].reverse()
        self.assertEqual(inspect(files, wrong)['code'], 'ARCHIVE_DIFFID_ORDER_BINDING')

    def test_config_values_and_args_escaped_are_not_silently_normalized(self):
        files, binding = fixture()
        wrong = copy.deepcopy(binding)
        wrong['configSha256'] = '0'*64
        self.assertEqual(inspect(files, wrong)['code'], 'ARCHIVE_CONFIG_INSPECT_MISMATCH')
        wrong = copy.deepcopy(binding)
        wrong['argsEscaped'] = {'present': False}
        self.assertEqual(inspect(files, wrong)['code'], 'ARCHIVE_ARGS_ESCAPED_MISMATCH')
        wrong['argsEscaped'] = {'present': True, 'value': 1}
        self.assertEqual(inspect(files, wrong)['code'], 'ARCHIVE_BINDING_CONFIG')

    def test_duplicate_json_keys_and_compatibility_manifest_mismatch_refuse(self):
        files, binding = fixture(duplicate_json=True)
        self.assertEqual(inspect(files, binding)['code'], 'ARCHIVE_JSON_DUPLICATE')
        files, binding = fixture()
        compatibility = json.loads(files['manifest.json'])
        compatibility[0]['Layers'] = []
        files['manifest.json'] = M.canonical(compatibility)
        self.assertEqual(inspect(files, binding)['code'], 'ARCHIVE_COMPATIBILITY_BINDING')

    def test_unknown_compression_keeps_blob_facts_without_diffid_claim(self):
        files, binding = fixture(media='application/vnd.oci.image.layer.v1.tar+zstd')
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['status'], 'archive-features-unsupported')
        self.assertTrue(value['outerBlobDigestsVerified'])
        self.assertTrue(value['configInspectDigestVerified'])
        self.assertFalse(value['allDiffIdsVerified'])
        self.assertFalse(value['layers'][0]['tarScanComplete'])

    def test_whiteout_opaque_symlink_and_hardlink_are_counted_not_applied(self):
        layer = tar([('dir/', b'', {'type': tarfile.DIRTYPE}), ('dir/file', b'content'),
                     ('dir/hard', b'', {'type': tarfile.LNKTYPE, 'linkname': 'dir/file'}),
                     ('dir/symbol', b'', {'type': tarfile.SYMTYPE, 'linkname': '/'+SECRET}),
                     ('dir/.wh.removed', b''), ('dir/.wh..wh..opq', b'')])
        files, binding = fixture([layer])
        value = self.clean(inspect(files, binding))
        self.assertTrue(value['allDiffIdsVerified'])
        self.assertEqual(value['layers'][0]['features']['whiteout'], 1)
        self.assertEqual(value['layers'][0]['features']['opaque-whiteout'], 1)
        self.assertEqual(value['layers'][0]['features']['hardlink'], 1)
        self.assertFalse(value['flattenReady'])

    def test_layer_duplicates_are_explicit_unsupported_not_digest_failure(self):
        files, binding = fixture([tar([('same', b'first'), ('same', b'second')])])
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['status'], 'archive-features-unsupported')
        self.assertTrue(value['allDiffIdsVerified'])
        self.assertIn('duplicate-layer-path', value['unsupportedFeatures'])

    def test_xattrs_special_nodes_and_link_ancestry_are_visible_features(self):
        layer = tar([('x', b'x', {'pax_headers': {'SCHILY.xattr.user.private': SECRET}}),
                     ('fifo', b'', {'type': tarfile.FIFOTYPE}),
                     ('s', b'', {'type': tarfile.SYMTYPE, 'linkname': '/elsewhere'}), ('s/child', b'c'),
                     ('h', b'', {'type': tarfile.LNKTYPE, 'linkname': '../outside'})])
        files, binding = fixture([layer])
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['status'], 'archive-features-unsupported')
        self.assertTrue(value['allDiffIdsVerified'])
        for name in ('pax-xattr', 'special-node', 'member-below-link', 'hardlink-outside-root'):
            self.assertIn(name, value['unsupportedFeatures'])

    def test_pax_long_paths_are_bounded_and_scanned(self):
        name = 'long/'+'x'*150
        files, binding = fixture([tar([(name, b'x', {'pax_headers': {'mtime': '1.123456789'}})])])
        value = self.clean(inspect(files, binding))
        self.assertTrue(value['allLayerTarScansComplete'])
        self.assertGreater(value['layers'][0]['features']['pax-standard'], 0)

    def test_outer_duplicates_links_and_path_traversal_fail_closed(self):
        files, binding = fixture()
        for extra, code in ((('index.json', files['index.json']), 'ARCHIVE_OUTER_DUPLICATE_PATH'),
                            (('link', b'', {'type': tarfile.SYMTYPE, 'linkname': '/etc/passwd'}), 'ARCHIVE_OUTER_LINK_OR_SPECIAL'),
                            (('../escape', b'x'), 'ARCHIVE_PATH_UNSAFE')):
            value = self.clean(M.inspect_archive(io.BytesIO(tar([*files.items(), extra])), binding))
            self.assertEqual(value['code'], code)
            self.assertEqual(value['reasonCategory'], 'archive-shape')

    def test_truncation_bad_headers_and_trailing_data_are_rejected(self):
        files, binding = fixture()
        archive = tar(list(files.items()))
        for bad in (archive[:100], b'bad'+archive[3:], archive+SECRET.encode()):
            self.assertEqual(self.clean(M.inspect_archive(io.BytesIO(bad), binding))['status'], 'archive-refused')

    def test_gzip_multimember_is_decoded_and_trailing_garbage_refused(self):
        layer = tar([('file', b'data')])
        compressed = gzip.compress(layer[:1000], mtime=0)+gzip.compress(layer[1000:], mtime=0)
        files, binding = fixture([layer], compressed=[compressed])
        self.assertTrue(inspect(files, binding)['allDiffIdsVerified'])
        files, binding = fixture([layer], compressed=[compressed+b'garbage'])
        self.assertEqual(inspect(files, binding)['code'], 'ARCHIVE_LAYER_COMPRESSION_INVALID')

    def test_gzip_crc_damage_and_truncation_are_not_unsupported_features(self):
        layer = tar([('file', b'data')])
        compressed = gzip.compress(layer, mtime=0)
        bad_crc = bytearray(compressed)
        bad_crc[-8] ^= 1
        for body in (bytes(bad_crc), compressed[:-4]):
            files, binding = fixture([layer], compressed=[body])
            value = self.clean(inspect(files, binding))
            self.assertEqual(value['status'], 'archive-refused')
            self.assertEqual(value['code'], 'ARCHIVE_LAYER_COMPRESSION_INVALID')
            self.assertFalse(value['allDiffIdsVerified'])

    def test_valid_non_utf8_header_is_unsupported_encoding(self):
        info = tarfile.TarInfo('name')
        info.size = 0
        header = bytearray(info.tobuf())
        header[:4] = b'\xffame'
        header[148:156] = b' '*8
        header[148:156] = ('%06o\0 ' % sum(header)).encode()
        layer = bytes(header)+b'\0'*1024
        files, binding = fixture([layer])
        value = self.clean(inspect(files, binding))
        self.assertEqual(value['status'], 'archive-features-unsupported')
        self.assertTrue(value['allDiffIdsVerified'])
        self.assertFalse(value['allLayerTarScansComplete'])
        self.assertIn('ARCHIVE_TAR_NAME_ENCODING_UNSUPPORTED', value['unsupportedFeatures'])

    def test_zero_padding_expansion_is_resource_refusal(self):
        files, binding = fixture([tar([])+b'\0'*100000])
        value = self.clean(inspect(files, binding, limits={'expandedBytes': 20000}))
        self.assertEqual(value['code'], 'ARCHIVE_EXPANSION_LIMIT')
        self.assertEqual(value['reasonCategory'], 'resource')

    def test_expansion_member_json_extension_and_archive_limits(self):
        files, binding = fixture([tar([('large', b'x'*100000)])])
        for limits, code in (({'expandedBytes': 1024}, 'ARCHIVE_MEMBER_SIZE_LIMIT'),
                             ({'archiveBytes': 100}, 'ARCHIVE_SIZE_LIMIT'),
                             ({'jsonBytes': 10}, 'ARCHIVE_JSON_LIMIT'),
                             ({'outerMembers': 1}, 'ARCHIVE_HEADER_LIMIT')):
            value = self.clean(inspect(files, binding, limits=limits))
            self.assertEqual(value['code'], code)
            self.assertEqual(value['reasonCategory'], 'resource')
        info = tarfile.TarInfo('pax')
        info.type, info.size = tarfile.XHDTYPE, 999999
        bad_layer = info.tobuf()+b'\0'*1024
        files, binding = fixture([bad_layer])
        self.assertEqual(inspect(files, binding)['code'], 'ARCHIVE_EXTENSION_LIMIT')

    def test_cancellation_and_time_budget_are_fixed_resource_refusals(self):
        files, binding = fixture()
        value = self.clean(inspect(files, binding, cancelled=lambda: True))
        self.assertEqual(value['code'], 'ARCHIVE_CANCELLED')
        old = M.time.monotonic
        readings = iter((0, 1000, 1000))
        try:
            M.time.monotonic = lambda: next(readings, 1000)
            value = inspect(files, binding, limits={'seconds': 1})
        finally:
            M.time.monotonic = old
        self.assertEqual(value['code'], 'ARCHIVE_TIME_LIMIT')

    def test_all_source_reads_are_bounded(self):
        files, binding = fixture([tar([('content', b'x'*300000)])])
        class Checked(io.BytesIO):
            def read(self, count=-1):
                if not 0 <= count <= M.CHUNK:
                    raise AssertionError('UNBOUNDED_SOURCE_READ')
                return super().read(count)
        value = self.clean(M.inspect_archive(Checked(tar(list(files.items()))), binding))
        self.assertEqual(value['status'], 'archive-inventory-verified')

    def test_large_gzip_style_requests_return_bounded_short_reads(self):
        source = io.BytesIO(b'x'*(3*M.CHUNK))
        stream = M.Slice(source, 0, 3*M.CHUNK, M.Budget())
        self.assertEqual(len(stream.read(131072)), M.CHUNK)
        self.assertEqual(stream.position, M.CHUNK)
        with self.assertRaisesRegex(M.Refused, 'ARCHIVE_UNBOUNDED_READ'):
            stream.read(-1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
