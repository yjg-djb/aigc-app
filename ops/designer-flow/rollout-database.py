"""One additive schema installation, preceded by an immutable application DB dump."""
import hashlib
import os
import subprocess

ID = '34bcd68236c945dcaa6c181b1d505867'
DATABASE = 'ido_mobile_candidate_' + ID
CHECKSUM = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
PRESENT = "SELECT json_build_object('present',to_regnamespace('designer_generation') IS NOT NULL);"
VERSION = "SELECT json_build_object('versions',json_agg(v ORDER BY version)) FROM designer_generation.schema_version v;"
SIZE = "SELECT json_build_object('bytes',pg_database_size(current_database()));"


def require(ok, code='DESIGNER_SCHEMA_ROLLOUT_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def query(host, sql):
    host.db.allowed[sql] = 'json'
    return host.db.database(sql)


def status(host):
    present = query(host, PRESENT)
    require(present in ({'present': True}, {'present': False}))
    if present['present']:
        require(query(host, VERSION) == {'versions': [{'version': 1, 'checksum': CHECKSUM}]},
                'DESIGNER_SCHEMA_CHECKSUM_MISMATCH')
    return present['present']


def backup(host):
    host.guard()
    bound = host.db.binding(host.reader.read())
    size = query(host, SIZE)['bytes']
    require(type(size) is int and 0 < size < 4 * 1024**3, 'BACKUP_SIZE_REVIEW_REQUIRED')
    disk = os.statvfs(host.folder)
    require(disk.f_bavail * disk.f_frsize >= size * 2 + 512 * 1024**2, 'BACKUP_DISK_SPACE_REQUIRED')
    path = host.folder / 'app-before.dump'
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o400)
    try:
        with os.fdopen(fd, 'wb', closefd=False) as stream:
            result = subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock',
                'exec', '--user', 'postgres', bound[0], 'pg_dump', '--no-password',
                '-h', '/var/run/postgresql', '-U', 'postgres', '-d', DATABASE,
                '--format=custom'], stdout=stream, stderr=subprocess.PIPE, timeout=180, check=False)
            stream.flush()
            os.fsync(fd)
        require(result.returncode == 0 and os.fstat(fd).st_size > 0, 'DATABASE_BACKUP_FAILED')
    finally:
        os.close(fd)
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        require(stream.read(5) == b'PGDMP', 'DATABASE_BACKUP_FORMAT_INVALID')
        stream.seek(0)
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
        stream.seek(0)
        checked = subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock',
            'exec', '-i', '--user', 'postgres', bound[0], 'pg_restore', '--list'],
            stdin=stream, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=30, check=False)
    require(checked.returncode == 0, 'DATABASE_BACKUP_CATALOG_INVALID')
    require(host.db.binding(host.reader.read()) == bound, 'DATABASE_BINDING_CHANGED')
    host.record('database-backup', {'file': path.name, 'sha256': digest.hexdigest(),
        'bytes': path.stat().st_size, 'catalogValidated': True, 'restoreRehearsed': False,
        'automaticRestore': False})


def install(host, sql):
    host.guard()
    already = status(host)
    backup(host)
    if not already:
        bound = host.db.binding(host.reader.read())
        host.record('schema-install-claim', {'checksum': CHECKSUM, 'retry': False})
        # No secret is read or passed: use the bound DB container's local socket.
        result = host.C.docker(['exec', '-i', '--user', 'postgres', bound[0],
            'psql', '-X', '--no-password', '-h', '/var/run/postgresql', '-U', 'postgres',
            '-d', DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'], sql, timeout=45, limit=8192)
        require(result.strip() == b'designer-generation-installed', 'SCHEMA_INSTALL_RESULT_UNCONFIRMED')
        require(host.db.binding(host.reader.read()) == bound, 'DATABASE_BINDING_CHANGED')
    require(status(host) is True)
    host.record('schema-verified', {'checksum': CHECKSUM, 'alreadyPresent': already,
        'extensionRetainedOnRuntimeRollback': True, 'historicalMigrationsRewritten': False})


def recovery_status(host):
    # A failed transaction leaves no extension. A successful one remains inert
    # under the old API; never drop new intent/evidence tables during rollback.
    return {'present': status(host), 'automaticDatabaseRestore': False}
