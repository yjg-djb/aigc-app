"""Tree semantics and refusal tests; no Docker, external network, or host."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import tarfile
import tempfile
import unittest

HERE=Path(__file__).resolve().parent
def module(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
F=module('test_archive_inspector')
T=module('archive_tree')

def directory(path,**kwargs):
    return (path,b'',dict(type=tarfile.DIRTYPE,mode=0o755,**kwargs))

def hardlink(path,target,**kwargs):
    return (path,b'',dict(type=tarfile.LNKTYPE,linkname=target,**kwargs))

def symlink(path,target):
    return (path,b'',dict(type=tarfile.SYMTYPE,linkname=target,mode=0o777))

def run_layers(layers,**kwargs):
    files,binding=F.fixture([F.tar(x) for x in layers])
    return run_files(files,binding,**kwargs)

def run_files(files,binding,**kwargs):
    with tempfile.TemporaryDirectory() as directory:
        result=T.project_archive(io.BytesIO(F.tar(list(files.items()))),binding,directory,**kwargs)
        path=Path(directory)/'tree.sqlite'
        rows={};state={}
        if path.exists():
            db=sqlite3.connect(path)
            try:
                rows={x['path']:x for x in T.iter_records(db)}
                state=dict(db.execute('SELECT name,value FROM state'))
            except sqlite3.Error:
                pass
            db.close()
        return result,rows,state


class TreeTests(unittest.TestCase):
    def success(self,report):
        self.assertTrue(report['treeProjectionComplete'],report)
        self.assertEqual(report['status'],'tree-projection-complete')
        self.assertNotIn(F.SECRET,json.dumps(report))
        for key in ('flattenReady','fullFilesystemEquivalenceVerified','buildReady','deploymentReady','hostArchiveVerified','payloadCollected','imageLoaded'):
            self.assertFalse(report[key])

    def refused(self,report,state,code=None):
        self.assertFalse(report['treeProjectionComplete'])
        self.assertNotEqual(state.get('finalized'),'true')
        if code:self.assertEqual(report['code'],code,report)

    def test_real_metadata_exact_pax_and_runtime_config_not_disclosed(self):
        report,rows,state=run_layers([[directory('.'),('data',b'value',{'pax_headers':{'mtime':'1.123456789','uid':'42','gid':'43'}})]])
        self.success(report)
        self.assertEqual((rows['data']['mtimeNs'],rows['data']['uid'],rows['data']['gid']),('1123456789',42,43))
        self.assertTrue(report['rootMetadataExplicit'])
        self.assertEqual(state['finalized'],'true')
        self.assertEqual(report['archive']['argsEscaped'],{'present':True,'value':True})

    def test_whiteout_after_same_layer_recreation_preserves_new_file(self):
        report,rows,_=run_layers([[('a',b'old')],[('a',b'new'),('.wh.a',b'')]])
        self.success(report)
        self.assertEqual(rows['a']['sha256'],hashlib.sha256(b'new').hexdigest())
        self.assertNotIn('.wh.a',rows)

    def test_opaque_last_preserves_same_layer_descendants(self):
        report,rows,_=run_layers([[directory('d'),directory('d/sub'),('d/sub/old',b'o')],
                                  [directory('d/sub'),('d/sub/new',b'n'),('d/.wh..wh..opq',b''),directory('d')]])
        self.success(report)
        self.assertEqual(set(rows),{'d','d/sub','d/sub/new'})

    def test_whiteout_directory_removes_descendants_but_not_prefix_neighbor(self):
        report,rows,_=run_layers([[directory('a'),('a/file',b'o'),('ab',b'b')],[('.wh.a',b'')]])
        self.success(report)
        self.assertEqual(set(rows),{'ab'})

    def test_directory_metadata_change_preserves_children(self):
        report,rows,_=run_layers([[directory('d'),('d/a',b'a')],[('d',b'',{'type':tarfile.DIRTYPE,'mode':0o700,'uid':9,'mtime':2})]])
        self.success(report)
        self.assertEqual(rows['d']['mode'],0o700)
        self.assertEqual(rows['d']['uid'],9)
        self.assertIn('d/a',rows)

    def test_directory_file_directory_replacement(self):
        report,rows,_=run_layers([[directory('d'),('d/old',b'o')],[('d',b'file')],[directory('d'),('d/new',b'n')]])
        self.success(report)
        self.assertEqual(set(rows),{'d','d/new'})

    def test_hardlink_binding_survives_original_path_overwrite(self):
        report,rows,_=run_layers([[('a',b'old'),hardlink('b','a'),hardlink('c','a')],[('a',b'new')]])
        self.success(report)
        self.assertEqual(rows['a']['hardlinkCount'],1)
        self.assertEqual(rows['b']['hardlinkCount'],2)
        self.assertEqual(rows['b']['hardlinkGroup'],'b')
        self.assertEqual(rows['b']['sha256'],hashlib.sha256(b'old').hexdigest())
        self.assertEqual(rows['c']['sha256'],rows['b']['sha256'])

    def test_hardlink_unlink_does_not_remove_other_alias(self):
        report,rows,_=run_layers([[('a',b'old'),hardlink('b','a')],[('.wh.a',b'')]])
        self.success(report)
        self.assertEqual(set(rows),{'b'})
        self.assertEqual(rows['b']['hardlinkCount'],1)

    def test_identical_payloads_do_not_create_hardlinks(self):
        report,rows,_=run_layers([[('a',b'x'),('b',b'x')]])
        self.success(report)
        self.assertEqual(report['hardlinkGroups'],0)

    def test_hardlink_metadata_mismatch_refuses_before_layer_commit(self):
        report,_,state=run_layers([[('a',b'x'),hardlink('b','a',mtime=9)]])
        self.refused(report,state,'TREE_HARDLINK_METADATA_UNSUPPORTED')
        self.assertEqual(report['completedLayers'],0)

    def test_symlink_bytes_preserved_but_ancestor_walk_refused(self):
        report,rows,_=run_layers([[symlink('a','../outside')]])
        self.success(report)
        self.assertEqual(rows['a']['target'],'../outside')
        report,_,state=run_layers([[symlink('d','outside')],[('d/file',b'x')]])
        self.refused(report,state,'TREE_PARENT_NOT_EXPLICIT_DIRECTORY')

    def test_forward_and_lower_layer_hardlinks_are_explicitly_unsupported(self):
        for layers in ([[hardlink('b','a'),('a',b'x')]],[[('a',b'x')],[hardlink('b','a')]]):
            report,_,state=run_layers(layers)
            self.refused(report,state,'TREE_LAYER_FEATURES_UNSUPPORTED')

    def test_missing_parent_is_not_invented(self):
        report,_,state=run_layers([[('missing/file',b'x')]])
        self.refused(report,state,'TREE_PARENT_NOT_EXPLICIT_DIRECTORY')

    def test_extra_mtime_precision_refuses_without_rounding(self):
        report,_,state=run_layers([[('a',b'x',{'pax_headers':{'mtime':'1.1234567891'}})]])
        self.refused(report,state,'TREE_MTIME_PRECISION_OR_RANGE_UNSUPPORTED')

    def test_wrong_diffid_never_commits_staged_layer(self):
        original=F.tar([('a',b'original')]);changed=F.tar([('a',b'changed')])
        files,binding=F.fixture([original],compressed=[gzip.compress(changed,mtime=0)])
        report,rows,state=run_files(files,binding)
        self.refused(report,state,'ARCHIVE_LAYER_DIFFID_MISMATCH')
        self.assertEqual(rows,{})
        self.assertEqual(report['completedLayers'],0)

    def test_total_events_and_final_paths_are_bounded(self):
        for limits,code in [({'events':1},'TREE_EVENT_LIMIT'),({'pathBytes':1},'TREE_EVENT_LIMIT'),({'finalPaths':1},'TREE_FINAL_PATH_LIMIT')]:
            report,_,state=run_layers([[('aa',b'x')],[('bb',b'y')]],limits=limits)
            self.refused(report,state,code)

    def test_cancelled_and_database_full_never_seal(self):
        report,_,state=run_layers([[('a',b'x')]],cancelled=lambda:True)
        self.refused(report,state,'TREE_CANCELLED')
        report,_,state=run_layers([[('a',b'x')]],limits={'dbBytes':4096})
        self.refused(report,state,'TREE_SQLITE_LIMIT_OR_IO')

    def test_unsupported_xattr_keeps_projection_incomplete(self):
        report,_,state=run_layers([[('a',b'x',{'pax_headers':{'SCHILY.xattr.user.test':'value'}})]])
        self.refused(report,state,'TREE_PAX_UNSUPPORTED')

    def test_tree_digest_is_stable_across_nonsemantic_archive_order(self):
        a,_,_=run_layers([[('a',b'x'),('b',b'y')]])
        b,_,_=run_layers([[('b',b'y'),('a',b'x')]])
        self.success(a);self.success(b)
        self.assertEqual(a['treeSha256'],b['treeSha256'])

    def test_child_entry_mutations_without_parent_mtime_header_refuse(self):
        base=[directory('d'),('d/a',b'old'),directory('d/sub'),('d/sub/file',b'old')]
        cases=[ [('d/new',b'n')], [('d/a',b'new')], [('d/.wh.a',b'')],
                [('d/.wh..wh..opq',b'')], [('d/sub',b'file')],
                [('d/new',b'n'),hardlink('d/alias','d/new')], [symlink('d/link','a')] ]
        for changed in cases:
            with self.subTest(kind=changed[0][0]):
                report,_,state=run_layers([base,changed])
                self.refused(report,state,'TREE_PARENT_MTIME_UNRESOLVED')

    def test_late_parent_directory_header_resolves_declared_mtime(self):
        report,rows,_=run_layers([[directory('d'),('d/old',b'o')],
                                  [('d/new',b'n'),('d/.wh.old',b''),directory('d',mtime=9)]])
        self.success(report)
        self.assertEqual(rows['d']['mtimeNs'],'9000000000')

if __name__=='__main__':unittest.main(verbosity=2)
