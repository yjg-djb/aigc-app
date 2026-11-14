"""Independent archive construction and reconstruction counterexamples; no daemon."""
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
SOURCE=HERE/'flatten_image.py'
if not SOURCE.is_file():SOURCE=HERE.parent/'image-flatten-20261114-v1/flatten_image.py'
spec=importlib.util.spec_from_file_location('peer_flatten',SOURCE)
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
SECRET='PEER_PRIVATE_INPUT_SENTINEL_0149'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def tar(rows):
    out=io.BytesIO()
    with tarfile.open(fileobj=out,mode='w',format=tarfile.PAX_FORMAT) as stream:
        for name,kind,data in rows:
            header=tarfile.TarInfo(name);header.mode=0o755 if kind=='dir' else 0o644;header.mtime=12
            if kind=='dir':header.type=tarfile.DIRTYPE;body=None
            elif kind=='link':header.type=tarfile.LNKTYPE;header.linkname=data;body=None
            else:header.size=len(data);body=io.BytesIO(data)
            stream.addfile(header,body)
    return out.getvalue()
def archive(layers,runtime=None):
    content=[tar(rows) for rows in layers]
    runtime=runtime if runtime is not None else {'Env':['HIDDEN='+SECRET],'Cmd':['app']}
    config={'architecture':'amd64','os':'linux','config':runtime,'rootfs':{'type':'layers','diff_ids':['sha256:'+sha(raw) for raw in content]}}
    raw=canonical(config);name=sha(raw)+'.json'
    paths=[str(i)+'/layer.tar' for i in range(len(content))]
    outer=tar([(name,'file',raw),('manifest.json','file',canonical([{'Config':name,'RepoTags':[],'Layers':paths}]))]+
        [(path,'file',raw) for path,raw in zip(paths,content)])
    escaped={'present':'ArgsEscaped' in runtime}
    if escaped['present']:escaped['value']=runtime['ArgsEscaped']
    binding=dict(imageId='sha256:'+sha(canonical(config)),os='linux',architecture='amd64',
        diffIds=config['rootfs']['diff_ids'],configSha256=sha(canonical(runtime)),argsEscaped=escaped)
    return outer,binding
BASE=[[('.','dir',None),('a','file',b'payload'),('b','file',b'payload')]]

