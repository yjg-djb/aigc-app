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
        'templateProbe': 'anonymous-recommended-read-before-reopen'}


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


def host_class(base, derive, expected, operations, database, sql):
    parent = FLOW.host_class(base, derive, expected, operations, database, sql)

    class Host(parent):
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
            result['status'] = 'workspace-preflight-passed'
            return result

        def apply(self, authorize):
            result = super().apply(authorize)
            result['status'] = result['status'].replace('designer-flow-', 'workspace-')
            return result

    return Host
