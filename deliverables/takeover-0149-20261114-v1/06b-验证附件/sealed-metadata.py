"""Fixed-path metadata diagnosis only; never open target files for content."""
import datetime
import errno
import json
import os
import pwd
import socket
import stat
import sys

HOST = 'ido-staging-app-01'
SPECS = {
    'ownerState': ('/var/lib/ido-mobile-candidate-v1/state.json', 16384),
    'deploymentProgress': ('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/progress.json', 65536),
}
ORIGINAL_PROGRESS_READ_LIMIT = 4194304
OUTPUT_LIMIT = 32768


class Refused(ValueError):
    pass


def require(ok, code):
    if not ok:
        raise Refused(code)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def host_guard():
    require(sys.platform == 'linux' and hasattr(os, 'O_PATH'), 'METADATA_LINUX_REQUIRED')
    require(os.geteuid() == 0 and os.getegid() == 0
            and socket.gethostname().split('.')[0] == HOST, 'METADATA_WRONG_HOST')


def owner_uid():
    # NSS account lookup is allowed; neither fixed target file is read here.
    value = pwd.getpwnam('ecs-user').pw_uid
    require(type(value) is int and value > 0, 'METADATA_OWNER_UID_UNAVAILABLE')
    return value


def type_name(mode):
    for predicate, label in ((stat.S_ISREG, 'regular'), (stat.S_ISDIR, 'directory'),
                             (stat.S_ISLNK, 'symlink'), (stat.S_ISFIFO, 'fifo'),
                             (stat.S_ISSOCK, 'socket'), (stat.S_ISCHR, 'character-device'),
                             (stat.S_ISBLK, 'block-device')):
        if predicate(mode):
            return label
    return 'unknown'


def metadata(info):
    return dict(type=type_name(info.st_mode), mode=format(stat.S_IMODE(info.st_mode), '04o'),
                uid=info.st_uid, gid=info.st_gid, nlink=info.st_nlink, size=info.st_size)


def identity(info):
    # Device/inode/timestamps remain internal and are never public identifiers.
    return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid,
            info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def directory_identity(info):
    # Match the existing reader: unrelated child activity is not path replacement.
    return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid)


def error_code(error):
    return {errno.ENOENT: 'METADATA_PATH_MISSING', errno.ENOTDIR: 'METADATA_NOT_DIRECTORY',
            errno.ELOOP: 'METADATA_LINK_REFUSED', errno.EACCES: 'METADATA_ACCESS_REFUSED',
            errno.EPERM: 'METADATA_ACCESS_REFUSED'}.get(error.errno, 'METADATA_IO_FAILED')


def checks(info, position, uid, limit, progress):
    if position == 'file':
        result = dict(isRegularFile=stat.S_ISREG(info.st_mode), ownerUidKnown=uid is not None,
                      ownerUidMatches=uid is not None and info.st_uid == uid,
                      linkCountOne=info.st_nlink == 1, mode0600=stat.S_IMODE(info.st_mode) == 0o600,
                      sizeWithinOldObserverLimit=0 < info.st_size <= limit)
        if progress:
            result['sizeWithinOriginalWriterReadLimit'] = 0 < info.st_size <= ORIGINAL_PROGRESS_READ_LIMIT
        return result
    result = dict(isDirectory=stat.S_ISDIR(info.st_mode),
                  ownerUidAllowed=info.st_uid == 0 or uid is not None and info.st_uid == uid,
                  notGroupOrOtherWritable=not bool(info.st_mode & 0o022))
    if position == 'private-directory':
        result.update(privateOwnerUidKnown=uid is not None,
                      privateOwnerUidMatches=uid is not None and info.st_uid == uid,
                      privateMode0700=stat.S_IMODE(info.st_mode) == 0o700)
    return result


CHECK_CODES = {
    'isRegularFile': 'METADATA_FILE_TYPE', 'ownerUidKnown': 'METADATA_OWNER_UID_UNAVAILABLE',
    'ownerUidMatches': 'METADATA_FILE_OWNER', 'linkCountOne': 'METADATA_FILE_LINK_COUNT',
    'mode0600': 'METADATA_FILE_MODE', 'sizeWithinOldObserverLimit': 'METADATA_OLD_OBSERVER_SIZE',
    'sizeWithinOriginalWriterReadLimit': 'METADATA_ORIGINAL_WRITER_SIZE',
    'isDirectory': 'METADATA_DIRECTORY_TYPE', 'ownerUidAllowed': 'METADATA_DIRECTORY_OWNER',
    'notGroupOrOtherWritable': 'METADATA_DIRECTORY_WRITABLE',
    'privateOwnerUidKnown': 'METADATA_OWNER_UID_UNAVAILABLE',
    'privateOwnerUidMatches': 'METADATA_PRIVATE_DIRECTORY_OWNER',
    'privateMode0700': 'METADATA_PRIVATE_DIRECTORY_MODE',
}