class IndependentFlatten(unittest.TestCase):
    def execute(self,layers=BASE,**kwargs):
        raw,binding=archive(layers)
        with tempfile.TemporaryDirectory() as folder:
            report=M.flatten_archive(io.BytesIO(raw),binding,folder,**kwargs)
            self.assertNotIn(SECRET,json.dumps(report))
            return report
    def refused(self,report,code=None):
        self.assertFalse(report['artifactComplete'],report)
        self.assertFalse(report['hostReady']);self.assertFalse(report['deploymentReady'])
        if code:self.assertEqual(report['code'],code,report)
    def test_identical_payload_origin_swap_still_rejected_by_full_index_pin(self):
        original=M.collect
        def changed(source,index,payload_db,writer,budget):
            other=sqlite3.connect(budget.work/'index/tree.sqlite')
            try:
                rows=other.execute("SELECT inode,origin_offset FROM nodes WHERE kind='file' ORDER BY inode").fetchall()
                self.assertEqual(len(rows),2)
                other.execute('UPDATE nodes SET origin_offset=? WHERE inode=?',(rows[1][1],rows[0][0]))
                other.execute('UPDATE nodes SET origin_offset=? WHERE inode=?',(rows[0][1],rows[1][0]))
                other.commit()
            finally:other.close()
            return original(source,index,payload_db,writer,budget)
        with patch.object(M,'collect',changed):report=self.execute()
        self.refused(report,'FLAT_INDEX_CHANGED')
    def test_unreferenced_source_bytes_changed_after_payload_capture_refused(self):
        original=M.collect
        def changed(source,*args):
            count=original(source,*args)
            source.source.getbuffer()[-1]=1
            return count
        with patch.object(M,'collect',changed):report=self.execute()
        self.refused(report,'FLAT_SOURCE_CHANGED')
    def test_second_pass_hash_includes_unreferenced_layer_tail(self):
        original=M.collect
        def changed(source,index,*args):
            offset,size=index.execute('SELECT offset,size FROM layers ORDER BY number LIMIT 1').fetchone()
            source.source.getbuffer()[offset+size-1]=1
            return original(source,index,*args)
        with patch.object(M,'collect',changed):report=self.execute()
        self.refused(report,'FLAT_SECOND_PASS_DIFFID_MISMATCH')
    def test_closed_output_response_loss_never_grants_success_or_resume(self):
        original=M.Writer.close;fired=[]
        def lost(writer):
            original(writer)
            if writer.path.name=='image.oci.tar' and not fired:
                fired.append(True);raise OSError(SECRET)
        raw,binding=archive(BASE)
        with tempfile.TemporaryDirectory() as folder:
            with patch.object(M.Writer,'close',lost):report=M.flatten_archive(io.BytesIO(raw),binding,folder)
            self.refused(report)
            self.assertTrue((Path(folder)/'image.oci.tar').is_file())
            self.assertNotIn(SECRET,json.dumps(report))
            retry=M.flatten_archive(io.BytesIO(raw),binding,folder)
            self.refused(retry,'FLAT_EMPTY_WORKSPACE_REQUIRED')
    def test_third_scan_cannot_reset_cumulative_expansion_budget(self):
        report=self.execute(limits={'decodedBytes':20481})
        self.refused(report)
        self.assertGreaterEqual(report['actualDecodedBytes'],20480)
        self.assertIn(report['code'],('FLAT_CUMULATIVE_READ_OR_DECODE_LIMIT','FLAT_STATIC_TREE_ROUNDTRIP_MISMATCH'))
    def test_three_inodes_two_aliases_survive_actual_emitted_tar(self):
        layers=[[('.','dir',None),('d','dir',None),('d/a','file',b'old'),('d/z','link','d/a')],
            [('d','dir',None),('d/a','file',b'new'),('d/e','file',b'new'),('d/f','link','d/e')]]
        raw,binding=archive(layers)
        with tempfile.TemporaryDirectory() as folder:
            report=M.flatten_archive(io.BytesIO(raw),binding,folder)
            self.assertTrue(report['artifactComplete'],report)
            self.assertEqual(report['liveFileInodesCollected'],3);self.assertEqual(report['payload']['bytes'],9)
            with tarfile.open(Path(folder)/'layer.tar') as stream:
                self.assertEqual(stream.extractfile('d/a').read(),b'new')
                self.assertEqual(stream.extractfile('d/z').read(),b'old')
                self.assertEqual(stream.extractfile('d/e').read(),b'new')
                self.assertTrue(stream.getmember('d/f').islnk());self.assertEqual(stream.getmember('d/f').linkname,'d/e')
                self.assertTrue(stream.getmember('d/a').isfile());self.assertTrue(stream.getmember('d/e').isfile())
            self.assertFalse(report['nativeOverlayNlinkEquivalenceVerified'])
            self.assertFalse(report['runtimeRootMetadataEquivalenceVerified'])
    def test_unrecognized_secret_config_never_echoed_on_refusal(self):
        raw,binding=archive(BASE,{'Env':['HIDDEN='+SECRET],SECRET:{'secret':SECRET}})
        with tempfile.TemporaryDirectory() as folder:report=M.flatten_archive(io.BytesIO(raw),binding,folder)
        self.refused(report,'FLAT_CONFIG_FIELDS_UNSUPPORTED');self.assertNotIn(SECRET,json.dumps(report))

if __name__=='__main__':
    paths=[SOURCE,SOURCE.with_name('archive_tree.py'),SOURCE.with_name('archive_inspector.py')]
    pins={p.name:sha(p.read_bytes()) for p in paths}
    result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(IndependentFlatten))
    assert pins=={p.name:sha(p.read_bytes()) for p in paths}
    proof=dict(status='passed' if result.wasSuccessful() else 'failed',tests=result.testsRun,
        errors=len(result.errors),failures=len(result.failures),sourcePins=pins,
        syntheticArchive=True,realEngine=False,productionExecution=False,fullFilesystemEquivalenceVerified=False)
    (HERE/'flatten-independent-proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
