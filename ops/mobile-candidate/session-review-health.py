"""Bound readiness and stopped-state checks. No login, payment or AI calls.
All supplied runtime/state/admission modules and manifests must be hash-verified.
"""
import http.client
import json
import socket
import ssl

HOST = 'staging.fcztcx.com'
API = '/mobile-candidate/app-api/api/health/ready'
AGENT = '/mobile-candidate/app-api/api/agent-runtime/api/v1/health/ready'
ACCOUNT = '/mobile-candidate/app-api/api/account'
REALMS = ('ido-candidate-34bcd68236c945dcaa6c181b1d505867', 'ido-store', 'ido-platform')
PATHS = {API, AGENT, ACCOUNT, '/manage/'} | {
    '/mobile-candidate/auth/realms/' + realm + '/.well-known/openid-configuration' for realm in REALMS}
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'


def require(value):
    if value is not True:
        raise ValueError('SESSION_RUNTIME_HEALTH_REFUSED')


class LocalHTTPS(http.client.HTTPSConnection):
    def connect(self):
        raw = socket.create_connection(('127.0.0.1', 443), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=HOST)
        except BaseException:
            raw.close()
            raise


def get(path):
    require(path in PATHS)
    connection = LocalHTTPS(HOST, timeout=15, context=ssl.create_default_context())
    try:
        connection.request('GET', path, headers={'Host': HOST, 'Connection': 'close', 'Accept-Encoding': 'identity'})
        response = connection.getresponse()
        body = response.read(65537)
        require(len(body) <= 65536)
        return response.status, body
    finally:
        connection.close()


class RuntimeHealth:
    def __init__(self, common, binding, runtimes, read_state, admission, request=get):
        self.C, self.binding, self.runtimes = common, binding, runtimes
        self.read_state, self.admission, self.request = read_state, admission, request

    def json(self, path):
        status, raw = self.request(path)
        require(status == 200 and len(raw) <= 65536)
        return json.loads(raw)

    def verify_ready(self, which, opened):
        require(which in ('before', 'after') and type(opened) is bool)
        runtime = self.runtimes[which]
        manifest, template, module = runtime['manifest'], runtime['template'], runtime['state']
        current = self.read_state()
        module.validate(current, ID, AUTHORITY)
        require(current['runtimeTemplateSha256'] == manifest['newTemplateSha256']
                and current['status'] == 'ready' and current['pending'] is None)
        require(self.binding.verify_effective_units(which))
        require(self.admission() is opened)
        require(self.C.command(['/usr/bin/systemctl', 'is-active', MAIN], timeout=15).strip() == b'active')
        services = template['compose']['services']
        require(set(current['resources']['container']) == set(services) and len(services) == 6)
        for role, identifier in current['resources']['container'].items():
            value = self.C.inspect('container', identifier)
            require(value['Id'] == identifier and value['State']['Running'] is True
                    and value['State']['OOMKilled'] is False and value['Image'] == services[role]['image']
                    and value['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID
                    and value['Config']['Labels'].get('io.ido.mobile-candidate-role') == role)
        health = self.json(API)
        require(health.get('ok') is True and health.get('schemaCompatible') is True
                and health.get('databaseSchemaVersion') == manifest['schema']
                and health.get('releaseSha') == manifest['apiSourceCommit'])
        require(self.json(AGENT) == {'status': 'ok', 'dependencies': [{'name': 'postgres', 'status': 'ok', 'detail': None}]})
        for realm in REALMS:
            issuer = 'https://' + HOST + '/mobile-candidate/auth/realms/' + realm
            require(self.json('/mobile-candidate/auth/realms/' + realm + '/.well-known/openid-configuration').get('issuer') == issuer)
        status, raw = self.request('/manage/')
        require(status == 200 and len(raw) <= 65536 and b'<html' in raw.lower())
        require(self.request(ACCOUNT)[0] == (401 if opened else 503))
        require(self.read_state() == current and self.admission() is opened)
        return True

    def verify_all_stopped(self):
        current = self.read_state()
        candidates = [r for r in self.runtimes.values()
                      if r['manifest']['newTemplateSha256'] == current.get('runtimeTemplateSha256')]
        require(len(candidates) == 1)
        candidates[0]['state'].validate(current, ID, AUTHORITY)
        require(current['status'] == 'stopped' and current['pending'] is None
                and current['resources']['container'] == {} and current['resources']['network'] == {}
                and current['resources']['volume'] == {role: 'ido-mobile-candidate-v1-' + ID + '-' + role
                                                       for role in ('app-db', 'identity-db')})
        require(self.admission() is False)
        for unit in (MAIN, RECOVERY):
            require(self.C.command(['/usr/bin/systemctl', 'show', unit, '--property=ActiveState', '--value'],
                                   timeout=15).strip() in (b'inactive', b'failed'))
        for kind in ('container', 'network'):
            args = [kind, 'ls'] + (['--all'] if kind == 'container' else [])
            raw = self.C.docker([*args, '--filter', 'label=io.ido.mobile-candidate-deployment=' + ID, '--format', '{{.ID}}'])
            require(raw.strip() == b'')
        require(self.read_state() == current and self.admission() is False)
        return True
