"""Partial, bounded lifecycle facts from two separately sealed read-only modules.

The wrapper authenticates module bytes. This function does not authenticate the
current deployment, execute host modules, acquire locks or grant build permission.
"""
import datetime
import os
from pathlib import PurePosixPath
import socket
import sys

HOST = 'ido-staging-app-01'
ID = '34bcd68236c945dcaa6c181b1d505867'
MAIN = 'ido-mobile-candidate-v1.service'
UNITS = (MAIN, 'ido-mobile-candidate-v1-recovery.service', 'ido-alipay-signer.service',
         'ido-creation-review33-retention-' + ID + '.service',
         'ido-creation-review33-retention-' + ID + '.timer',
         'ido-creation-review32-retention-' + ID + '.service',
         'ido-creation-review32-retention-' + ID + '.timer',
         'ido-db-backup-' + ID + '.service', 'ido-db-backup-' + ID + '.timer',
         'nginx.service', 'certbot.service', 'certbot.timer', 'docker.service')
SPECS = {
    'ownerState': ('/var/lib/ido-mobile-candidate-v1/state.json', 16384),
    'deploymentProgress': ('/var/lib/ido-ai-deployment-' + ID + '/progress.json', 4194304),
}
PRIOR_TEMPLATE = 'df4d9b30d3b4ffb855e209452813d18245506a08355cce4d7f112b7b917fae44'
PRIOR_RETURN_SHA256 = '921da58917d135e91b92489e4fb00756f3ba9e2c460a459a0a33be66df3795f2'
ORIGINAL_COMMON_SHA256 = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'
LIFECYCLE_CODES = frozenset(('LIFECYCLE_DUPLICATE_JSON_KEY', 'LIFECYCLE_NONFINITE_JSON',
    'LIFECYCLE_UNIT_SCOPE', 'LIFECYCLE_COMMAND_FAILED', 'LIFECYCLE_COMMAND_LIMIT',
    'LIFECYCLE_UNIT_FIELDS', 'LIFECYCLE_UNIT_CONTROL_CHAR', 'LIFECYCLE_UNIT_IDENTITY',
    'LIFECYCLE_REQUIRED_UNIT_FIELD', 'LIFECYCLE_PATH', 'LIFECYCLE_DIRECTORY_METADATA',
    'LIFECYCLE_PRIVATE_DIRECTORY_METADATA', 'LIFECYCLE_FILE_METADATA',
    'LIFECYCLE_FILE_CHANGED', 'LIFECYCLE_DIRECTORY_CHANGED', 'LIFECYCLE_STATE_SHAPE',
    'LIFECYCLE_STATE_BINDING', 'LIFECYCLE_STATE_RESOURCES', 'LIFECYCLE_RESOURCE_ID',
    'LIFECYCLE_PENDING', 'LIFECYCLE_STOPPED_RESOURCES', 'LIFECYCLE_READY_RESOURCES',
    'LIFECYCLE_PROGRESS_SHAPE'))
DIRECTORY_CHECKS = {'isDirectory', 'ownerUidAllowed', 'notGroupOrOtherWritable'}
PRIVATE_CHECKS = DIRECTORY_CHECKS | {'privateOwnerUidKnown', 'privateOwnerUidMatches', 'privateMode0700'}
FILE_CHECKS = {'isRegularFile', 'ownerUidKnown', 'ownerUidMatches', 'linkCountOne',
               'mode0600', 'sizeWithinOldObserverLimit'}


class Refused(ValueError):
    pass


def require(ok, code):
    if not ok:
        raise Refused(code)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def safe_error(error, lifecycle, fallback):
    # Even a forged Refusal containing arbitrary exception text cannot leak it.
    return str(error) if type(error) is lifecycle.Refusal and str(error) in LIFECYCLE_CODES else fallback


def expected_paths(path):
    parts = PurePosixPath(path).parts
    return ['/' if n == 1 else str(PurePosixPath(*parts[:n])) for n in range(1, len(parts)+1)]


