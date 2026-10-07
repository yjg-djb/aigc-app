import importlib.util,json,os,types,unittest
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]
def load(path):
    s=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
D=load(ROOT/'ops/creative-materials/rollout-database.py')
B=load(ROOT/'ops/management/backup-rehearsal.py')
D.B=B;D.CHECKSUMS=json.loads((ROOT/'ops/creative-materials/schema-export.json').read_bytes())['checksums']
class DatabaseTests(unittest.TestCase):
    def host(self,results):
        return types.SimpleNamespace(live_review=lambda:None,db=types.SimpleNamespace(allowed={},database=lambda q:results[q]))
    def test_rejects_partial_or_changed_schema(self):
        for value in [dict(materials=True,receipts=False),dict(materials=False,receipts=True)]:
            with self.assertRaisesRegex(ValueError,'PARTIAL_SCHEMA'):D.status(self.host({D.PRESENT:value}))
        expected={k:[dict(version=1,checksum=D.CHECKSUMS[k])] for k in ['materials','receipts']}
        result=dict(**expected,guardMatches=True,tables=True,receiptGuard=True)
        good={D.PRESENT:dict(materials=True,receipts=True),D.VERSION:result}
        self.assertTrue(D.status(self.host(good)))
        for key in ['guardMatches','tables','receiptGuard']:
            with self.assertRaisesRegex(ValueError,'SCHEMA_CHANGED'):D.status(self.host({**good,D.VERSION:{**result,key:False}}))
    def test_backup_failure_prevents_sql(self):
        called=[];host=self.host({D.PRESENT:dict(materials=False,receipts=False)});host.guard=lambda:None
        host.C=types.SimpleNamespace(docker=lambda *a,**kw:called.append(a))
        with patch.object(D,'backup',side_effect=ValueError('BACKUP_FAILED')),self.assertRaisesRegex(ValueError,'BACKUP_FAILED'):D.install(host,b'sql')
        self.assertEqual(called,[])
    def test_encryption_rejects_modified_dump_key_and_context(self):
        plain=b'PGDMP'+b'synthetic'*100;key=os.urandom(32);aad=b'fixed-material-operation'
        sealed=B.encrypt(plain,key,aad);self.assertEqual(B.decrypt(sealed,key,aad),plain)
        for changed,k,a in [(sealed[:-1]+bytes([sealed[-1]^1]),key,aad),(sealed,os.urandom(32),aad),(sealed,key,b'other-operation')]:
            with self.assertRaises(Exception):B.decrypt(changed,k,a)
    def test_fingerprint_includes_nonpublic_ledgers(self):
        sql=[]
        def query(q):
            sql.append(q)
            return json.dumps([['designer_generation','schema_version'],['public','profiles']]) if len(sql)==1 else json.dumps([dict(name='designer_generation.schema_version',n=1,h='a'*64),dict(name='public.profiles',n=2,h='b'*64)])
        result=D.fingerprint(types.SimpleNamespace(query=query))
        self.assertEqual(result['tables'],2);self.assertEqual(result['rows'],3)
        self.assertIn('designer_generation."schema_version"',sql[1]);self.assertIn('public."profiles"',sql[1])
    def test_restore_fixture_rejects_live_network_or_volume(self):
        base=dict(Name='/ido-management-restore-'+'a'*32+'-app',Image='fixture',Config=dict(Labels={B.LABEL:'a'*32}),
            HostConfig=dict(NetworkMode='none',PortBindings={},Binds=None,Privileged=False,RestartPolicy=dict(Name='no'),LogConfig=dict(Type='none'),Memory=768*1024*1024,PidsLimit=128,SecurityOpt=['no-new-privileges'],Tmpfs={k:'' for k in ['/var/lib/postgresql/data','/var/run/postgresql','/tmp']}),Mounts=[dict(Type='tmpfs')])
        B.verify_fixture(base,base['Name'][1:],'a'*32,'fixture')
        for key,value in [('NetworkMode','host'),('Binds',['/real:/data']),('Privileged',True)]:
            with self.assertRaises(ValueError):B.verify_fixture({**base,'HostConfig':{**base['HostConfig'],key:value}},base['Name'][1:],'a'*32,'fixture')
        with self.assertRaises(ValueError):B.verify_fixture({**base,'Mounts':[dict(Type='volume')]},base['Name'][1:],'a'*32,'fixture')
if __name__=='__main__':unittest.main(verbosity=2)
