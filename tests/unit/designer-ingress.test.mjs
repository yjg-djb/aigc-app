import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectDesignerIngress } from '../../ops/designer-orders/check-ingress.mjs';
function fixture() {
  const hardened = { user: '1000:1000', read_only: true, cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'] };
  return { compose: { services: {
    api: { ...hardened, networks: ['backend', 'app-data', 'ai-egress'], environment: { API_HOST: '0.0.0.0', API_PORT: '8787' } },
    edge: { ...hardened, networks: ['edge', 'backend'], entrypoint: ['node', '/candidate-edge.mjs'], command: [],
      ports: [{ host_ip: '127.0.0.1', protocol: 'tcp', published: '18443', target: 8443 }],
      volumes: ['/candidate-edge.mjs', '/candidate-admission'].map(target => ({ target, type: 'bind', read_only: true, bind: { create_host_path: false } })) },
  } } };
}
test('matches existing private ingress without claiming listener or release acceptance', () => {
  const input = fixture(), before = structuredClone(input), result = inspectDesignerIngress(input);
  assert.equal(result.status, 'topology_matched'); assert.equal(result.releaseReady, false);
  assert.equal(result.liveNetworkVerified, false); assert.deepEqual(input, before);
});
test('rejects direct exposure, namespace bypass and weakened isolation independently', () => {
  const changes = [s => { s.api.ports = ['8787:8787']; }, s => { s.api.network_mode = 'host'; },
    s => { s.api.privileged = true; }, s => { s.api.cap_add = ['NET_ADMIN']; },
    s => { s.edge.ports[0].host_ip = '0.0.0.0'; }, s => { s.edge.networks.push('app-data'); },
    s => { s.api.read_only = false; }, s => { s.edge.entrypoint = ['sh']; },
    s => { s.edge.volumes[1].read_only = false; }, s => { s.edge.volumes.pop(); },
    s => { s.api.environment.API_HOST = '127.0.0.1'; }];
  for (const change of changes) { const input = fixture(); change(input.compose.services); assert.equal(inspectDesignerIngress(input).status, 'blocked'); }
  assert.equal(inspectDesignerIngress({}).status, 'blocked');
});
