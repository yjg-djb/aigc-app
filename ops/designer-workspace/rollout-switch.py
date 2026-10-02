"""Add workspace checks to the sealed, previously exercised backup/switch/recovery lifecycle."""
import json
import re

FLOW = None
BASE_SCOPE = None


def configure(flow):
    global FLOW, BASE_SCOPE
    if FLOW is not None:
        raise ValueError('WORKSPACE_LIFECYCLE_ALREADY_CONFIGURED')
    FLOW, BASE_SCOPE = flow, flow.scope
    flow.FOLDER = 'workspace-switch-20261001-v1'
    flow.scope = scope


def scope(derive, manifest, template):
    if BASE_SCOPE is None:
        raise ValueError('WORKSPACE_LIFECYCLE_REQUIRED')
    return {**BASE_SCOPE(derive, manifest, template), 'imageSources': derive.IMAGE_SOURCES,
        'databaseIdentity': {'systemIdentifier': '7683155203019587622', 'databaseOid': '16384'},
        'generationSchemaChecksum': derive.GENERATION_SCHEMA, 'schema': 'designer_workspace',
        'templateProbe': 'anonymous-recommended-read-before-reopen',
        'startupTls': 'both-runtime-readers-before-stop', 'startupTlsReserveSeconds': 1800}


PROBE = """const fail = () => { throw Error('WORKSPACE_TEMPLATE_HEALTH_FAILED'); };
const r = await fetch('http://127.0.0.1:8787/api/ai/designer/sessions/templates?mode=recommended',
 {signal:AbortSignal.timeout(10000),redirect:'error'});
if(r.status!==200 || !r.headers.get('cache-control')?.includes('no-store'))fail();
const chunks=[]; let bytes=0;
for await (const chunk of r.body) { bytes+=chunk.byteLength; if(bytes>1048576)fail(); chunks.push(Buffer.from(chunk)); }
const v=JSON.parse(Buffer.concat(chunks).toString());
if(!Array.isArray(v.items)||v.items.length<1||v.items.length>20||!('nextCursor' in v))fail();
for(const row of v.items)if(!['id','title','productType','storeName','coverUrl'].every(k=>typeof row[k]==='string'&&row[k]))fail();
console.log(JSON.stringify({status:'workspace-templates-read-verified',items:v.items.length,paidCalls:0}));
"""


# Runs in a short-lived, non-dumpable root child; only public proof leaves it.
# Validate with both actual pinned release readers, including the rollback reader.
STARTUP_TLS_PROGRAM = r"""
import ctypes, hashlib, importlib.util, json, os, re, resource, stat, subprocess, sys, time
from pathlib import Path
PINS = {
    'linux-tls.py': '3cce2835f9a18f6ce4d8b38720e9c764d550b472aab856994793ac469954d033',
    'linux-credentials.py': '124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3',
}
CIPHER = Path('/etc/ido-mobile-candidate-v1/tls.cred')
RESERVE = 1800

def require(ok, code):
    if not ok: raise ValueError(code)

def read(path, limit=65536):
    for parent in path.parents:
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                'TLS_STARTUP_DIRECTORY_UNSAFE')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= limit, 'TLS_STARTUP_FILE_UNSAFE')
        raw = bytearray()
        while len(raw) <= limit:
            block = os.read(fd, min(4096, limit + 1 - len(raw)))
            if not block: break
            raw.extend(block)
        signature = lambda x: (x.st_dev, x.st_ino, x.st_size, x.st_mtime_ns, x.st_ctime_ns)
        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))
                == signature(path.lstat()), 'TLS_STARTUP_FILE_CHANGED')
        return raw
    finally:
        os.close(fd)

def inspect(roots, identifier, pin):
    require(type(roots) is list and len(roots) == 2 and all(type(p) is str and Path(p).is_absolute() for p in roots)
            and re.fullmatch('[a-f0-9]{32}', identifier) and re.fullmatch('[a-f0-9]{64}', pin), 'TLS_STARTUP_BINDING')
    def readers():
        for root in roots:
            for name, digest in PINS.items():
                require(hashlib.sha256(read(Path(root) / 'runtime' / name)).hexdigest() == digest,
                        'TLS_STARTUP_SOURCE_CHANGED')
    readers()
    cipher = read(CIPHER)
    require(stat.S_IMODE(CIPHER.lstat().st_mode) in (0o400, 0o600), 'TLS_STARTUP_CIPHER_MODE')
    raw = bytearray()
    try:
        result = subprocess.run(['/usr/bin/systemd-creds', 'decrypt', '--name=tls', '--newline=no', '-', '-'],
            input=cipher, capture_output=True, timeout=20, check=False,
            env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'})
        require(result.returncode == 0, 'TLS_DECRYPT_FAILED')
        require(0 < len(result.stdout) <= 32768, 'TLS_INPUT_LIMIT')
        raw = bytearray(result.stdout)
        del result
        reports = []
        for index, root in enumerate(roots):
            readers()
            source = Path(root) / 'runtime/linux-tls.py'
            spec = importlib.util.spec_from_file_location('startup_tls_' + str(index), source)
            tls = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(tls)
            require(tls.MIN_LEAF_REMAINING == 7 * 86400, 'TLS_STARTUP_POLICY_CHANGED')
            material = tls.validate_tls(raw, identifier, pin)
            try:
                report = material.report
                require(report['notAfterEpoch'] - time.time() >= tls.MIN_LEAF_REMAINING + RESERVE,
                        'TLS_STARTUP_RESERVE_WINDOW')
                reports.append({key: report[key] for key in
                    ('leafSha256', 'authoritySha256', 'notAfterEpoch')})
            finally:
                material.close()
        require(reports[0] == reports[1], 'TLS_STARTUP_READER_DISAGREEMENT')
        require(read(CIPHER) == cipher, 'TLS_STARTUP_CIPHER_CHANGED')
        readers()
        return {'status': 'startup-tls-verified', 'cipherSha256': hashlib.sha256(cipher).hexdigest(),
                'runtimes': roots, 'minimumRemainingSeconds': 7 * 86400, 'operationReserveSeconds': RESERVE,
                **reports[0]}
    finally:
        raw[:] = b'\0' * len(raw)

def main():
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0, 'TLS_STARTUP_ROOT_REQUIRED')
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'TLS_STARTUP_PROCESS_PROTECTION')
        with open('/proc/self/coredump_filter', 'w', encoding='ascii') as f: f.write('0\n')
        require(len(sys.argv) == 4, 'TLS_STARTUP_ARGUMENTS')
        result = inspect(json.loads(sys.argv[1]), sys.argv[2], sys.argv[3])
    except Exception as error:
        code = str(error)
        if not re.fullmatch(r'(TLS|CREDENTIAL)_[A-Z0-9_]{1,90}', code): code = 'TLS_STARTUP_PREFLIGHT_FAILED'
        result = {'status': 'startup-tls-failed', 'code': code}
    # Validation failures are structured diagnostics. The caller must require verified status.
    print(json.dumps(result, sort_keys=True), flush=True)

if __name__ == '__main__': main()
"""


