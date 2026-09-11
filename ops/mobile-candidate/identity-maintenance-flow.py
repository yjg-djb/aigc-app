"""Identity-only maintenance sequencing; operations reuse the existing runtime lock/lifecycle.

No CLI or Docker access is exposed by this module. The bound host adapter supplies
the operations. A business admission gate does not stop Keycloak login writes.
"""


class MaintenanceFailed(RuntimeError):
    def __init__(self, report):
        super().__init__('IDENTITY_MAINTENANCE_FAILED')
        self.report = report


def execute(ops):
    """Caller must hold the current deployment's existing exclusive lease throughout.

    The adapter must journal mutations BEFORE issuing them, and provide same-runtime
    health/ownership checks. This does not create another shared deployment journal.
    """
    report = {'status': 'preparing', 'stage': 'entry', 'originalAdmissionOpen': None,
              'admissionRestored': False, 'runtimeRestored': False, 'adminRevoked': False,
              'clientRegistered': False, 'handoffRequired': False}
    closed = stop_attempted = offline_attempted = admin_attempted = False
    preservation_pending = False
    try:
        entry = ops.inspect_entry()
        if type(entry.get('admissionOpen')) is not bool:
            raise ValueError('IDENTITY_ADMISSION_UNKNOWN')
        report['originalAdmissionOpen'] = entry['admissionOpen']
        ops.assert_lease_and_binding(entry)
        ops.verify_ready(entry['admissionOpen'])
        ops.verify_idle()  # Includes payment/AI work; held jobs are preserved by the existing policy.
        report['stage'] = 'close-admission'
        if entry['admissionOpen']:
            # A failed/unknown close must not claim ownership of the gate.
            ops.close_admission()
            closed = True
        ops.assert_lease_and_binding(entry)
        report['stage'] = 'drain'
        ops.verify_idle()
        ops.verify_ready(False)
        report['stage'] = 'stop-current-runtime'
        stop_attempted = True
        ops.stop_current_runtime()
        ops.verify_all_stopped()
        report['stage'] = 'offline-identity-database'
        offline_attempted = True
        ops.start_identity_database()
        report['stage'] = 'backup-and-restore-rehearsal'
        ops.backup_and_verify_restore()
        report['stage'] = 'temporary-admin-and-client'
        admin_attempted = True
        result = ops.register_and_revoke()
        report['adminRevoked'] = result.get('adminRevoked') is True
        report['clientRegistered'] = result.get('clientRegistered') is True
        if not report['adminRevoked'] or not report['clientRegistered']:
            raise ValueError('IDENTITY_REGISTRATION_INCOMPLETE')
        preservation_pending = True
        ops.verify_original_identity_preserved()
        preservation_pending = False
        report['stage'] = 'remove-offline-resources'
        ops.stop_offline_resources()
        ops.verify_no_offline_writers()
        offline_attempted = False
        report['stage'] = 'restore-current-runtime'
        ops.assert_lease_and_binding(entry)
        ops.start_current_runtime()
        ops.verify_ready(False)
        report['runtimeRestored'] = True
        report['stage'] = 'restore-admission'
        if entry['admissionOpen']:
            ops.assert_lease_and_binding(entry)
            ops.open_admission()
        ops.verify_ready(entry['admissionOpen'])
        report['admissionRestored'] = True
        report['status'] = 'client-registered-runtime-restored'
        report['stage'] = 'complete'
        return report
    except Exception:
        report['status'] = 'maintenance-failed'
        # Earlier successful checks are historical once recovery itself is needed.
        report['admissionRestored'] = False
        if stop_attempted:
            report['runtimeRestored'] = False
        # Unknown administrator outcome is reconciled before allowing shared service recovery.
        cleanup_ok = not preservation_pending
        if admin_attempted and (not report['adminRevoked'] or not report['clientRegistered']):
            try:
                reconciled = ops.reconcile_registration_and_revocation()
                report['adminRevoked'] = reconciled.get('adminRevoked') is True
                cleanup_ok = cleanup_ok and reconciled.get('clientSafe') is True
            except Exception:
                report['adminRevoked'] = False
            cleanup_ok = cleanup_ok and report['adminRevoked']
        if offline_attempted:
            try:
                ops.stop_offline_resources()
                ops.verify_no_offline_writers()
            except Exception:
                cleanup_ok = False
        if stop_attempted and cleanup_ok:
            try:
                # Only the current lifecycle may reconcile an interrupted stop; no old rollback.
                ops.assert_lease_and_binding(entry)
                ops.recover_current_runtime_closed()
                ops.verify_ready(False)
                report['runtimeRestored'] = True
                if report['originalAdmissionOpen'] is False:
                    report['admissionRestored'] = True
            except Exception:
                cleanup_ok = False
        if closed and cleanup_ok:
            try:
                ops.assert_lease_and_binding(entry)
                ops.verify_ready(False)
                ops.open_admission()
                ops.verify_ready(True)
                report['admissionRestored'] = True
            except Exception:
                cleanup_ok = False
        elif not stop_attempted and report['stage'] not in ('close-admission', 'entry'):
            # Preserve an originally closed gate; no function here opens it.
            report['admissionRestored'] = report['originalAdmissionOpen'] is False
        # Never silently leave a failed post-open readiness check publicly admitted.
        if not cleanup_ok:
            try:
                ops.close_owned_admission_on_failure()
            except Exception:
                pass  # The handoff below remains mandatory, including unknown gate state.
        report['handoffRequired'] = not cleanup_ok or (report['stage'] == 'close-admission' and not closed)
        raise MaintenanceFailed(report) from None
