"""Local bounded reconstruction regressions. No daemon or network calls."""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import tarfile
import tempfile
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
def module(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
M=module('flatten_image');F=module('test_archive_tree')
SECRET='FLAT_TEST_CONFIG_SECRET_MUST_NOT_ESCAPE'

def archive(layers,runtime=None):
    raw_layers=[F.F.tar(rows) for rows in layers]
    runtime=runtime if runtime is not None else {'User':'1000:1000','Env':['PRIVATE='+SECRET],'Cmd':['app'],'ArgsEscaped':True}
    config=dict(os='linux',architecture='amd64',created='2026-11-14T00:00:00Z',author='local-fixture',
                config=copy.deepcopy(runtime),history=[{'created_by':'old source history'}],
                rootfs={'type':'layers','diff_ids':['sha256:'+M.A.sha(x) for x in raw_layers]})
    raw=M.A.canonical(config);name=M.A.sha(raw)+'.json'
    files=[(name,raw),('manifest.json',M.A.canonical([{'Config':name,'RepoTags':[],'Layers':[str(i)+'/layer.tar' for i in range(len(layers))]}]))]
    files.extend((str(i)+'/layer.tar',value) for i,value in enumerate(raw_layers))
    escaped={'present':'ArgsEscaped' in runtime}
    if escaped['present']:escaped['value']=runtime['ArgsEscaped']
    binding=dict(imageId='sha256:'+M.A.sha(raw),os='linux',architecture='amd64',diffIds=config['rootfs']['diff_ids'],
                 configSha256=M.A.sha(M.A.canonical(runtime)),argsEscaped=escaped)
    return F.F.tar(files),binding,config

def config_from_output(path):
    with tarfile.open(path) as outer:
        compatibility=json.load(outer.extractfile('manifest.json'))
        return json.load(outer.extractfile(compatibility[0]['Config']))

def run(layers,runtime=None,**kwargs):
    raw,binding,original=archive(layers,runtime)
    with tempfile.TemporaryDirectory() as directory:
        report=M.flatten_archive(io.BytesIO(raw),binding,directory,**kwargs)
        output=Path(directory)/'image.oci.tar'
        new=config_from_output(output) if report['artifactComplete'] else None
        rows={}
        if report['artifactComplete']:
            db=sqlite3.connect(Path(directory)/'roundtrip/tree.sqlite')
            try:rows={x['path']:x for x in M.T.iter_records(db)}
            finally:db.close()
        return report,new,original,rows


class FlattenTests(unittest.TestCase):
    def success(self,r):
        self.assertTrue(r['artifactComplete'],r)
        self.assertTrue(r['staticArchiveTreeRoundTripEqual'])
        self.assertEqual(r['outputLayers'],1)
        self.assertNotIn(SECRET,json.dumps(r))
        for key in ('fullFilesystemEquivalenceVerified','runtimeRootMetadataEquivalenceVerified',
                    'nativeOverlayNlinkEquivalenceVerified','hostReady','buildReady','deploymentReady','imageLoaded','workspaceReusable'):
            self.assertFalse(r[key])

    def refused(self,r,code=None):
        self.assertFalse(r['artifactComplete'],r)
        self.assertNotIn(SECRET,json.dumps(r))
        if code:self.assertEqual(r['code'],code,r)

    def test_actual_payload_tree_and_exact_runtime_config(self):
        r,new,old,rows=run([[F.directory('.'),F.directory('d'),('d/file',b'actual\0payload')]])
        self.success(r)
        self.assertEqual(r['payload']['bytes'],14)
        self.assertEqual(new['config'],old['config'])
        self.assertEqual({k:v for k,v in new.items() if k not in ('rootfs','history')},
                         {k:v for k,v in old.items() if k not in ('rootfs','history')})
        self.assertEqual(rows['d/file']['sha256'],hashlib.sha256(b'actual\0payload').hexdigest())

    def test_absent_false_true_args_escaped_presence_preserved(self):
        for runtime in ({'Cmd':[]},{'Cmd':[],'ArgsEscaped':False},{'Cmd':[],'ArgsEscaped':True}):
            r,new,old,_=run([[F.directory('.')]],runtime)
            self.success(r);self.assertEqual(new['config'],runtime)
            self.assertEqual(r['argsEscaped']['present'],'ArgsEscaped' in runtime)

    def test_surviving_hardlink_collects_old_origin_once_after_primary_deleted(self):
        r,_,_,rows=run([[F.directory('.'),('a',b'old'),F.hardlink('b','a'),F.hardlink('c','a')],
                        [('.wh.a',b'')]])
        self.success(r)
        self.assertEqual(r['payload']['bytes'],3);self.assertEqual(r['liveFileInodesCollected'],1)
        self.assertEqual(rows['b']['hardlinkCount'],2);self.assertEqual(rows['c']['hardlinkGroup'],'b')

    def test_equal_content_independent_inodes_remain_independent(self):
        r,_,_,rows=run([[F.directory('.'),('a',b'x'),('b',b'x')]])
        self.success(r);self.assertEqual(r['payload']['bytes'],2)
        self.assertEqual(r['liveFileInodesCollected'],2)
        self.assertEqual(rows['a']['hardlinkCount'],1);self.assertEqual(rows['b']['hardlinkCount'],1)

    def test_negative_nanosecond_mtime_large_uid_and_long_symlink(self):
        target='x/'*100+'tail'
        r,_,_,rows=run([[F.directory('.'),('a',b'x',{'uid':3000000000,'gid':3000000001,'pax_headers':{'mtime':'-0.000000001'}}),F.symlink('link',target)]])
        self.success(r)
        self.assertEqual(rows['a']['mtimeNs'],'-1');self.assertEqual(rows['a']['uid'],3000000000)
        self.assertEqual(rows['link']['target'],target)

    def test_whiteout_and_opaque_never_reappear_as_payload(self):
        r,_,_,rows=run([[F.directory('.'),F.directory('d'),('d/old',b'old')],
                        [('d/new',b'new'),('d/.wh..wh..opq',b''),F.directory('d')]])
        self.success(r);self.assertEqual(set(rows),{'','d','d/new'});self.assertEqual(r['payload']['bytes'],3)

    def test_root_header_is_required_not_invented(self):
        r,_,_,_=run([[('a',b'x')]])
        self.refused(r,'FLAT_ROOT_OR_LAYER_METADATA_REQUIRED')

    def test_unknown_config_keys_and_nonempty_volume_onbuild_rejected(self):
        for runtime in ({'UnknownFutureBehavior':True},{'Volumes':{'/data':{}}},{'OnBuild':['RUN echo unknown']}):
            r,_,_,_=run([[F.directory('.')]],runtime)
            self.refused(r)
            self.assertIn(r['code'],('FLAT_CONFIG_FIELDS_UNSUPPORTED','FLAT_CONFIG_VOLUME_OR_ONBUILD_UNSUPPORTED'))

    def test_known_config_fields_wrong_types_rejected(self):
        for runtime in ({'Env':'bad'},{'Labels':['bad']},{'Cmd':[1]},{'Healthcheck':{'Future':1}}):
            r,_,_,_=run([[F.directory('.')]],runtime)
            self.refused(r,'FLAT_CONFIG_VALUE_UNSUPPORTED')

    def test_payload_output_disk_read_and_decode_limits_fail_closed(self):
        for limits in ({'payloadBytes':1},{'layerBytes':1},{'ociBytes':1},{'readBytes':512},
                       {'decodedBytes':1},{'scratchBytes':1},{'freeReserveBytes':2**62}):
            with self.subTest(limits=limits):
                r,_,_,_=run([[F.directory('.'),('a',b'bytes')]],limits=limits)
                self.refused(r)

    def test_cancellation_refuses_and_does_not_resume_partial_workspace(self):
        r,_,_,_=run([[F.directory('.')]],cancelled=lambda:True)
        self.refused(r,'FLAT_CANCELLED')
        raw,binding,_=archive([[F.directory('.')]])
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory)/'fake-passed-index.json').write_text('{}')
            r=M.flatten_archive(io.BytesIO(raw),binding,directory)
            self.refused(r,'FLAT_EMPTY_WORKSPACE_REQUIRED')

    def test_wrong_payload_origin_fails_and_unchanged_tree_hash_cannot_authorize(self):
        original=M.collect
        def altered(source,index,payload_db,writer,budget):
            other=sqlite3.connect(budget.work/'index/tree.sqlite')
            try:other.execute("UPDATE nodes SET origin_offset=origin_offset+512 WHERE kind='file'");other.commit()
            finally:other.close()
            return original(source,index,payload_db,writer,budget)
        with patch.object(M,'collect',altered):
            r,_,_,_=run([[F.directory('.'),('a',b'not-padding')]])
        self.refused(r)
        self.assertIn(r['code'],('FLAT_PAYLOAD_CONTENT_MISMATCH','FLAT_INDEX_CHANGED'))

    def test_payload_corruption_before_emission_is_detected(self):
        original=M.emit_layer
        def changed(index,payload_db,path,writer,budget):
            with path.open('r+b') as stream:stream.write(b'X')
            return original(index,payload_db,path,writer,budget)
        with patch.object(M,'emit_layer',changed):
            r,_,_,_=run([[F.directory('.'),('a',b'original')]])
        self.refused(r,'FLAT_EMITTED_PAYLOAD_CHANGED')

    def test_fsync_failure_is_not_success(self):
        with patch.object(M.os,'fsync',side_effect=OSError('private diagnostic')):
            r,_,_,_=run([[F.directory('.'),('a',b'original')]])
        self.refused(r);self.assertNotIn('private diagnostic',json.dumps(r))

    def test_tag_cannot_target_unrelated_image_namespace(self):
        r,_,_,_=run([[F.directory('.')]],tag='production:latest')
        self.refused(r,'FLAT_TAG_SCOPE')

    def test_owned_short_tag_has_canonical_containerd_reference(self):
        raw,binding,_=archive([[F.directory('.')]])
        with tempfile.TemporaryDirectory() as directory:
            r=M.flatten_archive(io.BytesIO(raw),binding,directory,tag='ido-flat-local:unit-case')
            self.success(r)
            with tarfile.open(Path(directory)/'image.oci.tar') as outer:
                index=json.load(outer.extractfile('index.json'))
            self.assertEqual(index['manifests'][0]['annotations'],
                             {'io.containerd.image.name':'docker.io/library/ido-flat-local:unit-case',
                              'org.opencontainers.image.ref.name':'docker.io/library/ido-flat-local:unit-case'})

if __name__=='__main__':unittest.main(verbosity=2)
