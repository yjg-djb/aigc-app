"""One reviewed service recovery after the 20260922 account-maintenance failure.

Uses the installed, hash-verified Host, its lock and original deadline. Does not
rerun provisioning, clear old claims, change installed sources or restore data.
"""
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
RUN = '7b5d292f1a22887c3b2ad4f2'
AUDIT = '90f9829076c9f6ff6c09c9ebd3d453098e909d44a657022589afd9b0551f57a4'


def require(value):
    if value is not True:
        raise ValueError('PASSWORD_ACCOUNT_SERVICE_RECOVERY_REFUSED')


def recover(host, authorize):
    flow = host.flow
    scope = {'operation':'password-account-service-recovery-20260922',
             'run':RUN, 'plan':flow.plan, 'deadline':flow.record['deadline'],
             'databaseWrites':False, 'resetOldClaims':False,
             'startUnit':MAIN, 'reopenAfterHealth':True}
    require(authorize(scope) is True)
    flow.guard(reserve=630)
    r = flow.record
    require(r['run'] == RUN and r['deadline'] == 1790060179.586516)
    require(r['stopClaimed'] and r['startClaimed'] and r['cleanupStopClaimed'])
    require(r.get('backupVerified') is True and r['accountAudit']['sha256'] == AUDIT)
    require(r['management']['accountsCreated'] == 3 and r['management']['adminRevoked'] is True)
    require(host.verify_accounts_and_retirement() is True)
    if r.get('serviceRecoveryStartClaimed'):
        # An ambiguous dispatch can only be inspected, never replayed here.
        require(r['stage'] == 'service-recovery-complete')
        require(host.verify_ready(r['originalAdmissionOpen']) is True)
        return {'status':'service-recovery-complete','dispatchRepeated':False}
    require(host.progress.value['revision'] == 284 and r['stage'] == 'handoff-required')
    require(host.admission() is False and host.verify_stopped() is True)
    for unit in (MAIN, RECOVERY):
        raw = flow.command(['show',unit,'--property=LoadState,ActiveState,Result','--all'],30)
        rows = raw.decode('ascii').splitlines()
        require(len(rows) == 3)
        require(dict(row.split('=',1) for row in rows) ==
                {'LoadState':'loaded','ActiveState':'inactive','Result':'success'})
    flow.guard(reserve=630)
    flow.mark('service-recovery-start-intent',serviceRecoveryStartClaimed=True)
    try:
        # Both units are already inactive/success. No reset-failed is needed.
        flow.command(['start',MAIN],630)
        require(host.verify_ready(False) is True)
        require(host.verify_accounts_and_retirement() is True)
        require(host.verify_idle() is True)
        flow.guard()
        flow.mark('service-recovery-ready-closed')
        if r['originalAdmissionOpen']:
            host.open_admission()
        require(host.verify_ready(r['originalAdmissionOpen']) is True)
        flow.guard()
        flow.mark('service-recovery-complete')
        return {'status':'service-recovery-complete','accountsCreated':3,
                'passwordsDelivered':False,'businessRolesGranted':False}
    except BaseException:
        host.close_admission()
        require(host.admission() is False)
        flow.mark('service-recovery-cleanup-intent',serviceRecoveryCleanupClaimed=True)
        flow.command(['stop',MAIN,RECOVERY],520)
        require(host.verify_stopped() is True)
        flow.mark('service-recovery-handoff-required')
        raise