def host_class(base, derive, expected, operations, database, sql):
    parent = FLOW.host_class(base, derive, expected, operations, database, sql)

    class Host(parent):
        def verify_startup_tls(self):
            self.lease()
            self.verify_delivery()
            pin = self.units.AUTHORITY
            FLOW.require(self.reader.read()['authoritySha256'] == pin, 'TLS_STARTUP_STATE_BINDING')
            roots = [derive.BEFORE, derive.AFTER]
            raw = self.C.command(['/usr/bin/python3', '-I', '-B', '-c', STARTUP_TLS_PROGRAM,
                json.dumps(roots), derive.ID, pin], timeout=30, limit=4096)
            proof = json.loads(raw)
            if proof.get('status') == 'startup-tls-failed':
                code = proof.get('code')
                FLOW.require(type(code) is str and re.fullmatch(r'(TLS|CREDENTIAL)_[A-Z0-9_]{1,90}', code)
                             is not None, 'TLS_STARTUP_REPORT_INVALID')
                raise ValueError(code)
            FLOW.require(set(proof) == {'status', 'cipherSha256', 'runtimes', 'minimumRemainingSeconds',
                'operationReserveSeconds', 'leafSha256', 'authoritySha256', 'notAfterEpoch'}
                and proof['status'] == 'startup-tls-verified' and proof['runtimes'] == roots
                and proof['authoritySha256'] == pin and proof['minimumRemainingSeconds'] == 7 * 86400
                and proof['operationReserveSeconds'] == 1800
                and all(type(proof[k]) is str and re.fullmatch('[a-f0-9]{64}', proof[k]) is not None
                        for k in ('cipherSha256', 'leafSha256'))
                and type(proof['notAfterEpoch']) in (int, float), 'TLS_STARTUP_REPORT_INVALID')
            FLOW.require(self.reader.read()['authoritySha256'] == pin, 'TLS_STARTUP_STATE_BINDING')
            prior = getattr(self, '_startup_tls_proof', None)
            FLOW.require(prior is None or prior == proof, 'TLS_STARTUP_MATERIAL_CHANGED')
            self._startup_tls_proof = proof.copy()
            self.lease()
            return proof

        def record(self, name, value):
            if name == 'stop-claim':
                # The inherited flow sets stop_claimed only AFTER this returns.
                # A failed recheck therefore reopens the still-running old service.
                proof = self.verify_startup_tls()
                super().record('startup-tls-verified', proof)
            return super().record(name, value)

        def live_database(self):
            value = super().live_database()
            database.idle(self)
            return value

        def template_health(self):
            self.guard('finish')
            state = self.reader.read()
            identifier = state['resources']['container']['api']
            FLOW.require(type(identifier) is str and re.fullmatch('[a-f0-9]{64}', identifier) is not None)
            def bound():
                value = self.C.inspect('container', identifier)
                FLOW.require(value['Id'] == identifier and value['Image'] == derive.IMAGES['api']
                    and value['State']['Running'] is True and value['State']['OOMKilled'] is False
                    and value['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == derive.ID
                    and value['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'api')
                return value['RestartCount'], value['State']['StartedAt']
            before = bound()
            raw = self.C.docker(['exec', identifier, 'node', '--input-type=module', '-e', PROBE],
                                timeout=20, limit=4096)
            proof = json.loads(raw)
            FLOW.require(set(proof) == {'status', 'items', 'paidCalls'}
                and proof['status'] == 'workspace-templates-read-verified' and proof['paidCalls'] == 0
                and type(proof['items']) is int and 1 <= proof['items'] <= 20, 'WORKSPACE_TEMPLATE_HEALTH_FAILED')
            FLOW.require(self.reader.read() == state and bound() == before, 'API_BINDING_CHANGED')
            self.record('templates-read-verified', proof)

        def reopen(self, key):
            if key == 'after':
                self.template_health()
            return super().reopen(key)

        def check(self):
            result = super().check()
            self.verify_startup_tls()
            result['restartTlsVerified'] = True
            result['status'] = 'workspace-preflight-passed'
            return result

        def apply(self, authorize):
            result = super().apply(authorize)
            result['status'] = result['status'].replace('designer-flow-', 'workspace-')
            return result

    return Host
