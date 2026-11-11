# Review source commit: 8fcb90a9f3e35e64db7287283e0d20ef75f38a37
"""Configure/test only the API lineage. Reuse the two already uploaded, reviewed files."""
import copy
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess

DOMAIN = 'api.fcztcx.com'
NAME = 'ido-production-api'
BASE = Path('/etc/letsencrypt')
LINEAGE = BASE / 'live' / NAME
HOOK = '/etc/nginx/ido-production-api/renew-api-certificate.sh'
SERVER = 'https://acme-v02.api.letsencrypt.org/directory'
WEBROOT = '/var/lib/letsencrypt/ido-production-api'
OP = Path('/var/lib/ido-api-renewal-20261111-v1')


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def load_reviewed(name, size, digest):
    path = Path('/home/ecs-user') / name
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size == size, 'UPLOADED_FILE_SIZE_CHANGED')
        raw = stream.read(size + 1)
    require(hashlib.sha256(raw).hexdigest() == digest, 'UPLOADED_FILE_DIGEST_CHANGED')
    scope = {'__name__': 'ido_renewal_reviewed_dependency', '__file__': str(path)}
    exec(compile(raw, str(path), 'exec'), scope)
    return scope


def command():
    return ['/usr/bin/certbot', 'reconfigure', '--non-interactive', '--cert-name', NAME,
            '--deploy-hook', HOOK, '--run-deploy-hooks', '--no-directory-hooks', '--config', '/dev/null']


def validate_effective_config(argv):
    from certbot._internal import cli
    from certbot._internal.plugins import disco
    cfg = cli.prepare_and_parse_args(disco.PluginsRegistry.find_all(), argv[1:])
    require(cfg.verb == 'reconfigure' and cfg.certname == NAME and not cfg.quiet
            and cfg.installer is None and not cfg.pre_hook and not cfg.post_hook
            and cfg.deploy_hook == HOOK and cfg.renew_hook == HOOK and cfg.run_deploy_hooks
            and not cfg.directory_hooks and cfg.config_dir == str(BASE), 'CERTBOT_EFFECTIVE_OPTIONS_CHANGED')
    return cfg


def validate_renewal(raw, expected_hook):
    from configobj import ConfigObj
    cfg = ConfigObj(raw.decode('utf-8').splitlines(), encoding='utf-8', interpolation=False, raise_errors=True).dict()
    require(cfg.get('archive_dir') == str(BASE / 'archive' / NAME), 'RENEWAL_ARCHIVE_CHANGED')
    for key in ('cert', 'privkey', 'chain', 'fullchain'):
        require(cfg.get(key) == str(LINEAGE / (key+'.pem')), 'RENEWAL_CERTIFICATE_PATH_CHANGED')
    rp = cfg.get('renewalparams', {})
    empty = (None, '', 'None')
    require(rp.get('authenticator') == 'webroot' and rp.get('installer') in empty
            and rp.get('server') == SERVER and isinstance(rp.get('account'), str) and bool(rp['account'])
            and rp.get('pre_hook') in empty and rp.get('post_hook') in empty
            and rp.get('deploy_hook') in empty, 'RENEWAL_SCOPE_CHANGED')
    require(rp.get('renew_hook') in empty if expected_hook is None else rp.get('renew_hook') == expected_hook,
            'RENEWAL_HOOK_CHANGED')
    paths = rp.get('webroot_path')
    require((paths if isinstance(paths, list) else [paths]) == [WEBROOT]
            and rp.get('webroot_map') == {DOMAIN: WEBROOT}, 'RENEWAL_WEBROOT_CHANGED')
    return cfg


def validate_completion(before, after, public_before, public_after, output, returncode):
    require(returncode == 0, 'CERTBOT_RECONFIGURE_FAILED')
    require('IDO_API_CERT_HOOK_RELOADED' in output and 'IDO_API_CERT_HOOK_RELOAD_FAILED' not in output
            and 'IDO_API_CERT_HOOK_NGINX_TEST_FAILED' not in output, 'RENEWAL_HOOK_SUCCESS_NOT_OBSERVED')
    require(public_before == public_after, 'PRODUCTION_CERTIFICATE_CHANGED')
    left, right = copy.deepcopy(before), copy.deepcopy(after)
    left['renewalparams'].pop('renew_hook', None)
    right['renewalparams'].pop('renew_hook', None)
    require(left == right, 'UNEXPECTED_RENEWAL_CONFIGURATION_CHANGE')


