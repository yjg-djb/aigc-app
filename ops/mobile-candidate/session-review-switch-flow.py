"""Source-only switch state machine. No systemd, Docker, network or CLI.

Trusted host adapter owns the existing deployment lease, durable journal,
authorization, bounded review lifetime, exact runtime verification and gate.
Never rolls back to the expired old launcher or replays an uncertain start.
"""
import copy

PLAN = {
    'beforeManifest': 'd814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150',
    'afterManifest': '8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378',
    'afterTemplate': 'fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484',
    'acceptanceId': 'eea063f154921f66f332061acf00c4487434d8877954fa18ba94a8949b3dd711',
    'schema': '0123_management_account_domains',
}
STAGES = {'prepared', 'close-intent', 'closed', 'stop-intent', 'stopped',
          'select-intent', 'selected', 'start-intent', 'started',
          'open-intent', 'complete', 'prior-running-restored'}


class SwitchFailed(Exception):
    def __init__(self, stage, handoff):
        super().__init__('SESSION_REVIEW_SWITCH_FAILED')
        self.report = {'status': 'failed', 'stage': stage, 'handoffRequired': handoff}


def require(value):
    if value is not True:
        raise ValueError('SWITCH_EVIDENCE_REQUIRED')


def execute(ops, mode):
    """apply: one new switch; recover: forward-only before any start intent;
    finish: inspect an attempted candidate start, without starting it again.
    An adapter method's success must mean its postcondition is verified.
    """
    if mode not in ('apply', 'recover', 'finish'):
        raise ValueError('SWITCH_MODE_INVALID')
    entry = None
    stage = 'entry'
    allowed = False
    journal_uncertain = False

    def check():
        require(ops.assert_lease_and_plan(copy.deepcopy(PLAN)))

    def save(next_stage, **fields):
        nonlocal entry, stage, journal_uncertain
        stage = next_stage
        check()
        updated = {**entry, **fields, 'stage': next_stage}
        journal_uncertain = True
        ops.write_entry(copy.deepcopy(updated))
        check()
        if ops.read_entry() != updated:
            raise ValueError('SWITCH_JOURNAL_READBACK_REQUIRED')
        entry = updated
        journal_uncertain = False

    def finish():
        require(ops.verify_candidate_selected())
        require(ops.verify_candidate_ready(False))
        require(ops.verify_restart_prerequisites(copy.deepcopy(PLAN)))
        if entry['originalAdmissionOpen']:
            save('open-intent')
            check()
            require(ops.open_owned_admission())
        require(ops.verify_candidate_ready(entry['originalAdmissionOpen']))
        save('complete')
        return {'status': 'candidate-ready', 'oldRuntimeRestarted': False}

    try:
        require(ops.assert_maintenance_authorization(copy.deepcopy(PLAN), mode))
        check()
        entry = copy.deepcopy(ops.read_entry())
        if entry is not None:
            require(isinstance(entry, dict) and entry.get('plan') == PLAN
                    and entry.get('stage') in STAGES
                    and all(type(entry.get(k)) is bool for k in
                            ('originalAdmissionOpen', 'stopAttempted', 'startAttempted')))
            require(entry['stopAttempted'] == (entry['stage'] in {
                'stop-intent', 'stopped', 'select-intent', 'selected',
                'start-intent', 'started', 'open-intent', 'complete'}))
            require(entry['startAttempted'] == (entry['stage'] in {
                'start-intent', 'started', 'open-intent', 'complete'}))
            stage = entry['stage']
        if mode == 'apply':
            require(entry is None)
            original_open = ops.inspect_original_admission()
            require(type(original_open) is bool)
            require(ops.verify_original_running(original_open))
            require(ops.verify_restart_prerequisites(copy.deepcopy(PLAN)))
            require(ops.verify_idle())
            entry = {'plan': copy.deepcopy(PLAN), 'originalAdmissionOpen': original_open,
                     'stopAttempted': False, 'startAttempted': False}
            save('prepared')
            allowed = True
            save('close-intent')
            require(ops.close_owned_admission())
            require(ops.verify_original_running(False))
            save('closed')
            require(ops.verify_idle())
            require(ops.verify_restart_prerequisites(copy.deepcopy(PLAN)))
            save('stop-intent', stopAttempted=True)
            check()
            require(ops.stop_original_runtime())
            require(ops.verify_all_stopped())
            save('stopped')
        else:
            require(entry is not None and entry['stage'] != 'prior-running-restored')
            if entry['stage'] == 'complete':
                require(ops.verify_candidate_selected())
                require(ops.verify_candidate_ready(entry['originalAdmissionOpen']))
                return {'status': 'candidate-ready', 'oldRuntimeRestarted': False}
            if mode == 'finish':
                require(entry['startAttempted'])
                allowed = True
                check()
                require(ops.close_owned_admission())
                return finish()
            require(entry['stopAttempted'] and not entry['startAttempted'])
            allowed = True
            check()
            require(ops.close_owned_admission())
            require(ops.verify_all_stopped())

        # Only the approved successor may be selected. This adapter operation
        # reconciles partial unit/state selection while everything is stopped.
        require(ops.verify_restart_prerequisites(copy.deepcopy(PLAN)))
        save('select-intent')
        check()
        require(ops.select_candidate_closed())
        require(ops.verify_candidate_selected())
        save('selected')
        require(ops.verify_restart_prerequisites(copy.deepcopy(PLAN)))
        save('start-intent', startAttempted=True)
        check()
        require(ops.start_candidate_once())
        save('started')
        return finish()
    except Exception:
        failed_stage = stage
        handoff = journal_uncertain
        if allowed:
            handoff = True
            try:
                check()
                require(ops.close_owned_admission())
                # A failed journal write may already have persisted a stop intent.
                # Never infer that stopping did not happen from stale local state.
                if not journal_uncertain and not entry['stopAttempted']:
                    require(ops.verify_original_running(False))
                    if entry['originalAdmissionOpen']:
                        require(ops.open_owned_admission())
                    require(ops.verify_original_running(entry['originalAdmissionOpen']))
                    save('prior-running-restored')
                    handoff = False
            except Exception:
                # Reopening may have succeeded before its health check or
                # journal failed. Best effort close, only while still owner.
                try:
                    check()
                    require(ops.close_owned_admission())
                except Exception:
                    pass  # The report requires operator handoff; never retry start.
        raise SwitchFailed(failed_stage, handoff) from None
