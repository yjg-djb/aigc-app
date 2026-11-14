"""Independent expected-value regressions; these are NOT engine evidence."""
import contextlib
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

HERE = Path(__file__).resolve().parent
SOURCE = HERE if (HERE/'archive_tree.py').is_file() else HERE.parent/'archive-tree-20261114-v1'
spec = importlib.util.spec_from_file_location('independent_tree', SOURCE/'archive_tree.py')
T = importlib.util.module_from_spec(spec)
spec.loader.exec_module(T)
SECRET = 'INDEPENDENT_PRIVATE_PAYLOAD_MUST_NOT_APPEAR'
REPORTS = []

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
def entry(path, body=b'', kind='file', **options):
    return path, body, kind, options
def tar(entries):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.PAX_FORMAT) as out:
        for path, body, kind, options in entries:
            info = tarfile.TarInfo(path)
            info.mode, info.uid, info.gid, info.mtime = (0o755 if kind=='directory' else 0o644), 1000, 1000, 1
            info.type = {'file':tarfile.REGTYPE,'directory':tarfile.DIRTYPE,'symlink':tarfile.SYMTYPE,'hardlink':tarfile.LNKTYPE}[kind]
            info.size = len(body)
            for key,value in options.items(): setattr(info,key,value)
            out.addfile(info, io.BytesIO(body))
    return buffer.getvalue()
def archive(layers, wrong_diffid=False):
    raw_layers = [tar(entries) for entries in layers]
    ids = ['sha256:'+sha(raw) for raw in raw_layers]
    if wrong_diffid: ids[-1] = 'sha256:'+'f'*64
    config = {'os':'linux','architecture':'amd64','config':{'Env':[SECRET]},'rootfs':{'type':'layers','diff_ids':ids}}
    raw_config = canonical(config); name = sha(raw_config)+'.json'
    manifest = [{'Config':name,'RepoTags':[],'Layers':[str(i)+'/layer.tar' for i in range(len(layers))]}]
    entries = [entry(name,raw_config),entry('manifest.json',canonical(manifest))]
    entries += [entry(str(i)+'/layer.tar',raw) for i,raw in enumerate(raw_layers)]
    binding = {'imageId':'sha256:'+sha(raw_config),'os':'linux','architecture':'amd64','diffIds':ids,
               'configSha256':sha(canonical(config['config'])),'argsEscaped':{'present':False}}
    return tar(entries),binding