def eligible(role, chain):
    """Exact metadata contract; only the historical progress size is an exception.

    This is a pre-read gate, never a substitute for safe_file's fresh fd checks.
    """
    path, limit = SPECS[role]
    require(type(chain) is dict and chain.get('path') == path, 'DETAIL_METADATA_CONTRACT')
    require(chain.get('pathWalkComplete') is True and chain.get('descendantsUnobserved') is False
            and chain.get('metadataStable') is True, 'DETAIL_METADATA_INCOMPLETE_OR_CHANGED')
    expected = chain.get('expected')
    require(type(expected) is dict, 'DETAIL_METADATA_CONTRACT')
    uid = expected.get('ownerUid')
    require(type(uid) is int and (uid > 0 if role == 'ownerState' else uid == 0), 'DETAIL_METADATA_OWNER')
    old_limit = 16384 if role == 'ownerState' else 65536
    require(expected.get('ownerUidSource') == ('pwd:ecs-user' if role == 'ownerState' else 'fixed-root')
            and expected.get('privateDirMode') == '0700' and expected.get('fileMode') == '0600'
            and expected.get('oldObserverLimit') == old_limit, 'DETAIL_METADATA_CONTRACT')
    if role == 'deploymentProgress':
        require(expected.get('originalWriterReadLimit') == limit, 'DETAIL_METADATA_CONTRACT')
    nodes = chain.get('nodes')
    paths = expected_paths(path)
    require(type(nodes) is list and len(nodes) == len(paths), 'DETAIL_METADATA_CONTRACT')
    legacy_warning = False
    for index, (node, target) in enumerate(zip(nodes, paths)):
        position = 'file' if index == len(nodes)-1 else 'private-directory' if index == len(nodes)-2 else 'ancestor'
        require(type(node) is dict and node.get('path') == target and node.get('position') == position,
                'DETAIL_METADATA_CONTRACT')
        require(node.get('identityStable') is True, 'DETAIL_METADATA_INCOMPLETE_OR_CHANGED')
        checks = node.get('checks')
        names = FILE_CHECKS if position == 'file' else PRIVATE_CHECKS if position == 'private-directory' else DIRECTORY_CHECKS
        if position == 'file' and role == 'deploymentProgress':
            names = names | {'sizeWithinOriginalWriterReadLimit'}
        require(type(checks) is dict and set(checks) == names and all(type(v) is bool for v in checks.values()),
                'DETAIL_METADATA_CONTRACT')
        data = node.get('metadata')
        require(type(data) is dict and set(data) == {'type', 'mode', 'uid', 'gid', 'nlink', 'size'}
                and all(type(data[k]) is int and data[k] >= 0 for k in ('uid', 'gid', 'nlink', 'size')),
                'DETAIL_METADATA_CONTRACT')
        if position == 'file':
            require(data['type'] == 'regular' and data['mode'] == '0600' and data['uid'] == uid
                    and data['nlink'] == 1 and 0 < data['size'] <= limit, 'DETAIL_FILE_METADATA_UNSAFE')
            if role == 'deploymentProgress' and data['size'] > old_limit:
                require(checks['sizeWithinOldObserverLimit'] is False, 'DETAIL_METADATA_CONTRACT')
                legacy_warning = True
        else:
            require(data['type'] == 'directory' and data['uid'] in (0, uid), 'DETAIL_DIRECTORY_METADATA_UNSAFE')
            mode = data['mode']
            require(type(mode) is str and len(mode) == 4 and all(c in '01234567' for c in mode),
                    'DETAIL_METADATA_CONTRACT')
            require(not int(mode, 8) & 0o022, 'DETAIL_DIRECTORY_METADATA_UNSAFE')
            if position == 'private-directory':
                require(data['uid'] == uid and mode == '0700', 'DETAIL_DIRECTORY_METADATA_UNSAFE')
        for name, value in checks.items():
            if role == 'deploymentProgress' and position == 'file' and name == 'sizeWithinOldObserverLimit' and legacy_warning:
                continue
            require(value is True, 'DETAIL_METADATA_CHECK_FAILED')
    issues = chain.get('issues')
    require(type(issues) is list, 'DETAIL_METADATA_CONTRACT')
    allowed = [{'path': path, 'code': 'METADATA_OLD_OBSERVER_SIZE'}] if legacy_warning else []
    require(issues == allowed, 'DETAIL_METADATA_ISSUES')
    require(chain.get('oldObserverMetadataCompatible') is (not legacy_warning), 'DETAIL_METADATA_CONTRACT')
    return uid, legacy_warning