def inspect_chain(role, uid):
    require(role in SPECS, 'METADATA_PATH_SCOPE')
    path, limit = SPECS[role]
    expected = dict(ownerUid=uid, ownerUidSource='pwd:ecs-user' if role == 'ownerState' else 'fixed-root',
                    privateDirMode='0700', fileMode='0600', oldObserverLimit=limit)
    if role == 'deploymentProgress':
        expected['originalWriterReadLimit'] = ORIGINAL_PROGRESS_READ_LIMIT
    result = dict(path=path, expected=expected, nodes=[], issues=[], pathWalkComplete=False,
                  descendantsUnobserved=True, metadataStable=False, oldObserverMetadataCompatible=False,
                  directoryIdentityFields=['device', 'inode', 'mode', 'uid', 'gid'],
                  directoryEntriesContinuouslyStable=False)
    held = []
    parent = None
    parts = ['/', *path.strip('/').split('/')]
    current_path = ''
    stable = True

    def issue(public_path, code):
        value = dict(path=public_path, code=code)
        if value not in result['issues']:
            result['issues'].append(value)

    try:
        for index, name in enumerate(parts):
            current_path = '/' if index == 0 else current_path.rstrip('/') + '/' + name
            position = 'file' if index == len(parts)-1 else 'private-directory' if index == len(parts)-2 else 'ancestor'
            row = dict(path=current_path, position=position, metadata=None, checks={}, identityStable=False)
            result['nodes'].append(row)
            try:
                before = os.stat(name, dir_fd=parent, follow_symlinks=False)
                row['metadata'] = metadata(before)
                row['checks'] = checks(before, position, uid, limit, role == 'deploymentProgress')
                for predicate, passed in row['checks'].items():
                    if not passed:
                        issue(current_path, CHECK_CODES[predicate])
                if position != 'file' and not stat.S_ISDIR(before.st_mode):
                    issue(current_path, 'METADATA_DESCENT_REFUSED')
                    stable = False
                    break
                flags = os.O_PATH | os.O_NOFOLLOW | os.O_CLOEXEC
                if position != 'file':
                    flags |= os.O_DIRECTORY
                handle = os.open(name, flags, dir_fd=parent)
                held.append((parent, name, handle, before, row))
                binding = identity if position == 'file' else directory_identity
                if binding(os.fstat(handle)) != binding(before):
                    issue(current_path, 'METADATA_OPEN_IDENTITY_CHANGED')
                    stable = False
                    break
                row['identityStable'] = True
                parent = handle
                if position == 'file':
                    result['pathWalkComplete'] = True
                    result['descendantsUnobserved'] = False
            except OSError as error:
                issue(current_path, error_code(error))
                stable = False
                break
        # Recheck the held objects and their original parent/name bindings.
        for ancestor, name, handle, before, row in reversed(held):
            try:
                binding = identity if row['position'] == 'file' else directory_identity
                unchanged = binding(before) == binding(os.fstat(handle)) == binding(os.stat(name, dir_fd=ancestor, follow_symlinks=False))
                row['identityStable'] = row['identityStable'] and unchanged
                if not unchanged:
                    issue(row['path'], 'METADATA_SNAPSHOT_CHANGED')
                    stable = False
            except OSError as error:
                row['identityStable'] = False
                issue(row['path'], error_code(error))
                stable = False
    finally:
        for _, _, handle, _, _ in reversed(held):
            os.close(handle)
    result['metadataStable'] = stable and result['pathWalkComplete']
    result['oldObserverMetadataCompatible'] = (result['metadataStable'] and not result['issues'])
    result['status'] = 'metadata-observed' if result['oldObserverMetadataCompatible'] else 'metadata-with-blockers'
    return result


def collect():
    host_guard()
    started = now()
    try:
        uid = owner_uid()
    except Exception:
        uid = None
    paths = {'ownerState': inspect_chain('ownerState', uid),
             'deploymentProgress': inspect_chain('deploymentProgress', 0)}
    compatible = all(value['oldObserverMetadataCompatible'] for value in paths.values())
    return dict(format='ido-launch0149-lifecycle-file-metadata-v1',
                status='metadata-observed' if compatible else 'metadata-with-blockers',
                startedAt=started, completedAt=now(), paths=paths,
                contentsRead=False, targetFilesOpenedForContent=0, credentialFilesRead=False,
                systemAccountLookup=True, authorityAuthenticated=False, writerQuiescenceVerified=False,
                continuouslyProtected=False, crossPathAtomic=False, lockAcquired=False,
                servicesChanged=False, databaseWrites=0, filesWritten=0, permissionsChanged=False,
                deploymentReady=False, buildReady=False)


def main():
    try:
        require(sys.argv[1:] == ['inspect'], 'METADATA_ARGUMENTS')
        report = collect()
        raw = (json.dumps(report, sort_keys=True, separators=(',', ':')) + '\n').encode()
        require(len(raw) <= OUTPUT_LIMIT, 'METADATA_OUTPUT_LIMIT')
        sys.stdout.buffer.write(raw)
        return 0 if report['status'] == 'metadata-observed' else 1
    except Exception as error:
        code = str(error) if type(error) is Refused and str(error) in ('METADATA_ARGUMENTS', 'METADATA_LINUX_REQUIRED', 'METADATA_WRONG_HOST', 'METADATA_OUTPUT_LIMIT') else 'METADATA_DIAGNOSTIC_FAILED'
        print(json.dumps(dict(format='ido-launch0149-lifecycle-file-metadata-v1', status='metadata-refused',
                              code=code, contentsRead=False, servicesChanged=False, databaseWrites=0,
                              permissionsChanged=False, authorityAuthenticated=False,
                              writerQuiescenceVerified=False, deploymentReady=False, buildReady=False)))
        return 1


if __name__ == '__main__':
    sys.exit(main())