class IndependentTreeTests(unittest.TestCase):
    def project(self, layers, *, limits=None, wrong_diffid=False):
        raw,binding=archive(layers,wrong_diffid)
        with tempfile.TemporaryDirectory(prefix='tree-peer-', dir=HERE) as name:
            path=Path(name)
            report=T.project_archive(io.BytesIO(raw),binding,path,limits=limits)
            self.assertNotIn(SECRET,json.dumps(report))
            self.assertFalse(report['flattenReady'])
            self.assertFalse(report['fullFilesystemEquivalenceVerified'])
            records,state={},{}
            if (path/'tree.sqlite').exists():
                with contextlib.closing(sqlite3.connect(path/'tree.sqlite')) as db:
                    records={row['path']:row for row in T.iter_records(db)}
                    state=dict(db.execute('SELECT name,value FROM state'))
            REPORTS.append({'test':self.id(),'report':report,'persistedFinalized':state.get('finalized')})
            return report,records,state

    def test_opaque_after_new_file_keeps_same_layer_addition(self):
        r,rows,_=self.project([[entry('d',kind='directory'),entry('d/old',b'old'),entry('outside',b'ok')],
            [entry('d/new',b'new'),entry('d/.wh..wh..opq'),entry('d',kind='directory')]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(set(rows),{'d','d/new','outside'})
        self.assertEqual(rows['d/new']['sha256'],sha(b'new'))

    def test_missing_parent_header_refuses_unrecoverable_mtime(self):
        lower=[entry('d',kind='directory'),entry('d/old',b'old')]
        changes=[[entry('d/new',b'new')],[entry('d/old',b'replacement')],
            [entry('d/link',kind='symlink',linkname='../elsewhere')],
            [entry('d/source',b'new'),entry('d/alias',kind='hardlink',linkname='d/source')],
            [entry('d/.wh.old')],[entry('d/.wh..wh..opq')]]
        for changed in changes:
            with self.subTest(kind=changed[0][0]):
                r,_,s=self.project([lower,changed])
                self.assertFalse(r['treeProjectionComplete'])
                self.assertEqual(r['code'],'TREE_PARENT_MTIME_UNRESOLVED')
                self.assertEqual(s['finalized'],'false')

    def test_existing_directory_attribute_update_does_not_require_parent_header(self):
        r,rows,_=self.project([[entry('d',kind='directory'),entry('d/sub',kind='directory')],
                              [entry('d/sub',kind='directory',mode=0o700,mtime=2)]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(rows['d/sub']['mode'],0o700)
        self.assertEqual(rows['d/sub']['mtimeNs'],'2000000000')

    def test_whiteout_sql_wildcards_and_prefixes_are_literal(self):
        names=('box_1','box%1','boxX1','boxZ1','a','ab')
        lower=[x for name in names for x in (entry(name,kind='directory'),entry(name+'/leaf',name.encode()))]
        r,rows,_=self.project([lower,[entry('.wh.box_1'),entry('.wh.box%1'),entry('.wh.a')]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(set(rows),{x for n in ('boxX1','boxZ1','ab') for x in (n,n+'/leaf')})

    def test_replacing_hardlink_source_preserves_other_alias(self):
        r,rows,_=self.project([[entry('a',b'old'),entry('b',kind='hardlink',linkname='a'),entry('equal',b'old')],
                              [entry('a',b'new')]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(rows['a']['sha256'],sha(b'new'))
        self.assertEqual(rows['b']['sha256'],sha(b'old'))
        self.assertEqual(rows['equal']['sha256'],sha(b'old'))
        self.assertEqual([rows[n]['hardlinkCount'] for n in ('a','b','equal')],[1,1,1])

    def test_hardlink_group_survives_one_alias_whiteout(self):
        r,rows,_=self.project([[entry('a',b'old'),entry('b',kind='hardlink',linkname='a'),
                              entry('c',kind='hardlink',linkname='a')],[entry('.wh.a')]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(set(rows),{'b','c'})
        self.assertEqual(rows['b']['hardlinkGroup'],'b')
        self.assertEqual(rows['c']['hardlinkCount'],2)

    def test_directory_to_file_discards_old_children(self):
        r,rows,_=self.project([[entry('d',kind='directory'),entry('d/old',b'old')],[entry('d',b'new')]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(set(rows),{'d'})
        self.assertEqual(rows['d']['kind'],'file')

    def test_file_to_directory_with_explicit_parent(self):
        r,rows,_=self.project([[entry('d',b'old')],[entry('d',kind='directory'),entry('d/new',b'new')]])
        self.assertTrue(r['treeProjectionComplete'])
        self.assertEqual(set(rows),{'d','d/new'})

    def test_layer_must_not_follow_lower_symlink_ancestor(self):
        r,_,s=self.project([[entry('d',kind='symlink',linkname='/private')],[entry('d/child',b'x')]])
        self.assertFalse(r['treeProjectionComplete'])
        self.assertEqual(s['finalized'],'false')

    def test_exact_nanoseconds_preserved_and_subnanoseconds_refused(self):
        r,rows,_=self.project([[entry('a',b'x',pax_headers={'mtime':'1.000000001'})]])
        self.assertTrue(r['treeProjectionComplete']);self.assertEqual(rows['a']['mtimeNs'],'1000000001')
        r,_,s=self.project([[entry('a',b'x',pax_headers={'mtime':'1.0000000001'})]])
        self.assertFalse(r['treeProjectionComplete']);self.assertEqual(s['finalized'],'false')

    def test_bad_diffid_does_not_commit_layer_or_finalize(self):
        r,rows,s=self.project([[entry('a',b'x')]],wrong_diffid=True)
        self.assertFalse(r['treeProjectionComplete']);self.assertEqual(rows,{})
        self.assertEqual(r['completedLayers'],0);self.assertEqual(s['finalized'],'false')

    def test_cross_layer_event_limit_retains_no_finalized_success(self):
        r,rows,s=self.project([[entry('a',b'a')],[entry('b',b'b'),entry('c',b'c')]],limits={'events':2})
        self.assertFalse(r['treeProjectionComplete']);self.assertEqual(set(rows),{'a'})
        self.assertEqual(r['completedLayers'],1);self.assertEqual(s['finalized'],'false')

    def test_duplicate_member_rejects_whole_pending_layer(self):
        r,rows,s=self.project([[entry('a',b'first'),entry('a',b'second')]])
        self.assertFalse(r['treeProjectionComplete']);self.assertEqual(rows,{})
        self.assertEqual(s['finalized'],'false')

    def test_lost_response_after_final_commit_is_not_reported_complete(self):
        original=T.Index.seal
        def lost(index,value):
            original(index,value)
            raise sqlite3.OperationalError('synthetic post-commit response loss')
        with patch.object(T.Index,'seal',lost):
            r,_,s=self.project([[entry('a',b'x')]])
        self.assertFalse(r['treeProjectionComplete'])
        # The durable marker can exist despite the failed caller response.
        # This is a recovery boundary, not proof of a reusable successful index.
        self.assertEqual(s['finalized'],'true')

if __name__=='__main__':
    pins={name:sha((SOURCE/name).read_bytes()) for name in ('archive_tree.py','archive_inspector.py')}
    suite=unittest.defaultTestLoader.loadTestsFromTestCase(IndependentTreeTests)
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    assert pins=={name:sha((SOURCE/name).read_bytes()) for name in pins},'REVIEW_SOURCE_CHANGED'
    proof={'status':'passed' if result.wasSuccessful() else 'failed','testCount':result.testsRun,
        'sourcePins':pins,'reports':REPORTS,'independentExpectedValues':True,'realEngineEvidence':False,
        'realDatabaseEvidence':False,'serverExecuted':False,'flattenReady':False}
    (HERE/'archive-independent-proof.json').write_text(json.dumps(proof,sort_keys=True,indent=2)+'\n',encoding='utf8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
