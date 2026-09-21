import { isDeepStrictEqual } from 'node:util';

/** Static deployment evidence only; Docker network membership and host proxy need live verification. */
export function inspectDesignerIngress(template) {
  const issues = [];
  const services = template?.compose?.services ?? {};
  const api = services.api, edge = services.edge;
  if (!api || !edge) return { status: 'blocked', issues: ['INGRESS_SERVICES_REQUIRED'], releaseReady: false };
  for (const [role, service] of [['api', api], ['edge', edge]]) {
    if (service.network_mode !== undefined || service.privileged === true || service.cap_add !== undefined
      || service.pid !== undefined || service.ipc !== undefined || service.devices !== undefined) issues.push(`${role.toUpperCase()}_ISOLATION_REQUIRED`);
    if (service.read_only !== true || service.user !== '1000:1000'
      || !isDeepStrictEqual(service.cap_drop, ['ALL'])
      || !isDeepStrictEqual(service.security_opt, ['no-new-privileges:true'])) issues.push(`${role.toUpperCase()}_HARDENING_REQUIRED`);
  }
  if (api.ports !== undefined || api.expose !== undefined) issues.push('API_DIRECT_PUBLICATION_FORBIDDEN');
  if (!isDeepStrictEqual(api.networks, ['backend', 'app-data', 'ai-egress'])
    || !isDeepStrictEqual(edge.networks, ['edge', 'backend'])) issues.push('INGRESS_NETWORK_SET_CHANGED');
  if (!isDeepStrictEqual(edge.ports, [{ host_ip: '127.0.0.1', protocol: 'tcp', published: '18443', target: 8443 }])) issues.push('EDGE_LOOPBACK_PUBLICATION_REQUIRED');
  if (!isDeepStrictEqual(edge.entrypoint, ['node', '/candidate-edge.mjs']) || !isDeepStrictEqual(edge.command, [])) issues.push('EDGE_ENTRYPOINT_CHANGED');
  for (const target of ['/candidate-edge.mjs', '/candidate-admission']) {
    const mounts = edge.volumes?.filter(value => value.target === target) ?? [];
    if (mounts.length !== 1 || mounts[0].type !== 'bind' || mounts[0].read_only !== true
      || mounts[0].bind?.create_host_path !== false) issues.push('EDGE_VERIFIED_READONLY_MOUNT_REQUIRED');
  }
  if (api.environment?.API_HOST !== '0.0.0.0' || api.environment?.API_PORT !== '8787') issues.push('API_INTERNAL_LISTENER_MISMATCH');
  return { status: issues.length ? 'blocked' : 'topology_matched', issues,
    listenerCompatibility: 'requires-separate-deployment-profile', liveNetworkVerified: false, releaseReady: false };
}
