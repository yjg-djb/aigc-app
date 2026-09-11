import publicInput from './spike.public.json' with { type: 'json' };
import configuration from './configuration.cjs';
import policy from './plugins/spikePolicy.cjs';
import easProject from './eas.project.json' with { type: 'json' };
import buildConfiguration from './buildConfiguration.cjs';

export function createConfig(input = publicInput, binding = easProject) {
  const scope = configuration.resolveSpikeConfiguration(input);
  const development = scope.environment === 'development';
  return buildConfiguration.applyEasProject(policy.assertAlipaySpikeConfig({
    name: development ? 'IDO 支付测试' : 'IDO 支付验收', slug: development ? 'ido-alipay-spike' : 'ido-alipay-spike-release', version: '0.1.0',
    scheme: scope.scheme, platforms: ['android', 'ios'], orientation: 'portrait', newArchEnabled: true,
    jsEngine: 'hermes', updates: { enabled: false },
    ios: { bundleIdentifier: scope.applicationId, buildNumber: development ? '1' : '2', supportsTablet: false },
    android: { package: scope.applicationId, versionCode: development ? 1 : 2,
      blockedPermissions: ['android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.VIBRATE', ...(!development ? ['android.permission.SYSTEM_ALERT_WINDOW'] : [])] },
    plugins: [...(development ? ['expo-dev-client'] : []), ['expo-secure-store', { configureAndroidBackup: true }], './plugins/withAlipaySpike.cjs'],
    extra: { mobileSpike: { capabilityId: 'alipay-app-sdk', environment: scope.environment, productionEligible: false,
      developmentClientEnabled: development, oidcRegistrationVerified: scope.oidcRegistrationVerified } },
  }), binding);
}
export default createConfig();
