"""Read-only inventory before the six-file crowdfunding cover release. Never switches services."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import stat
import subprocess
import sys

EXPECTED = None  # Sealed by prepare-release.py from observed receipts and committed source.
ID = '34bcd68236c945dcaa6c181b1d505867'
PREFIX = 'ido-mobile-candidate-v1-' + ID + '-'
RUNTIME = Path('/srv/ido-mobile-candidate-v1/creation-review33-20261108-v7')
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'}


def require(value, code):
    if not value:
        raise ValueError(code)


def run(args, data=None):
    result = subprocess.run(args, input=data, capture_output=True, timeout=25, env=ENV)
    require(result.returncode == 0, 'PREFLIGHT_COMMAND_FAILED')
    return result.stdout


def docker(*args, data=None):
    return run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], data)


def read(path, limit=4000000):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_size <= limit, 'PREFLIGHT_FILE_TYPE')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            return stream.read(limit + 1)
    finally:
        os.close(fd)


def pins_match(actual):
    return all(actual.get(key) == EXPECTED[key] for key in ('manifestSha256', 'templateSha256', 'apiImage', 'agentImage', 'sourceFiles', 'schema'))


def main():
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'PREFLIGHT_WRONG_HOST')
    actual = {}
    for key, name in (('manifestSha256', 'ai-deployment-manifest.json'), ('templateSha256', 'runtime/linux-runtime-template.json')):
        actual[key] = hashlib.sha256(read(RUNTIME / name)).hexdigest()
    rows = json.loads(docker('container', 'inspect', PREFIX + 'api', PREFIX + 'agent', PREFIX + 'app-db'))
    require(len(rows) == 3, 'PREFLIGHT_CONTAINER_COUNT')
    require(all(row['State']['Running'] is True for row in rows), 'PREFLIGHT_SERVICE_NOT_RUNNING')
    containers = {}
    for row in rows:
        role = row['Name'].removeprefix('/' + PREFIX)
        require(role in ('api', 'agent', 'app-db') and role not in containers, 'PREFLIGHT_CONTAINER_IDENTITY')
        containers[role] = {'image': row['Image'], 'running': row['State']['Running'], 'restarts': row['RestartCount'],
                            'health': row['State'].get('Health', {}).get('Status', 'not-configured')}
    actual['apiImage'], actual['agentImage'] = containers['api']['image'], containers['agent']['image']
    names = json.dumps(list(EXPECTED['sourceFiles']))
    program = "import {readFileSync} from 'node:fs'; import {createHash} from 'node:crypto'; const names=" + names + "; console.log(JSON.stringify(Object.fromEntries(names.map(n=>[n,createHash('sha256').update(readFileSync('/app/'+n)).digest('hex')]))));"
    actual['sourceFiles'] = json.loads(docker('exec', '--user=1000:1000', PREFIX + 'api', 'node', '--input-type=module', '-e', program))
    sql = b"""begin isolation level repeatable read read only;
set local statement_timeout='8s';
set local lock_timeout='2s';
select json_build_object('schema',(select max(id) from public.app_schema_migrations),
 'systemIdentifier',(select system_identifier::text from pg_control_system()),
 'databaseOid',(select oid::text from pg_database where datname=current_database()),
 'activeAiJobs',(select count(*) from public.ai_generation_jobs where status in ('queued','processing','cancel_requested')),
 'policyV6Ready',exists(select 1 from public.agent_model_allowances where id='ai-staging-20261108-v6-34bcd682' and policy_sha256='4dff895bf24c4298ce7c41f67b4d702bbbbe8a511957b175ea76875d4c73381d' and not revoked));
rollback;
"""
    database = json.loads(docker('exec', '-i', '--user=postgres', PREFIX + 'app-db', 'psql', '-X', '--no-password', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'ido_mobile_candidate_' + ID, '-qAt', data=sql))
    actual['schema'] = database['schema']
    gate = json.loads(read(RUNTIME / 'admission/open.json', 1024))
    admission_open = gate == {'executionId': ID, 'format': 'ido-ai-admission-v1', 'open': True}
    operation = PRIVATE / 'creation-review33-plan-b-20261109-v2'
    completed = (operation / 'complete.json').is_file()
    failures = [n for n in ('failure.json', 'recovery-required.json', 'recovered-old.json') if (operation / n).exists()]
    units = run(['/usr/bin/systemctl', 'list-units', '--all', '--no-legend', '--plain', 'ido*']).decode().splitlines()
    units = [dict(zip(('unit', 'load', 'active', 'sub'), line.split()[:4])) for line in units if len(line.split()) >= 4]
    matched = pins_match(actual) and admission_open and completed and not failures and database['policyV6Ready'] is True
    matched = matched and database['systemIdentifier'] == '7683155203019587622' and database['databaseOid'] == '16384'
    report = dict(status='crowdfunding-baseline-matched' if matched else 'crowdfunding-baseline-needs-review',
                  readOnly=True, serverChanged=False, mobileBuilds=0, containers=containers, actual=actual,
                  admissionOpen=admission_open, previousSwitchComplete=completed, previousSwitchFailures=failures,
                  database=database, units=units, freeDiskGiB=round(shutil.disk_usage('/var/lib/docker').free / 1024 ** 3, 1))
    print(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2))
    return 0 if matched else 2


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) and re.fullmatch(r'PREFLIGHT_[A-Z_]+', str(error)) else type(error).__name__
        print(json.dumps(dict(status='crowdfunding-preflight-incomplete', code=code, readOnly=True, serverChanged=False)))
        sys.exit(1)
