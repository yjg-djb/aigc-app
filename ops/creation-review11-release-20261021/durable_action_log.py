"""Single-dispatch action records using the reviewed POSIX journal primitives.

The caller provisions main.root + '-actions' beside its fixed main journal and
holds the old deployment lock for the entire operation. Neither existing claims
nor reopening this log authorize replay. This module never creates/removes roots.
"""
from __future__ import annotations

import hashlib
import json
import re


ACTIONS = frozenset((
    'close-entry', 'stop-timer', 'stop-runtime',
    'candidate-stage', 'candidate-select', 'candidate-start', 'open-candidate',
    'retention-install', 'retention-enable', 'recovery-close-entry', 'recovery-stop-timer',
    'recovery-stop-runtime', 'recovery-select', 'recovery-start', 'recovery-open', 'retention-restore',
    'emergency-close', 'emergency-stop',
    'backup-session', 'backup-app-db', 'backup-identity-db', 'backup-complete',
    *(f'db-{operation}-{role}' for operation in ('create', 'start', 'stop', 'remove')
      for role in ('app-db', 'identity-db')),
    *(f'restore-{role}-{operation}' for operation in ('create', 'start', 'apply', 'remove')
      for role in ('app-db', 'identity-db')),
))
HEX = re.compile(r'[0-9a-f]{64}\Z')
NAME = re.compile(r'action-([0-9]{6})\.json\Z')


class ActionRefused(Exception):
    def __init__(self):
        super().__init__('REVIEW11_ACTION_LOG_REFUSED_RECOVERY_REQUIRED')


def require(ok):
    if ok is not True:
        raise ActionRefused()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


class DurableActionLog:
    """Bounded append-only claims/results; all metadata is public hashes/IDs.

    main_journal and journal_module MUST be the same reviewed module instance;
    external_guard checks old C.Progress lock, live lease/window and source pins.
    claim acknowledgement only exists in the process that created it. After any
    failure the handle is poisoned and cannot dispatch another action.
    """
    def __init__(self, main_journal, journal_module, external_guard):
        self._closed = False
        self._poisoned = False
        self._opened_existing = False
        self._fresh = None
        self._store = None
        try:
            require(type(main_journal) is journal_module.ReleaseJournal and callable(external_guard))
            self.main, self.J, self.external_guard = main_journal, journal_module, external_guard
            self._main_binding = dict(main_journal.binding)
            self.execution_id = self._main_binding['execution_id']
            self._main_root = main_journal.root
            main_journal.read_state()
            require(external_guard() is True)
            main_pin = digest({'root': self._main_root, 'binding': self._main_binding,
                               'rootBindingSha256': main_journal._root_binding})
            outer = self

            class Store(journal_module.ReleaseJournal):
                def _load(store):
                    names = set(__import__('os').listdir(store._parent)) - {'owner.lock'}
                    require(all(NAME.fullmatch(n) is not None for n in names) and len(names) <= 2 * len(ACTIONS))
                    ordered = sorted(names)
                    require(ordered == [f'action-{i:06d}.json' for i in range(1, len(names) + 1)])
                    state = {'uncertain': False, 'lastSha256': '0' * 64,
                             'actions': [], 'pending': None, 'results': {}}
                    snapshot = {}
                    for name in ordered:
                        raw, meta = store._read(name)
                        snapshot[name] = (meta, journal_module.sha(raw))
                        try:
                            payload = store._record(raw, 'action', state['lastSha256'])
                            require(type(payload) is dict and set(payload) == {'mainPin', 'kind', 'action', 'metadata'}
                                    and payload['mainPin'] == main_pin)
                            action, kind = payload['action'], payload['kind']
                            require(type(action) is str and action in ACTIONS)
                            outer._metadata(action, kind, payload['metadata'])
                            if kind == 'claim':
                                require(state['pending'] is None and action not in state['actions'])
                                state['actions'].append(action)
                                state['pending'] = action
                            else:
                                require(kind == 'result' and state['pending'] == action)
                                state['pending'] = None
                                state['results'][action] = payload['metadata']
                        except BaseException:
                            state['uncertain'] = True
                        state['lastSha256'] = journal_module.sha(raw)
                    return state, snapshot

            binding = journal_module.Binding(**self._main_binding)
            self._main_pin = main_pin
            self._store = Store(self._main_root + '-actions', binding, owner_uid=main_journal.owner_uid)
            self._opened_existing = bool(self._store._snapshot)
            self.recheck()
        except BaseException:
            self.close()
            raise ActionRefused() from None

    @staticmethod
    def _metadata(action, kind, metadata):
        require(type(metadata) is dict)
        if kind == 'claim':
            require(set(metadata) == {'scopeSha256'} and type(metadata['scopeSha256']) is str
                    and HEX.fullmatch(metadata['scopeSha256']) is not None)
        else:
            keys = {'verified', 'resultSha256'}
            if action.startswith('db-create-'):
                keys |= {'containerId', 'role'}
                require(metadata.get('role') in ('app-db', 'identity-db')
                        and action == 'db-create-' + metadata['role']
                        and type(metadata.get('containerId')) is str
                        and HEX.fullmatch(metadata['containerId']) is not None)
            require(kind == 'result' and set(metadata) == keys and metadata['verified'] is True
                    and type(metadata['resultSha256']) is str and HEX.fullmatch(metadata['resultSha256']) is not None)
        require(len(canonical(metadata)) <= 1024)

    def recheck(self):
        try:
            require(not self._closed and not self._poisoned)
            require(self.main.root == self._main_root and self.main.binding == self._main_binding)
            require(self.execution_id == self._main_binding['execution_id'])
            self.main.read_state()
            require(digest({'root': self.main.root, 'binding': self.main.binding,
                            'rootBindingSha256': self.main._root_binding}) == self._main_pin)
            require(self.external_guard() is True)
            self._store._unchanged()
            return True
        except BaseException:
            self._poisoned = True
            raise ActionRefused() from None

    def _write(self, kind, action, metadata):
        self.recheck()
        require(not self._opened_existing and not self._store._state['uncertain']
                and self.main._claim_acknowledged_here is True)
        require(type(action) is str and action in ACTIONS)
        self._metadata(action, kind, metadata)
        state = self._store._state
        if kind == 'claim':
            require(state['pending'] is None and action not in state['actions'] and self._fresh is None)
        else:
            require(state['pending'] == action and self._fresh == action)
        index = len(self._store._snapshot) + 1
        result = self._store._create(f'action-{index:06d}.json', 'action',
            {'mainPin': self._main_pin, 'kind': kind, 'action': action, 'metadata': metadata},
            'EVENT_OUTCOME_UNKNOWN')
        self.recheck()
        self._fresh = action if kind == 'claim' else None
        return result

    def claim(self, action, public_metadata):
        try:
            result = self._write('claim', action, public_metadata)
            return {'freshDispatchClaim': True, 'claimSha256': result['recordSha256']}
        except BaseException:
            self._poisoned = True
            raise ActionRefused() from None

    def record(self, action, public_metadata):
        try:
            return self._write('result', action, public_metadata)
        except BaseException:
            self._poisoned = True
            raise ActionRefused() from None

    def read_state(self):
        self.recheck()
        return json.loads(canonical({**self._store._state, 'dispatchAuthorized': False,
                                    'reopenedReadOnly': self._opened_existing}))

    def guard(self):
        return self.recheck()

    def close(self):
        self._closed = True
        if self._store is not None:
            self._store.close()


if __name__ == '__main__':
    raise SystemExit('REVIEW11_ACTION_LOG_LIBRARY_ONLY_NO_SERVER_ENTRY')
