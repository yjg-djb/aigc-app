"""0149 maintenance prefix: close admission, control triggers, stop old owner.

Connects the existing lease/journal and cooperative-unit implementation. The
authenticated host loader must provide real admission, other-trigger, unit and
resource readers. No CLI grants host authority; no migration or restart here.
"""
import copy
import os
import re
import subprocess
import time

import maintenance_journal as M
import cooperative_unit_control as C

MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
UNITS = (MAIN, RECOVERY)
ROLES = {'container': {'edge', 'api', 'agent', 'identity', 'app-db', 'identity-db'},
         'network': {'edge', 'backend', 'app-data', 'identity-data', 'ai-egress'},
         'volume': {'app-db', 'identity-db'}}


def require(value, code):
    if value is not True:
        raise ValueError(code)


def state(value, plan, stopped=False):
    require(type(value) is dict and set(value) == {'format', 'executionId', 'authoritySha256',
        'runtimeTemplateSha256', 'revision', 'status', 'resources', 'pending'}, 'FLOW_STATE_SCHEMA')
    require(value['format'] == 'ido-linux-supervisor-state-v1'
        and value['executionId'] == plan['executionId'] and value['authoritySha256'] == plan['authoritySha256']
        and value['runtimeTemplateSha256'] == plan['fromTemplateSha256']
        and type(value['revision']) is int and 0 < value['revision'] <= 2147483647
        and value['status'] == ('stopped' if stopped else 'ready') and value['pending'] is None,
        'FLOW_STATE_BINDING')
    resources = value['resources']
    require(type(resources) is dict and set(resources) == set(ROLES), 'FLOW_RESOURCE_SCHEMA')
    for kind, roles in ROLES.items():
        expected = set() if stopped and kind != 'volume' else roles
        require(type(resources[kind]) is dict and set(resources[kind]) == expected,
                'FLOW_RESOURCE_SET')
        values = list(resources[kind].values())
        require(all(type(item) is str for item in values) and len(set(values)) == len(values),
                'FLOW_RESOURCE_IDENTITY')
        for role, identifier in resources[kind].items():
            require(identifier == 'ido-mobile-candidate-v1-' + plan['executionId'] + '-' + role
                    if kind == 'volume' else M.digest(identifier), 'FLOW_RESOURCE_IDENTITY')
    return copy.deepcopy(value)


def stop_owner_command():
    """Same fixed main+recovery stop shape as the existing service controller."""
    result = subprocess.run(['/usr/bin/systemctl', '--no-pager', 'stop', '--no-block', '--', *UNITS],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30,
        env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'SYSTEMD_PAGER': 'cat'})
    require(result.returncode == 0 and len(result.stdout) <= 16384, 'FLOW_STOP_COMMAND_UNCONFIRMED')


