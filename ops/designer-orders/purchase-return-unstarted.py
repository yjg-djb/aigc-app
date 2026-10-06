"""Return after a frozen plan only when its bound installer provably never ran.

An explicit recovery authority, not an extension of the installation window.
The verified loader supplies the existing return implementation and controller.
Keep all purchase claims, sealed backups and volumes. No migration dispatch.
"""
import copy
import re


def recovery_class(A):
    I, P, W = A.I, A.P, A.P.F.W
    require = A.require
    absent = ('worker-dispatch', 'worker-cleanup', 'worker-recovery', 'database-retirement',
              'switch', 'service-start-dispatch', 'service-stop-dispatch',
              'admission-intent', 'admission-complete')

    class ReturnUnstarted(A.ReturnBeforeInstall):
        def authority(self):
            require(self.inputs.lease() is True and self.inputs.journal.read() is None)
            require(self.read('session') == self.session and self.read('stop-intent') == self.stop
                and self.read('stop-dispatch') == dict(format='ido-purchase-stop-dispatch-v1',
                    stopIntentSha256=P.F.B.digest(self.stop))
                and self.read('backup-intent') == self.backup)
            require(not any(self.exists(n) for n in absent), 'PURCHASE_INSTALLATION_MAY_HAVE_STARTED')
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
            # Bind existing evidence; no claim that the archives were restored again.
            require(set(backup) == {'boundary', 'receipt'} and backup['boundary'] == self.backup
                and P.F.B.digest(backup['receipt']) == plan['backupSha256'])
            runtime, _ = self.runtime.public_files()
            env = runtime['template']['compose']['services']['app-db']['environment']
            database = self.read('database-app-db-binding')
            source = dict(containerId=database['containerId'], user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])
            # Constructor reconstructs the exact worker spec; it performs no dispatch.
            journal = I.J.PurchaseJournal(self.C, self.inputs.progress, **I.BASELINE,
                                         plan_sha256=frozen['planSha256'])
            worker = W.PurchaseWorker(self.C, journal, plan, source, self.session['sourceDirectory'],
                                      self.inputs.verify_sources, self.authority)
            binding = self.read('worker-binding')
            require(set(binding) == {*worker.spec, 'containerId'}
                and re.fullmatch('[a-f0-9]{64}', binding['containerId']) is not None
                and {k: binding[k] for k in worker.spec} == worker.spec
                and self.read('worker-create') == dict(format='ido-purchase-worker-create-v1', spec=worker.spec))
            proof = dict(format='ido-purchase-unstarted-return-v1',
                sessionSha256=P.F.B.digest(self.session), frozenPlanSha256=P.F.B.digest(frozen),
                workerBindingSha256=P.F.B.digest(binding), backupRecordSha256=P.F.B.digest(backup))
            rows = self.rows('label=io.ido.purchase-migration.plan')
            named = self.rows('id=' + binding['containerId'])
            require(rows in ([], [binding['containerId']]) and named == rows, 'PURCHASE_RETURN_FOREIGN_WORKER')
            if rows:
                state = W.container_state(self.C, binding)
                require(state['Status'] == 'created' and state['Running'] is False
                    and state['Paused'] is False and state['Restarting'] is False
                    and state['StartedAt'] == '0001-01-01T00:00:00Z'
                    and state['FinishedAt'] == '0001-01-01T00:00:00Z'
                    and state['ExitCode'] == 0 and state['OOMKilled'] is False and state['Error'] == '',
                    'PURCHASE_WORKER_NOT_NEVER_STARTED')
                require(self.C.inspect('container', binding['containerId'])['RestartCount'] == 0)
                require(not self.exists('unstarted-return-worker-removed'), 'PURCHASE_REMOVED_WORKER_REAPPEARED')
            else:
                require(self.exists('unstarted-return-intent')
                    and self.read('unstarted-return-intent') == proof, 'PURCHASE_WORKER_DISAPPEARED')
            for name in ('unstarted-return-intent', 'unstarted-return-worker-removed'):
                if self.exists(name): require(self.read(name) == proof)
            require(not self.C.docker(['container', 'ls', '-q', '--no-trunc',
                '--filter', 'label=io.ido.designer-migration.plan']).strip(), 'PURCHASE_RETURN_WORKER_PRESENT')
            self.return_proof, self.unstarted_binding = proof, copy.deepcopy(binding)
            self.authority()
            return True

        def remove_unstarted(self):
            self.stopped()
            # Both original database owners are checked before any removal.
            for source in self.handoff.sources.values(): source.verify()
            self.base()
            if not self.exists('unstarted-return-intent'):
                self.C.write_new(self.path('unstarted-return-intent'), self.C.canonical(self.return_proof), 0o400)
            self.stopped()
            cid = self.unstarted_binding['containerId']
            if self.rows('id=' + cid):
                self.report('remove-never-started-purchase-worker')
                self.base()
                self.C.docker(['container', 'rm', cid])  # No force; no volume deletion.
            self.base()
            require(not self.rows('id=' + cid))
            if not self.exists('unstarted-return-worker-removed'):
                self.C.write_new(self.path('unstarted-return-worker-removed'),
                                 self.C.canonical(self.return_proof), 0o400)
            self.base()

        def run(self):
            self.base()
            if not self.exists('unstarted-return-worker-removed'):
                self.remove_unstarted()
            result = super().run()
            return dict(result, recoveryKind='frozen-plan-worker-never-started',
                        backupPreserved=True, installationWindowRenewed=False)

    return ReturnUnstarted
