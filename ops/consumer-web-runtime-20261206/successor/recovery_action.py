"""Select recovery for this upgrade from the maintenance controller's observed state."""

def recovery_action(*, installed_steps, planned_install_steps, installed_bindings_verified,
                    write_fence_since_backup_verified, admission_reopened, data_writes_after_backup,
                    bound_backup_restore_verified, all_release_connections_quiesced):
    if type(installed_steps) is not int or type(planned_install_steps) is not int or not 0<=installed_steps<=planned_install_steps or planned_install_steps==0:
        raise ValueError("Invalid database step receipts")
    flags=(installed_bindings_verified,write_fence_since_backup_verified,admission_reopened,
           data_writes_after_backup,bound_backup_restore_verified,all_release_connections_quiesced)
    if not all(type(value) is bool for value in flags):raise ValueError("Explicit readbacks required")
    if installed_steps==planned_install_steps and installed_bindings_verified:
        return "run-data-preserving-rollback" if all_release_connections_quiesced else "quiesce-and-recheck-all-release-logins"
    if write_fence_since_backup_verified and not admission_reopened and not data_writes_after_backup and bound_backup_restore_verified:
        return "verify-separate-restore-volume-and-request-volume-selection"
    return "keep-current-data-and-diagnose-partial-upgrade"
