"""Real successor readback process/SQL with explicit host-authority fixtures.

The cached Node image is NOT the formal purchase image: readonly source mounts
stand in for its packaged modules. No live service, TLS or host guard acceptance.
"""
import copy
import importlib.util
import json
import subprocess
import types
import unittest

import test_purchase_container_migration as F

spec=importlib.util.spec_from_file_location('successor_probes',F.ROOT/'ops/designer-orders/purchase-successor-probes.py')
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)


class SuccessorContainerTests(F.ContainerFixture,unittest.TestCase):
    def test_actual_successor_reader_source_target_identity_partial_and_drift(self):
        common=types.SimpleNamespace(inspect=F.inspect,
            canonical=lambda value:json.dumps(value,sort_keys=True,separators=(',',':')).encode(),
            docker=lambda args,raw=None,**_:F.docker(args,raw))
        private=[]
        def credentials():
            password=bytearray((F.PASSWORD+'\n').encode());private.append(password)
            return types.SimpleNamespace(execution_id=self.plan['executionId'],frame=lambda _:password,close=lambda:None)
        def database_source():
            value=F.inspect('container',self.db)
            return (dict(containerId=self.db,image=F.PG,user='synthetic',database='app_test'),
                dict(restartCount=value['RestartCount'],startedAt=value['State']['StartedAt']))
        def reader(wrong_identity=False):
            plan=copy.deepcopy(self.plan)
            if wrong_identity:plan['databaseIdentity']='e'*64
            switch=types.SimpleNamespace(plan=plan,journal=types.SimpleNamespace(plan_sha=F.W.HOST.plan_sha(plan)))
            probes=types.SimpleNamespace(C=common,switch=switch,guard=lambda:True,
                credentials=credentials,database_source=database_source)
            value=P.SuccessorReadback(probes)
            self.assertEqual(value.spec['mounts'],{})
            self.assertNotIn('containerId',value.spec)
            # Only the test substitutes cached Node + readonly source mounts.
            value.spec['mounts']={
                '/app/server':dict(source=F.SERVER.as_posix(),type='bind',rw=False),
                '/app/ops/designer-orders':dict(source=(F.ROOT/'ops/designer-orders').as_posix(),type='bind',rw=False)}
            return value
        def snapshot():
            return F.docker(['exec',self.db,'psql','-X','-qAt','-U','synthetic','-d','app_test','-c',
                'select json_agg(t order by id) from app_schema_migrations t; select nspname from pg_namespace order by nspname;'])
        def mutate(sql):
            self.node(F.IMPORTS+'try{await db.query('+json.dumps(sql)+');}finally{await db.close();}')
        readback=reader();initial=snapshot()
        self.assertEqual(readback()['state'],'source')
        self.assertEqual(snapshot(),initial)
        with self.assertRaises(subprocess.CalledProcessError):reader(True)()
        self.assertEqual(snapshot(),initial)
        mutate('create schema designer_cart;');partial=snapshot()
        with self.assertRaises(subprocess.CalledProcessError):readback()
        self.assertEqual(snapshot(),partial)
        mutate('drop schema designer_cart;')
        self.node(F.IMPORTS+"""
import {installSavedWorkPurchaseSchema} from '/app/server/storage/postgres/saved-work-purchase-schema.ts';
import {installDesignerCart} from '/app/server/storage/postgres/designer-cart-schema.ts';
import {installDesignerOrderInvalidationSchema} from '/app/server/storage/postgres/designer-order-invalidation-schema.ts';
try {await installSavedWorkPurchaseSchema(db);await installDesignerCart(db);await installDesignerOrderInvalidationSchema(db);}finally{await db.close();}
""")
        complete=snapshot()
        self.assertEqual(readback(),dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False))
        self.assertEqual(snapshot(),complete)
        mutate('alter table designer_cart.items alter column quantity drop not null;')
        with self.assertRaises(subprocess.CalledProcessError):readback()
        self.assertTrue(all(secret==bytearray(65) for secret in private))
        plans=[self.plan,dict(self.plan,databaseIdentity='e'*64)]
        for plan in plans:
            remaining=F.docker(['container','ls','-aq','--filter','label=io.ido.purchase-migration.role=schema-readback',
                '--filter','label=io.ido.purchase-migration.plan='+F.W.HOST.plan_sha(plan)])
            self.assertEqual(remaining.strip(),b'')


if __name__=='__main__':unittest.main()