def observe(metadata_module, lifecycle_module):
    M, L = metadata_module, lifecycle_module
    require(sys.platform == 'linux' and os.geteuid() == 0 and os.getegid() == 0
            and socket.gethostname().split('.')[0] == HOST, 'DETAIL_WRONG_HOST')
    require(tuple(L.UNITS) == UNITS and L.MAIN == MAIN and str(L.STATE) == SPECS['ownerState'][0]
            and str(L.PROGRESS) == SPECS['deploymentProgress'][0], 'DETAIL_MODULE_CONTRACT')
    report = dict(format='ido-launch0149-lifecycle-detail-v1', status='lifecycle-detail-with-blockers',
                  startedAt=now(), units={}, files={}, metadata=None, blockers=[], legacyObservationWarnings=[],
                  coreSnapshotStable=False, recheckedUnits=[], allUnitStatesContinuouslyProtected=False,
                  baselineReauthenticated=False, authorityAuthenticated=False, unitFilesAuthenticated=False,
                  writerQuiescenceVerified=False, lockAcquired=False, continuouslyProtected=False,
                  buildReady=False, deploymentReady=False, servicesChanged=False, databaseWrites=0,
                  credentialFilesRead=False, environmentRead=False, successfullyReadTargetStateFiles=0,
                  successfulStateFileReads=0, targetStateFileReadAttempts=0,
                  refusedReadMayHaveConsumedContent=False,
                  readCountMeaning='successful-counts-mean-safe_file-returned;attempts-may-read-before-refusal',
                  filesWritten=0, permissionsChanged=False,
                  imageSnapshotRechecked=False, dockerCommands=0, historicalSourceReauthenticated=False,
                  deploymentProgressPurpose='historical-deployment-record-not-current-runtime-manifest',
                  originalProgressReadLimit=dict(bytes=4194304, authenticatedHistoricalModuleSha256=ORIGINAL_COMMON_SHA256,
                      evidenceScope='previously-authenticated-source-not-rechecked-in-this-run'),
                  priorTemplateComparison=dict(status='not-compared', priorTemplateSha256=PRIOR_TEMPLATE,
                      priorReturnSha256=PRIOR_RETURN_SHA256, evidenceScope='match-to-prior-snapshot-only',
                      baselineReauthenticated=False))

    def block(scope, code):
        report['blockers'].append(dict(scope=scope, code=code))

    for unit in UNITS:
        try:
            report['units'][unit] = dict(status='unit-observed', value=L.unit_snapshot(unit), snapshotRechecked=False)
        except Exception as error:
            code = safe_error(error, L, 'DETAIL_UNIT_OBSERVATION_FAILED')
            report['units'][unit] = dict(status='unit-refused', code=code, snapshotRechecked=False)
            block(unit, code)
    paths = None
    try:
        report['metadata'] = M.collect()
        paths = report['metadata']['paths']
        require(type(paths) is dict and set(paths) == set(SPECS), 'DETAIL_METADATA_CONTRACT')
    except Exception:
        paths = None
        block('metadata', 'DETAIL_METADATA_COLLECTION_FAILED')

    read_success = {}
    for role, (path, limit) in SPECS.items():
        row = report['files'][role] = dict(status='file-unread', path=path, readLimit=limit, snapshotRechecked=False,
                                          readAttempted=False, readCompleted=False,
                                          recheckAttempted=False, recheckCompleted=False)
        if paths is None:
            row.update(status='file-skipped', code='DETAIL_METADATA_UNAVAILABLE')
            block(role, row['code'])
            continue
        try:
            uid, legacy = eligible(role, paths[role])
        except Refused as error:
            row.update(status='file-skipped', code=str(error))
            block(role, row['code'])
            continue
        except Exception:
            row.update(status='file-skipped', code='DETAIL_METADATA_CONTRACT')
            block(role, row['code'])
            continue
        if legacy:
            report['legacyObservationWarnings'].append(dict(scope=role, code='LEGACY_OBSERVER_64K_LIMIT_ONLY',
                                                            oldLimit=65536, originalWriterReadLimit=4194304))
        try:
            if role == 'ownerState':
                require(M.owner_uid() == uid, 'DETAIL_OWNER_ACCOUNT_CHANGED')
            report['targetStateFileReadAttempts'] += 1
            row['readAttempted'] = True
            raw = L.safe_file(path, uid, limit)
            row['readCompleted'] = True
            report['successfullyReadTargetStateFiles'] += 1
            report['successfulStateFileReads'] += 1
            observation = L.state_snapshot(raw) if role == 'ownerState' else L.progress_snapshot(raw)
            row.update(status='file-observed', observation=observation)
            read_success[role] = (uid, L.sha(raw))
        except Exception as error:
            if report['targetStateFileReadAttempts'] > report['successfulStateFileReads']:
                report['refusedReadMayHaveConsumedContent'] = True
            code = 'DETAIL_OWNER_ACCOUNT_CHANGED' if type(error) is Refused and str(error) == 'DETAIL_OWNER_ACCOUNT_CHANGED' else safe_error(error, L, 'DETAIL_FILE_READ_FAILED')
            row.update(status='file-refused', code=code)
            block(role, code)

    main_stable = False
    try:
        last = L.unit_snapshot(MAIN)
        first = report['units'][MAIN]
        if first['status'] != 'unit-observed':
            report['mainRecheck'] = dict(status='unit-observed-without-initial-comparison', value=last)
        elif first['value'] != last:
            report['mainRecheck'] = dict(status='unit-changed', value=last)
            block(MAIN, 'DETAIL_MAIN_CHANGED')
        else:
            first['snapshotRechecked'] = True
            report['mainRecheck'] = dict(status='unit-rechecked')
            main_stable = True
        report['recheckedUnits'] = [MAIN]
    except Exception as error:
        code = safe_error(error, L, 'DETAIL_MAIN_RECHECK_FAILED')
        report['mainRecheck'] = dict(status='unit-refused', code=code)
        block(MAIN, code)
    for role, (uid, original_sha) in read_success.items():
        path, limit = SPECS[role]
        row = report['files'][role]
        try:
            if role == 'ownerState':
                require(M.owner_uid() == uid, 'DETAIL_OWNER_ACCOUNT_CHANGED')
            report['targetStateFileReadAttempts'] += 1
            row['recheckAttempted'] = True
            raw = L.safe_file(path, uid, limit)
            row['recheckCompleted'] = True
            report['successfulStateFileReads'] += 1
            require(L.sha(raw) == original_sha, 'DETAIL_FILE_CONTENT_CHANGED')
            row['snapshotRechecked'] = True
        except Exception as error:
            if report['targetStateFileReadAttempts'] > report['successfulStateFileReads']:
                report['refusedReadMayHaveConsumedContent'] = True
            code = str(error) if type(error) is Refused and str(error) in ('DETAIL_OWNER_ACCOUNT_CHANGED', 'DETAIL_FILE_CONTENT_CHANGED') else safe_error(error, L, 'DETAIL_FILE_RECHECK_FAILED')
            row.pop('observation', None)
            row.update(status='file-recheck-refused', code=code)
            block(role, code)
    state = report['files']['ownerState']
    if state['snapshotRechecked']:
        current = state['observation']['value']['runtimeTemplateSha256']
        matches = current == PRIOR_TEMPLATE
        report['priorTemplateComparison'].update(status='matches-prior-snapshot' if matches else 'differs-from-prior-snapshot',
                                                   observedOwnerTemplateSha256=current, matches=matches)
        if not matches:
            block('ownerState', 'DETAIL_OWNER_TEMPLATE_DIFFERS_FROM_PRIOR_SNAPSHOT')
    files_stable = all(row['snapshotRechecked'] for row in report['files'].values())
    # Any item failed => no overall stable-success assertion, even if the core
    # subset happened to compare equal. Other units were observed only once.
    report['coreSnapshotStable'] = main_stable and files_stable and not report['blockers']
    if not report['blockers']:
        report['status'] = 'lifecycle-detail-observed'
    report['completedAt'] = now()
    return report
