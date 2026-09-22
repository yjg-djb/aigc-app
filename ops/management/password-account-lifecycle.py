"""Current 0138 service lifecycle under the original deployment lock.

No CLI or implicit authorization. The verified account host owns private
resource cleanup and database audit; this module never selects an old runtime.
Claims precede dispatch. Lost responses are observation-only on re-entry.
"""
import copy
import re
import time

FIELD = 'passwordAccountMaintenance'
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'


def require(value):
    if value is not True:
        raise ValueError('PASSWORD_ACCOUNT_LIFECYCLE_REFUSED')


class Lifecycle:
    def __init__(self, host, plan, authorize, clock=time.time):
        # Host is the verified 0138 binding, not user-supplied success flags.
        self.h, self.C, self.progress = host, host.C, host.progress
        self.clock = clock
        require(set(plan) == {'deliverySha256', 'inputSha256', 'runtimeManifestSha256'})
        require(all(isinstance(v, str) and re.fullmatch('[a-f0-9]{64}', v) is not None for v in plan.values()))
        require(plan['runtimeManifestSha256'] == '44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd')
        require(callable(authorize))
        self.plan = copy.deepcopy(plan)
        self.scope = {'operation': 'password-account-maintenance-0138', 'plan':self.plan,
            'maximumSeconds':1800, 'failureAdmission':'closed', 'databaseRestore':'not-authorized',
            'packageBuild':False, 'paidModeration':False}
        require(authorize(copy.deepcopy(self.scope)) is True)
        require(self.h.assert_binding() is True)
        record = self.progress.value.get(FIELD)
        if record is None:
            require(self.progress.value['revision'] == 237)
            require(self.h.verify_ready(self.h.admission()) is True)
            require(self.h.verify_idle() is True)
            now = self.clock()
            record = {'plan':self.plan, 'startedAt':now, 'deadline':now+1800,
                'originalAdmissionOpen':self.h.admission(), 'stage':'prepared',
                'stopClaimed':False, 'startClaimed':False, 'cleanupStopClaimed':False}
            self.write(record)
        else:
            require(record['plan'] == self.plan and record['deadline']-record['startedAt'] == 1800)
        self.record = copy.deepcopy(record)

    def write(self, value):
        require(self.h.assert_binding() is True)
        self.progress.set(self.progress.value['phase'], **{FIELD:copy.deepcopy(value)})
        self.record = copy.deepcopy(value)

    def guard(self, reserve=0, cleanup=False):
        require(self.h.assert_binding() is True and self.progress.value[FIELD] == self.record)
        require(self.record['plan'] == self.plan)
        now = self.clock()
        require(now >= self.record['startedAt'])
        if not cleanup:
            require(now + reserve < self.record['deadline'])
        return True

    def mark(self, stage, **fields):
        self.guard(cleanup=True)
        self.write({**self.record, **fields, 'stage':stage})

    def command(self, arguments, timeout):
        return self.C.command(['/usr/bin/systemctl', *arguments], timeout=timeout, limit=16384)

    def inspect(self, unit):
        require(unit in (MAIN, RECOVERY))
        rows = self.command(['show',unit,'--property=LoadState,ActiveState,Result','--all'],30).decode('ascii').splitlines()
        require(len(rows) == 3)
        fields = dict(row.split('=',1) for row in rows)
        require(set(fields) == {'LoadState','ActiveState','Result'} and fields['LoadState'] == 'loaded')
        return fields

    def stop(self):
        self.guard(reserve=520)
        if self.record['stopClaimed']:
            require(self.h.verify_stopped() is True)
            return  # Never replay an ambiguous stop.
        require(not self.record['startClaimed'])
        self.mark('close-admission-intent')
        self.h.close_admission()
        require(self.h.admission() is False and self.h.verify_idle() is True)
        self.guard(reserve=520)
        self.mark('stop-intent', stopClaimed=True)
        self.command(['stop', MAIN, RECOVERY], 520)
        require(self.h.verify_stopped() is True)
        self.guard()
        self.mark('stopped')

    def start(self):
        self.guard(reserve=630)
        require(self.record['stopClaimed'] and not self.record['cleanupStopClaimed'])
        require(self.h.admission() is False)
        # The host verifies immutable private receipts, original backup digest,
        # exact database audit and absence of all maintenance volume holders.
        require(self.h.verify_accounts_and_retirement() is True)
        if self.record['startClaimed']:
            require(self.h.verify_ready(False) is True)
            return  # Lost successful response is observed, not started again.
        require(self.h.verify_stopped() is True)
        self.mark('start-intent', startClaimed=True)
        for unit in (MAIN, RECOVERY):
            current = self.inspect(unit)
            require(current['ActiveState'] in ('inactive','failed'))
            if current['ActiveState'] == 'failed' or current['Result'] == 'start-limit-hit':
                self.guard(reserve=630)
                self.command(['reset-failed',unit],30)
                current = self.inspect(unit)
            require(current['ActiveState'] == 'inactive' and current['Result'] == 'success')
        self.guard(reserve=630)
        self.command(['start', MAIN], 630)
        require(self.h.verify_ready(False) is True)
        self.guard()
        self.mark('ready-closed')

    def finish(self):
        self.guard()
        require(self.record['startClaimed'] and not self.record['cleanupStopClaimed'])
        require(self.h.verify_accounts_and_retirement() is True)
        if self.record['stage'] == 'complete':
            require(self.h.verify_ready(self.record['originalAdmissionOpen']) is True)
            return
        require(self.h.verify_ready(False) is True)
        if self.record['originalAdmissionOpen']:
            self.mark('open-admission-intent')
            self.h.open_admission()
        require(self.h.verify_ready(self.record['originalAdmissionOpen']) is True)
        self.guard()
        self.mark('complete')

    def cleanup(self):
        # Expiry allows closing/stopping owned resources, never another start.
        self.guard(cleanup=True)
        self.mark('failure-close-admission')
        self.h.close_admission()
        require(self.h.admission() is False)
        if self.record['stopClaimed'] and not self.record['cleanupStopClaimed']:
            self.mark('cleanup-stop-intent', cleanupStopClaimed=True)
            self.command(['stop', MAIN, RECOVERY], 520)
        if self.record['stopClaimed']:
            require(self.h.verify_stopped() is True)
        self.mark('handoff-required')
        return {'status':'handoff-required', 'admissionOpened':False,
                'databaseRestored':False, 'accountsDeleted':False}
