import importlib.util,json,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('diagnostic',HERE/'diagnose.py');D=importlib.util.module_from_spec(spec);spec.loader.exec_module(D)
class ReadOnlyDiagnosticTests(unittest.TestCase):
    def host(self,counts=None,binding=True):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        calls=[];values={'idle':counts if counts is not None else {'jobs':0,'pendingPayments':2},'pending':{'pendingIntents':0},'schema':{'materials':False,'receipts':False}}
        def query(sql):calls.append(sql);return values[sql]
        def bind(state):
            if not binding:raise ValueError('SESSION_DATABASE_REFUSED')
            return ('bound',)
        host=types.SimpleNamespace(selected=lambda:'before',admission=lambda:True,folder=Path(temp.name),lease=lambda:True,
            db=types.SimpleNamespace(binding=bind,database=query),db_module=types.SimpleNamespace(IDLE_SQL='idle',IDLE_KEYS={'jobs','pendingPayments'}),
            reader=types.SimpleNamespace(read=lambda:{'runtimeTemplateSha256':'before','status':'ready','pending':None,'resources':{'container':{}}}),
            runtimes={},live_review=lambda:{'database':'expected'})
        host.apply=host.check=host.close_gates=lambda:(_ for _ in ()).throw(AssertionError('MUTATION_CALLED'))
        return host,types.SimpleNamespace(PENDING_SQL='pending'),types.SimpleNamespace(PRESENT='schema',query=lambda h,q:h.db.database(q)),calls
    def test_reports_pending_counts_without_cancelling_or_installing(self):
        h,s,m,calls=self.host();r=D.inspect_host(h,s,m)
        self.assertEqual(r['pendingWork']['value']['pendingPayments'],2)
        self.assertEqual(calls,['idle','pending','schema']);self.assertFalse(any(r['activationRecords'].values()))
        self.assertEqual(r['databaseWrites'],0);self.assertEqual(r['serviceActions'],0)
    def test_binding_failure_prevents_any_database_query(self):
        h,s,m,calls=self.host(binding=False);r=D.inspect_host(h,s,m)
        self.assertFalse(r['databaseBinding']['ok']);self.assertFalse(r['databaseBindingChecks']['value']['oneRuntime']);self.assertEqual(calls,[])
    def test_nonaggregate_or_invalid_data_is_not_printed(self):
        for counts in [{'jobs':True,'pendingPayments':2},{'jobs':0,'pendingPayments':-1},{'jobs':0,'pendingPayments':2,'customer':'private-data'}]:
            h,s,m,_=self.host(counts);r=D.inspect_host(h,s,m)
            self.assertEqual(r['pendingWork'],{'ok':False,'code':'MATERIALS_DIAGNOSTIC_COUNTER_SHAPE'})
            self.assertNotIn('private-data',json.dumps(r))
    def test_raw_errors_are_redacted(self):
        self.assertEqual(D.safe_code(ValueError('credential=private-data')),'ValueError')
        self.assertEqual(D.safe_code(ValueError('SESSION_DATABASE_REFUSED')),'SESSION_DATABASE_REFUSED')
    def test_wrong_host_does_not_open_server_file(self):
        with patch.object(D.os,'geteuid',return_value=0,create=True),patch.object(D.socket,'gethostname',return_value='local-fixture'),patch.object(D.os,'open') as opened:
            with self.assertRaisesRegex(ValueError,'WRONG_HOST'):D.read_controller()
            opened.assert_not_called()
if __name__=='__main__':unittest.main(verbosity=2)