def main():
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST_OR_USER')
    issued = load_reviewed('ido-api-certificate-20261111-v1.py', 4639,
                          '98c67fa4c41096d16cdbf4e705006d8b218fbfb72ce62e59d7b03fb463dfae0f')
    https = load_reviewed('ido-api-https-20261111-v1.py', 48002,
                         '120a3eca1f88310f70d4f854b6764ff8cb08d29a598fb6a4034bc2d3368501c2')
    b = https['b']
    b.checked_dirs(OP.parent)
    require(not os.path.lexists(OP), 'PREVIOUS_RENEWAL_ATTEMPT_REQUIRES_REVIEW')
    require(subprocess.check_output(['/usr/bin/certbot','--version'], text=True).strip() == 'certbot 2.9.0',
            'CERTBOT_VERSION_CHANGED')
    for path in issued['default_configuration_files'](BASE):
        if os.path.lexists(path):
            b.checked_dirs(path.parent)
            issued['configuration_keys'](b.read_regular(path, limit=65536)[0])
    argv = command()
    validate_effective_config(argv)
    https['repeat'](*https['templates']())
    require(b.command([b.SYSTEMCTL, 'is-active', 'certbot.timer']).returncode == 0
            and b.command([b.SYSTEMCTL, 'is-enabled', 'certbot.timer']).returncode == 0, 'CERTBOT_TIMER_NOT_PERSISTENT')
    renewal = BASE / 'renewal' / (NAME+'.conf')
    b.checked_dirs(renewal.parent)
    raw_before = b.read_regular(renewal, limit=65536)[0]
    before = validate_renewal(raw_before, None)
    def old_configs():
        return {str(path): hashlib.sha256(b.read_regular(path, limit=65536)[0]).hexdigest()
                for path in sorted(renewal.parent.glob('*.conf')) if path != renewal}
    def public_state():
        cert = https['certificate']()
        fullchain = b.read_regular((LINEAGE / 'fullchain.pem').resolve(strict=True), limit=65536)[0]
        return {'certificate': cert, 'fullchainSha256': hashlib.sha256(fullchain).hexdigest(),
                'links': {name: os.readlink(LINEAGE / name) for name in ('cert.pem','chain.pem','fullchain.pem','privkey.pem')}}
    old, public_before = old_configs(), public_state()
    OP.mkdir(mode=0o700)
    b.atomic_new(OP / 'renewal-before.conf', raw_before)
    try:
        print('IDO_API_RENEWAL_TEST_STARTING', flush=True)
        run = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=300)
        b.atomic_new(OP / 'certbot.log', run.stdout)
        require(run.returncode == 0, 'CERTBOT_RECONFIGURE_FAILED_SEE_PRIVATE_LOG')
        raw_after = b.read_regular(renewal, limit=65536)[0]
        b.atomic_new(OP / 'renewal-after.conf', raw_after)
        after = validate_renewal(raw_after, HOOK)
        validate_completion(before, after, public_before, public_state(), run.stdout.decode('utf-8', errors='replace'), run.returncode)
        require(old_configs() == old, 'OLD_CERTIFICATE_RENEWAL_CONFIGURATION_CHANGED')
        https['repeat'](*https['templates']())
        timer = b.command([b.SYSTEMCTL, 'show', 'certbot.timer', '--property=ActiveState,UnitFileState,NextElapseUSecRealtime'])
        require(timer.returncode == 0, 'TIMER_READ_FAILED')
        timer_fields = dict(line.split('=', 1) for line in timer.stdout.decode().splitlines() if '=' in line)
        require(timer_fields.get('ActiveState') == 'active' and timer_fields.get('UnitFileState') == 'enabled'
                and timer_fields.get('NextElapseUSecRealtime') not in (None, '', 'n/a'), 'TIMER_SCHEDULE_MISSING')
        result = {'status': 'api-renewal-configured-and-tested', 'certificate': NAME, 'simulationPassed': True,
                  'hookReloadObserved': True, 'productionCertificateUnchanged': True, 'oldRenewalConfigurationsUnchanged': True,
                  'httpsVerified': True, 'timer': timer_fields, 'businessAccepted': False, 'mobileBuilds': 0}
        b.atomic_new(OP / 'complete.json', (json.dumps(result, sort_keys=True)+'\n').encode())
        print(json.dumps(result, sort_keys=True))
    except BaseException as error:
        if isinstance(error, subprocess.TimeoutExpired) and not (OP / 'certbot.log').exists():
            partial = error.output or b''
            b.atomic_new(OP / 'certbot.log', partial.encode() if isinstance(partial, str) else partial)
        failure = {'status': 'api-renewal-incomplete', 'code': str(error) if isinstance(error, RuntimeError) else type(error).__name__,
                   'automaticRetry': False, 'logDirectory': str(OP)}
        b.atomic_new(OP / 'failure.json', (json.dumps(failure)+'\n').encode())
        raise


if __name__ == '__main__':
    try:
        main()
    except BaseException as error:
        print(json.dumps({'status': 'api-renewal-stopped', 'code': str(error) if isinstance(error, RuntimeError) else type(error).__name__,
                          'automaticRetry': False}))
        raise SystemExit(1)