class MaintenanceFlow:
    """One-use prefix; the caller retains the live root lease throughout.

    authenticate_other_controls must return verified observations for every
    non-cooperative/non-owner domain in the FULL inventory. It is read-only:
    prepare_other_controls, when supplied, runs within the durable parent
    suppress-writers attempt. Its preflight observations may be ready-to-suppress;
    after it returns, every other domain must be suppressed or verified-no-writes.
    verify_owner_units authenticates the original main and stop-only recovery.
    verify_resources_stopped must inspect original container/network absence
    and unchanged source volumes, not merely read state.json.
    """
    def __init__(self, journal, full_inventory_raw, selection, *, authenticate_inventory,
                 authenticate_other_controls, close_admission, verify_admission_closed,
                 verify_owner_units, read_owner_state, verify_resources_stopped,
                 observe_unit=C.observe, execute_stop=stop_owner_command, stop_timeout=300,
                 prepare_other_controls=None, capture_resources=None):
        require(type(journal) is M.MaintenanceJournal and journal.writable and journal.token is None,
                'FLOW_NEW_JOURNAL_REQUIRED')
        require(type(stop_timeout) in (int, float) and 0 < stop_timeout <= 630, 'FLOW_STOP_TIMEOUT')
        require(type(full_inventory_raw) is bytes and 0 < len(full_inventory_raw) <= C.LIMIT
                and M.sha(full_inventory_raw) == journal.plan['triggerInventorySha256'], 'FLOW_INVENTORY_BINDING')
        full = M.decode(full_inventory_raw)
        require(type(full) is dict and full.get('format') == 'ido-maintenance-trigger-inventory-v1'
                and type(full.get('domains')) is list and 0 < len(full['domains']) <= 32, 'FLOW_FULL_INVENTORY')
        self.selection = C.validate_inventory(selection)
        self.domains = {}
        for item in full['domains']:
            require(type(item) is dict and type(item.get('role')) is str and item['role'] not in self.domains,
                    'FLOW_FULL_INVENTORY')
            self.domains[item['role']] = item
        require(self.domains.get('old-owner') == {'role': 'old-owner', 'control': 'stop-old-owner',
                'main': MAIN, 'recovery': RECOVERY}, 'FLOW_OWNER_INVENTORY')
        require(all(self.domains.get(row['role']) == row for row in self.selection['domains']),
                'FLOW_SUBSET_BINDING')
        self.others = set(self.domains) - {'old-owner'} - {row['role'] for row in self.selection['domains']}
        callbacks = (authenticate_inventory, authenticate_other_controls, close_admission,
            verify_admission_closed, verify_owner_units, read_owner_state, verify_resources_stopped,
            observe_unit, execute_stop)
        require(all(callable(value) for value in callbacks), 'FLOW_AUTHENTICATED_ADAPTERS_REQUIRED')
        require(prepare_other_controls is None or callable(prepare_other_controls), 'FLOW_CONTROL_PREPARER')
        self.prepare_other_controls = prepare_other_controls
        self.controls_prepared = prepare_other_controls is None
        require(capture_resources is None or callable(capture_resources), 'FLOW_RESOURCE_CAPTURE')
        self.capture_resources = capture_resources
        self.journal, self.full_raw = journal, full_inventory_raw
        self.authenticate_inventory, self.authenticate_other_controls = authenticate_inventory, authenticate_other_controls
        self.close_admission, self.verify_admission_closed = close_admission, verify_admission_closed
        self.verify_owner_units, self.read_owner_state = verify_owner_units, read_owner_state
        self.verify_resources_stopped = verify_resources_stopped
        self.observe_unit, self.execute_stop, self.stop_timeout = observe_unit, execute_stop, stop_timeout
        self.used, self.child = False, None
        self.pid = os.getpid()

    def check(self, *, closed):
        with self.journal.lease.readonly_sources():
            require(self.pid == os.getpid(), 'FLOW_PROCESS_CHANGED')
            self.journal._check()
            require(self.authenticate_inventory(self.full_raw, copy.deepcopy(self.selection)) is True,
                    'FLOW_INVENTORY_AUTHENTICATION')
            controls = self.authenticate_other_controls(self.full_raw)
            require(type(controls) is dict and set(controls) == self.others, 'FLOW_OTHER_CONTROLS_INCOMPLETE')
            for observation in controls.values():
                require(type(observation) is dict and set(observation) == {'state', 'evidenceSha256'}
                    and observation['state'] in (('suppressed', 'verified-no-writes') if self.controls_prepared
                        else ('suppressed', 'verified-no-writes', 'ready-to-suppress'))
                    and M.digest(observation['evidenceSha256']), 'FLOW_OTHER_CONTROLS_UNVERIFIED')
            require(self.verify_owner_units() is True, 'FLOW_OWNER_UNITS_UNVERIFIED')
            if closed:
                require(self.verify_admission_closed() is True, 'FLOW_ADMISSION_NOT_CLOSED')
            self.journal._check()
            return copy.deepcopy(controls)

    def finish(self, token, value, *, closed):
        digest = M.sha(M.canonical(value))
        def verify(action, outcome, supplied):
            require(action == token.action and outcome == 'confirmed' and supplied == digest,
                    'FLOW_COMPLETION_BINDING')
            self.check(closed=closed)
            if action == 'suppress-writers':
                # A parent completion callback has already consumed its token.
                # Child evidence is read-only here, never a new dispatch grant.
                require(self.child.snapshot()['recordSha256'] == value['cooperative']['childEvidence']['recordSha256'],
                        'FLOW_CHILD_RECORD_CHANGED')
                for row in self.selection['domains']:
                    for name in (row['timer'], row['service']):
                        observed = self.observe_unit(name)
                        require(observed['name'] == name and observed['bootId'] == self.child.boot
                            and C.drained(observed), 'FLOW_COOPERATIVE_REACTIVATED')
            if action == 'stop-old-owner':
                self.owner_stopped(value['before'])
            return True
        self.journal.complete(token, 'confirmed', digest, verify)

    def owner_stopped(self, before):
        with self.journal.lease.readonly_sources():
            self.check(closed=True)
            boot = C.boot_id()
            units = {name: self.observe_unit(name) for name in UNITS}
            require(all(value['name'] == name and value['bootId'] == boot and C.drained(value)
                        for name, value in units.items()), 'FLOW_OWNER_STILL_RUNNING')
            after = state(self.read_owner_state(), self.journal.plan, stopped=True)
            if self.journal.plan['format'] == M.COLD_PLAN:
                require(after == before and M.sha(M.canonical(after)) == self.journal.plan['predecessorStateSha256'],
                        'FLOW_COLD_CHECKPOINT_CHANGED')
            else:
                require(after['revision'] > before['revision'] and after['resources']['volume'] == before['resources']['volume'],
                        'FLOW_OWNER_VOLUMES_OR_REVISION_CHANGED')
            require(self.verify_resources_stopped(copy.deepcopy(before), copy.deepcopy(after)) is True,
                    'FLOW_ORIGINAL_RESOURCES_NOT_STOPPED')
            # Resource inspection may have taken time; check manager and state again.
            require(self.read_owner_state() == after, 'FLOW_STOPPED_STATE_CHANGED')
            for name in UNITS:
                observed = self.observe_unit(name)
                require(observed['name'] == name and observed['bootId'] == boot and C.drained(observed),
                        'FLOW_OWNER_REACTIVATED')
            self.journal._check()
            return dict(state=after, units=units)

    def run_until_owner_stopped(self):
        require(not self.used, 'FLOW_ALREADY_ATTEMPTED')
        self.used = True
        result = dict(format='ido-launch0149-maintenance-prefix-v1', status='refused',
            stage='preflight', completedStages=[], ownerStopDispatched=False, automaticRetry=False,
            migrationExecuted=False, templateHandoffExecuted=False, writerQuiescenceVerified=False,
            deploymentReady=False)
        token = None
        try:
            require(self.journal.snapshot()['revision'] == 0, 'FLOW_FRESH_RECORD_REQUIRED')
            self.check(closed=False)
            cold = self.journal.plan['format'] == M.COLD_PLAN
            before = state(self.read_owner_state(), self.journal.plan, stopped=cold)
            if cold:
                require(M.sha(M.canonical(before)) == self.journal.plan['predecessorStateSha256']
                        and self.capture_resources is not None, 'FLOW_COLD_CHECKPOINT_REQUIRED')
            if self.capture_resources is not None:
                result['resourceBaseline'] = self.capture_resources(copy.deepcopy(before))
                require(type(result['resourceBaseline']) is dict and bool(result['resourceBaseline']),
                    'FLOW_RESOURCE_CAPTURE_REQUIRED')
                require(self.read_owner_state() == before, 'FLOW_RESOURCE_CAPTURE_STATE_CHANGED')
                self.check(closed=False)
            for name in UNITS:
                observation = self.observe_unit(name)
                require(observation['name'] == name and observation['bootId'] == C.boot_id()
                    and observation['loadState'] == 'loaded', 'FLOW_OWNER_NOT_LOADED')
            result['stage'] = 'close-admission'
            token = self.journal.attempt('close-admission')
            self.journal.authorize_dispatch(token)
            self.close_admission()
            self.finish(token, dict(admissionClosed=True), closed=True)
            result['completedStages'].append('close-admission')

            result['stage'] = 'suppress-writers'
            token = self.journal.attempt('suppress-writers')
            self.journal.authorize_dispatch(token)
            preparation = None
            if self.prepare_other_controls is not None:
                preparation = self.prepare_other_controls(self.journal, token)
                require(type(preparation) is dict and bool(preparation), 'FLOW_CONTROL_PREPARATION_REQUIRED')
                self.controls_prepared = True
                self.check(closed=True)
            self.child = C.UnitLedger.create(self.journal, token, self.full_raw, self.selection,
                self.authenticate_inventory, lambda *_: self.check(closed=True) is not None)
            cooperative = C.stop_cooperating_subset(self.child, observe_unit=self.observe_unit)
            require(cooperative['subdomainComplete'] is True, 'FLOW_COOPERATIVE_STOP_UNCONFIRMED')
            controls = self.check(closed=True)
            self.finish(token, dict(cooperative=cooperative, otherControls=controls, preparation=preparation,
                ownerDeferredToNextStage=True, globalQuiescence=False), closed=True)
            result['completedStages'].append('suppress-writers')
            # Close the sealed child handle before completing another parent action.
            self.child.close(); self.child = None

            result['stage'] = 'stop-old-owner'
            token = self.journal.attempt('stop-old-owner')
            self.check(closed=True)
            self.journal.authorize_dispatch(token)
            if cold:
                self.owner_stopped(before)
            else:
                result['ownerStopDispatched'] = True
                self.execute_stop()
            deadline = time.monotonic() + self.stop_timeout
            while True:
                values = [self.observe_unit(name) for name in UNITS]
                if all(value['name'] == name and value['bootId'] == C.boot_id() and C.drained(value)
                       for name, value in zip(UNITS, values)):
                    break
                require(time.monotonic() < deadline, 'FLOW_OWNER_STOP_TIMEOUT')
                self.check(closed=True); time.sleep(.05)
            stopped = self.owner_stopped(before)
            self.finish(token, dict(before=before, stopped=stopped), closed=True)
            result['completedStages'].append('stop-old-owner')
            result.update(status='old-owner-stopped-awaiting-quiescence-and-handoff', stopped=stopped)
        except Exception as error:
            result.update(status='unknown' if token is not None and token.dispatched else 'refused',
                errorCode=str(error) if type(error) is ValueError and re.fullmatch(r'(?:FLOW|MAINTENANCE|COOPERATIVE|HOSTCONTROL|RESOURCE)_[A-Z0-9_]{1,90}', str(error))
                    else type(error).__name__, nextAction='read-only-review-no-replay')
            # Persisted attempted records are deliberately not repaired/replayed.
        finally:
            if self.child is not None:
                self.child.close(); self.child = None
        return result

    def continue_through_handoff(self, stopped_result, handoff, *, verify_quiescence):
        """Continue this same live prefix; no synthetic completion or new lease.

        verify_quiescence must authenticate the complete host inventory and
        exclusions; a Docker stopped snapshot alone is insufficient. Handoff
        still owns a fresh one-use parent action and must recheck its guards.
        """
        require(self.used and type(stopped_result) is dict
            and stopped_result.get('status') == 'old-owner-stopped-awaiting-quiescence-and-handoff'
            and callable(verify_quiescence) and handoff.journal is self.journal, 'FLOW_HANDOFF_PREFIX_REQUIRED')
        stopped = stopped_result['stopped']['state']
        token = self.journal.attempt('verify-writer-quiescence')
        self.journal.authorize_dispatch(token)
        self.check(closed=True)
        require(self.read_owner_state() == stopped, 'FLOW_HANDOFF_STOPPED_STATE_CHANGED')
        observation = verify_quiescence()
        require(type(observation) is dict and observation.get('verified') is True, 'FLOW_QUIESCENCE_UNVERIFIED')
        digest = M.sha(M.canonical(observation))
        def verified(action, outcome, supplied):
            self.check(closed=True)
            return (action == 'verify-writer-quiescence' and outcome == 'confirmed' and supplied == digest
                and self.read_owner_state() == stopped and verify_quiescence() == observation)
        self.journal.complete(token, 'confirmed', digest, verified)
        return handoff.run()


if __name__ == '__main__':
    raise SystemExit('LAUNCH0149_HOST_ADAPTER_NOT_CONNECTED')
