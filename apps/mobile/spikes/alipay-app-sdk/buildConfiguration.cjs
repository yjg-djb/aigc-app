const mainProject = 'e7b675bc-a14b-4ff1-9f91-4cfaf08562d3';

/** The checked-in null ID cannot silently bind this spike to the consumer project. */
function applyEasProject(config, binding) {
  if (!binding || Object.keys(binding).sort().join(',') !== 'owner,projectId' || binding.owner !== 'ido_pp') {
    throw new Error('Invalid isolated EAS project binding');
  }
  if (binding.projectId === null) return config;
  if (typeof binding.projectId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(binding.projectId)
    || binding.projectId === mainProject || config.extra.mobileSpike.environment !== 'release-evidence'
    || config.ios.bundleIdentifier !== 'com.fcztcx.spike.alipay.release') {
    throw new Error('A verified, separate Release spike project is required');
  }
  return { ...config, owner: binding.owner, extra: { ...config.extra, eas: { projectId: binding.projectId } } };
}

function assertIosBuildInput(config, profile, scope) {
  if (config.extra?.mobileSpike?.environment !== 'release-evidence' || !config.extra?.eas?.projectId
    || config.extra.eas.projectId === mainProject || config.ios?.bundleIdentifier !== 'com.fcztcx.spike.alipay.release'
    || config.updates?.enabled !== false || config.newArchEnabled !== true
    || config.extra.mobileSpike.developmentClientEnabled !== false || config.plugins.includes('expo-dev-client')
    || !scope.apiBaseUrl || !scope.oidcIssuer || !scope.oidcRegistrationVerified
    || profile?.developmentClient !== false || profile?.distribution !== 'internal'
    || profile.autoIncrement !== false || profile.credentialsSource !== 'remote'
    || profile.ios?.simulator !== false || profile.ios?.buildConfiguration !== 'Release') {
    throw new Error('Alipay iOS build prerequisites are incomplete');
  }
  return { inputValidated: true, buildAuthorized: false, nativeBuild: false, paymentAuthorized: false };
}

module.exports = { applyEasProject, assertIosBuildInput };
