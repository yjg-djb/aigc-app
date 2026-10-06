"""Recover only an exited, failed purchase worker with no migration journal.

Fresh read-only source classification is mandatory before releasing either DB.
This never dispatches installation, edits the old window, or removes volumes.
"""
import copy
import re


def recovery_class(A):
    I, P, W = A.I, A.P, A.P.F.W
    require = A.require
    absent = ('worker-cleanup', 'worker-recovery', 'database-retirement', 'switch',
              'service-start-dispatch', 'service-stop-dispatch', 'admission-intent', 'admission-complete')

    class ReturnSource(A.ReturnBeforeInstall):
        def authority(self):
            require(self.inputs.lease() is True and self.inputs.journal.read() is None)
            require(self.read('session') == self.session and self.read('stop-intent') == self.stop
                and self.read('stop-dispatch') == dict(format='ido-purchase-stop-dispatch-v1',
                    stopIntentSha256=P.F.B.digest(self.stop)) and self.read('backup-intent') == self.backup)
            require(not any(self.exists(n) for n in absent), 'PURCHASE_SOURCE_RETURN_LATER_ACTION')
            require(self.runtime.configuration() == I.CONFIGURATION and self.new_gate.verify() is False)
            return True

        def base(self):
            self.authority()
            frozen = self.read('plan'); plan = frozen['plan']
            require(frozen == dict(format='ido-purchase-frozen-plan-v1', scope=self.bound_scope,
                baseline=I.BASELINE, plan=plan, planSha256=P.F.H.plan_sha(plan)))
            require(all(plan[k] == self.scope[k] for k in P.F.H.BASE if k != 'backupSha256')
                and plan['configurationSha256'] == I.CONFIGURATION
                and plan['restoreReceiptSha256'] == plan['backupSha256'])
            backup = self.read('backup-complete')
            require(set(backup) == {'boundary', 'receipt'} and backup['boundary'] == self.backup
                and P.F.B.digest(backup['receipt']) == plan['backupSha256'])
            runtime, _ = self.runtime.public_files()
            env = runtime['template']['compose']['services']['app-db']['environment']
            database = self.read('database-app-db-binding')
            source = dict(containerId=database['containerId'], user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])
            journal = I.J.PurchaseJournal(self.C, self.inputs.progress, **I.BASELINE,
                                         plan_sha256=frozen['planSha256'])
            worker = W.PurchaseWorker(self.C, journal, plan, source, self.session['sourceDirectory'],
                                      self.inputs.verify_sources, self.authority)
            binding = self.read('worker-binding')
            require(set(binding) == {*worker.spec, 'containerId'}
                and re.fullmatch('[a-f0-9]{64}', binding['containerId']) is not None
                and {k: binding[k] for k in worker.spec} == worker.spec
                and self.read('worker-create') == dict(format='ido-purchase-worker-create-v1', spec=worker.spec)
                and self.read('worker-dispatch') == dict(format='ido-purchase-worker-dispatch-v1', binding=binding))
            proof = dict(format='ido-purchase-failed-source-return-v1',
                sessionSha256=P.F.B.digest(self.session), frozenPlanSha256=P.F.B.digest(frozen),
                workerBindingSha256=P.F.B.digest(binding), backupRecordSha256=P.F.B.digest(backup),
                outcome=dict(state='source', databaseIdentity=plan['databaseIdentity'], admissionOpened=False))
            rows = self.rows('label=io.ido.purchase-migration.plan')
            require(rows in ([], [binding['containerId']]) and self.rows('id='+binding['containerId']) == rows,
                    'PURCHASE_RETURN_FOREIGN_WORKER')
            if rows:
                state = W.container_state(self.C, binding)
                require(state['Status'] == 'exited' and state['Running'] is False
                    and state['Paused'] is False and state['Restarting'] is False
                    and state['ExitCode'] == 1 and state['OOMKilled'] is False and state['Error'] == ''
                    and state['StartedAt'] != '0001-01-01T00:00:00Z'
                    and state['FinishedAt'] != '0001-01-01T00:00:00Z', 'PURCHASE_FAILED_WORKER_REQUIRED')
                require(self.C.inspect('container', binding['containerId'])['RestartCount'] == 0)
                require(not self.exists('failed-source-return-worker-removed'), 'PURCHASE_REMOVED_WORKER_REAPPEARED')
            else:
                require(self.exists('failed-source-return-intent')
                    and self.read('failed-source-return-intent') == proof, 'PURCHASE_WORKER_DISAPPEARED')
            for name in ('failed-source-return-intent', 'failed-source-return-worker-removed'):
                if self.exists(name): require(self.read(name) == proof)
            require(not self.C.docker(['container', 'ls', '-q', '--no-trunc',
                '--filter', 'label=io.ido.designer-migration.plan']).strip(), 'PURCHASE_RETURN_WORKER_PRESENT')
            worker.binding = copy.deepcopy(binding)
            self.return_proof, self.failed_worker = proof, worker
            self.authority()
            return True

        def source_outcome(self):
            """Existing readonly classifier with the original image and DB binding.

            The temporary readback child is checked by PurchaseReadback; the
            outer no-foreign-worker scan brackets its complete lifetime.
            """
            self.stopped()
            worker = self.failed_worker
            def guard():
                self.authority()
                require(self.runtime.gate.verify() is False and self.runtime.stopped() is True)
                state = W.container_state(self.C, worker.binding)
                require(state['Status'] == 'exited' and state['Running'] is False and state['ExitCode'] == 1)
                return True
            def source(role):
                require(role == 'app-db'); guard()
                original = self.handoff.sources[role]
                bound = P.D.DatabaseContainment(self.C, original.lease, guard, original.binding,
                                               scope_sha256=original.binding['scopeSha256'])
                value = bound.verify()
                env = dict(item.split('=', 1) for item in bound.binding['environment'])
                return dict(containerId=value['containerId'], image=value['image'],
                            user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])
            worker.guard = guard
            result = P.F.R.PurchaseReadback(worker, source, self.inputs.credentials)()
            self.stopped()
            require(result == self.return_proof['outcome'] and result['admissionOpened'] is False,
                    'PURCHASE_DATABASE_NOT_SOURCE')
            return result

        def remove_failed(self):
            self.stopped()
            for source in self.handoff.sources.values(): source.verify()
            cid = self.failed_worker.binding['containerId']
            if self.rows('id='+cid):
                self.report('read-original-purchase-database-state')
                self.source_outcome()
                self.stopped()
                if not self.exists('failed-source-return-intent'):
                    self.C.write_new(self.path('failed-source-return-intent'), self.C.canonical(self.return_proof), 0o400)
                self.stopped()
                self.report('remove-exited-failed-purchase-worker')
                self.C.docker(['container', 'rm', cid])
            self.base()
            require(not self.rows('id='+cid))
            if not self.exists('failed-source-return-worker-removed'):
                self.C.write_new(self.path('failed-source-return-worker-removed'),
                                 self.C.canonical(self.return_proof), 0o400)
            self.base()

        def run(self):
            self.base()
            if not self.exists('failed-source-return-worker-removed'): self.remove_failed()
            result = super().run()
            return dict(result, recoveryKind='failed-worker-source-database-verified',
                        backupPreserved=True, installationWindowRenewed=False)

    return ReturnSource
