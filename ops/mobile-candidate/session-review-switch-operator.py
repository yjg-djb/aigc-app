"""Composition of the tested switch components; no CLI or implicit host access.

Production Host implementation is still required. Its methods must verify the
actual target, authorization, runtime files, effective units, service health,
admission ownership, immutable review/budget evidence and service-user IPC.
Do not supply rehearsal Host methods to a live deployment.
"""
import copy


def require(value):
    if value is not True:
        raise ValueError('SESSION_SWITCH_OPERATOR_REFUSED')


class SwitchOperator:
    def __init__(self, modules, common, progress, host, baseline_units, sample, transition_worker=None):
        self.flow = modules['flow']
        self.plan = copy.deepcopy(self.flow.PLAN)
        self.host, self.mode = host, None
        self.transition_worker = transition_worker
        self.journal = modules['journal'].SwitchJournal(common, progress, self.plan)
        self.window = modules['window'].RestartWindow(common, self.journal, self.plan, sample)
        self.services = modules['services'].ServiceControl(common, self.journal, self.service_guard)
        self.units = modules['units'].UnitSelection(common, self.systemctl, self.selection_guard, baseline_units)

    def systemctl(self, *args):
        return self.services.command(list(args))

    def execute(self, mode):
        return self.flow.execute(self, mode)

    def assert_maintenance_authorization(self, plan, mode):
        require(plan == self.plan)
        require(self.host.authorize(copy.deepcopy(plan), mode))
        self.mode = mode
        return True

    def assert_lease_and_plan(self, plan):
        require(plan == self.plan)
        require(self.journal.assert_lease())
        require(self.host.verify_public_files(copy.deepcopy(plan)))
        return True

    def read_entry(self):
        return self.journal.read_entry()

    def write_entry(self, entry):
        self.journal.write_entry(entry)

    def inspect_original_admission(self):
        value = self.host.admission()
        require(type(value) is bool)
        return value

    def verify_original_running(self, opened):
        require(self.host.verify_ready('before', opened))
        return True

    def verify_candidate_ready(self, opened):
        require(self.host.verify_ready('after', opened))
        # The DB is running again. Recheck actual receipts/budgets before
        # opening admission; cached evidence alone cannot prove preservation.
        if self.read_entry()['stage'] != 'complete':
            require(self.host.verify_review_and_budget('live'))
        return True

    def verify_idle(self):
        require(self.host.verify_idle())
        return True

    def verify_all_stopped(self):
        require(self.host.verify_all_stopped())
        return True

    def verify_candidate_selected(self):
        require(self.host.verify_candidate_state())
        require(self.host.verify_effective_units('after'))
        return True

    def verify_restart_prerequisites(self, plan):
        self.assert_lease_and_plan(plan)
        entry = self.read_entry()
        if entry is None:
            require(self.mode == 'apply')
            require(self.host.verify_review_and_budget('live'))
            return self.window.prepare(self.host.database)
        if not entry['stopAttempted']:
            require(self.host.verify_review_and_budget('live'))
            return self.window.verify('stop')
        require(self.host.verify_review_and_budget('preserved'))
        stage = entry['stage']
        action = ('finish' if self.mode == 'finish' or stage in ('started', 'open-intent', 'complete')
                  else 'start' if stage in ('selected', 'start-intent')
                  else 'select')
        return self.window.verify(action)

    def close_owned_admission(self):
        # Closing after a failure must not depend on an unexpired proof.
        self.assert_lease_and_plan(self.plan)
        require(self.host.set_admission(False))
        require(self.host.admission() is False)
        return True

    def open_owned_admission(self):
        self.assert_lease_and_plan(self.plan)
        entry = self.read_entry()
        require(entry is not None and entry['originalAdmissionOpen'])
        if entry['stopAttempted']:
            require(entry['stage'] == 'open-intent')
            self.verify_restart_prerequisites(self.plan)
            self.verify_candidate_selected()
            self.verify_candidate_ready(False)
        else:
            # Original process is still healthy; no old launcher is restarted.
            self.verify_original_running(False)
        require(self.host.set_admission(True))
        require(self.host.admission() is True)
        return True

    def service_guard(self, action):
        self.assert_lease_and_plan(self.plan)
        require(self.host.authorize(copy.deepcopy(self.plan), self.mode))
        require(self.host.admission() is False)
        require(self.host.verify_review_and_budget('live' if action == 'stop' else 'preserved'))
        self.window.verify(action)
        if action == 'stop':
            require(self.host.verify_effective_units('before'))
            self.verify_original_running(False)
            self.verify_idle()
        else:
            require(action == 'start')
            self.verify_candidate_selected()
            self.verify_all_stopped()
        return True

    def selection_guard(self):
        self.assert_lease_and_plan(self.plan)
        require(self.host.authorize(copy.deepcopy(self.plan), self.mode))
        require(self.read_entry()['stage'] == 'select-intent')
        require(self.host.admission() is False)
        require(self.host.verify_review_and_budget('preserved'))
        self.window.verify('select')
        self.verify_all_stopped()
        require(self.host.verify_selectable_state())
        return True

    def select_candidate_closed(self):
        self.selection_guard()
        # Host must execute the verified state-transition module as ecs-user,
        # with the root lease still held and each child guard authenticated.
        worker = self.host if self.transition_worker is None else self.transition_worker
        require(worker.transition_candidate(self.selection_guard))
        require(self.host.verify_candidate_state())
        self.units.select_candidate()
        return self.verify_candidate_selected()

    def stop_original_runtime(self):
        return self.services.stop_original_runtime()

    def start_candidate_once(self):
        return self.services.start_candidate_once()
