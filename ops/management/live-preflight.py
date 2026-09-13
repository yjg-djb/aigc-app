"""Read-only fixed staging inspection. Returns hashes/counts, never credentials or user records."""
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys

ID = '34bcd68236c945dcaa6c181b1d505867'
RUNTIME = Path('/srv/ido-mobile-candidate-v1/management-restartable-20260913-v1')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}


def inspect():
    if sys.platform != 'linux' or os.geteuid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        raise ValueError('MANAGEMENT_WRONG_TARGET')
    raw = (RUNTIME / 'ai-deployment-manifest.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != '902d24743268e19712343bf7e79cad4b1cc678065115ce4498b7eaec5810d2ff':
        raise ValueError('MANAGEMENT_RUNTIME_CHANGED')
    manifest = json.loads(raw)
    for name, expected in manifest['files'].items():
        content = (RUNTIME / name).read_bytes()
        if {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()} != expected:
            raise ValueError('MANAGEMENT_RUNTIME_FILE_CHANGED')
    def sql(role, user, database, query):
        args = ['docker', '--host', 'unix:///var/run/docker.sock', 'exec', '-i', 'ido-mobile-candidate-v1-' + ID + '-' + role,
                'psql', '-X', '--no-password', '-U', user, '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1']
        result = subprocess.run(args, input=("BEGIN READ ONLY;SET LOCAL statement_timeout='8s';" + query + ';ROLLBACK;').encode(),
            env=ENV, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15, check=True)
        if len(result.stdout) > 262144:
            raise ValueError('MANAGEMENT_OUTPUT_LIMIT')
        return json.loads(result.stdout)
    app = sql('app-db', 'postgres', 'ido_mobile_candidate_' + ID, """SELECT json_build_object(
      'ledger',(SELECT json_agg(t ORDER BY id) FROM(SELECT id,checksum FROM app_schema_migrations)t),
      'activeJobs',(SELECT count(*) FROM ai_generation_jobs WHERE status IN('queued','processing','cancel_requested')),
      'activeAgentTasks',(SELECT count(*) FROM agent_runtime_tasks WHERE status IN('queued','running')),
      'activeDesignerTurns',(SELECT count(*) FROM ai_designer_turns WHERE state IN('queued','running')),
      'activePersonalMedia',(SELECT count(*) FROM ai_personal_try_on_media WHERE state IN('reviewing','publishing')),
      'pendingPayments',(SELECT count(*) FROM payments WHERE status='pending'),
      'pendingPaymentSummary',(SELECT json_build_object(
        'providerReferencePresent',count(*) FILTER(WHERE provider_payment_id IS NOT NULL),
        'providerExpired',count(*) FILTER(WHERE provider_expires_at<=now()),
        'neverQueried',count(*) FILTER(WHERE last_provider_query_at IS NULL),
        'oldestAgeHours',floor(extract(epoch FROM(now()-min(created_at)))/3600),
        'newestAgeHours',floor(extract(epoch FROM(now()-max(created_at)))/3600)) FROM payments WHERE status='pending'),
      'queryJobStates',(SELECT coalesce(json_object_agg(status,n),'{}') FROM
        (SELECT status,count(*) n FROM payment_query_jobs GROUP BY status) t),
      'queryFailureCodes',(SELECT coalesce(json_agg(t),'[]') FROM
        (SELECT CASE WHEN last_error_code~'^[A-Z0-9_]{1,120}$' THEN last_error_code ELSE 'REDACTED' END code,
          count(*) n FROM payment_query_jobs WHERE status='dead_letter' GROUP BY 1) t),
      'unresolvedOrderStates',(SELECT coalesce(json_agg(t),'[]') FROM
        (SELECT o.status,o.payment_status,count(*) n FROM orders o JOIN payments p ON p.order_id=o.id
          WHERE p.status='pending' GROUP BY o.status,o.payment_status) t),
      'pendingRefunds',(SELECT count(*) FROM payment_refunds WHERE status IN('pending','processing')),
      'refundCommands',(SELECT count(*) FROM payment_refund_commands WHERE status IN('pending','scheduled','leased','retry_wait','processing')),
      'managementTablePresent',to_regclass('public.management_accounts') IS NOT NULL)""")
    ledger = app.pop('ledger')
    ledger_sha = hashlib.sha256(json.dumps(ledger, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    if ledger_sha != '4fb37166d5da4a40cff27e15982fe67dedf47089739b4905e24eb9c02a908b87':
        raise ValueError('MANAGEMENT_SOURCE_LEDGER_CHANGED')
    identity = sql('identity-db', 'keycloak', 'keycloak', """SELECT json_build_object(
      'managementRealms',(SELECT count(*) FROM realm WHERE name IN('ido-store','ido-platform')),
      'temporaryAdminClients',(SELECT count(*) FROM client c JOIN realm r ON r.id=c.realm_id
        WHERE r.name='master' AND c.client_id LIKE 'alipay-recovery-%'))""")
    journal = json.loads(Path('/var/lib/ido-ai-deployment-' + ID + '/progress.json').read_bytes())
    state = json.loads(Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())
    if state['runtimeTemplateSha256'] != manifest['newTemplateSha256']:
        raise ValueError('MANAGEMENT_ACTIVE_RUNTIME_CHANGED')
    return {'readOnly': True, 'sourceLedgerSha256': ledger_sha, 'sourceMigrations': len(ledger), 'app': app,
            'identity': identity, 'progressRevision': journal['revision'], 'progressPhase': journal['phase'], 'runtimeStatus': state['status']}


if __name__ == '__main__':
    print(json.dumps(inspect()))
