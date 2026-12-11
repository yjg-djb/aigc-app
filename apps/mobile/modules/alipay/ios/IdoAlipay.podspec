require 'json'
require 'time'
sdk_lock = JSON.parse(File.read(File.expand_path('../ios-sdk-lock.json', __dir__)))
candidate = JSON.parse(File.read(File.expand_path('../../../config/alipay-main-candidate.json', __dir__)))
staging_env = {
  'IDO_ALIPAY_MAIN_CANDIDATE' => 'alipay-ios-internal-20261206-v1',
  'EAS_BUILD_PROFILE' => 'internal-release', 'EAS_BUILD_PLATFORM' => 'ios',
  'MOBILE_ENV' => 'staging', 'MOBILE_IOS_BUNDLE_ID' => 'com.fcztcx.mobile',
  'MOBILE_APP_SCHEME' => 'fcztcx', 'MOBILE_DEVELOPMENT_CLIENT' => 'false',
  'EXPO_PUBLIC_API_BASE_URL' => 'https://staging.fcztcx.com/mobile-candidate/app-api',
  'EXPO_PUBLIC_OIDC_ISSUER' => 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867'
}
production_env = {
  'IDO_ALIPAY_MAIN_CANDIDATE' => 'alipay-ios-prod-20261211-v1',
  'EAS_BUILD_PROFILE' => 'production-ios', 'EAS_BUILD_PLATFORM' => 'ios',
  'MOBILE_ENV' => 'production', 'MOBILE_IOS_BUNDLE_ID' => 'com.fcztcx.mobile',
  'MOBILE_APP_SCHEME' => 'fcztcx', 'MOBILE_DEVELOPMENT_CLIENT' => 'false',
  'EXPO_PUBLIC_API_BASE_URL' => 'https://api.fcztcx.com/app-api',
  'EXPO_PUBLIC_OIDC_ISSUER' => 'https://api.fcztcx.com/auth/realms/ido-production'
}
sdk_ok = sdk_lock['version'] == '15.8.30' && sdk_lock['archiveSha256'] == '9391ce3555c86321d19a67eaf6b8a04702582476a90e19e3b75e141a33d98e70'
staging_ok = staging_env.all? { |key, value| ENV[key] == value } &&
  candidate['productionEligible'] == false && candidate['id'] == staging_env['IDO_ALIPAY_MAIN_CANDIDATE'] &&
  candidate['acceptedAt'] == '2026-12-06T03:00:00.000Z' && Time.now.utc >= Time.iso8601(candidate['acceptedAt']) &&
  candidate['expiresAt'] == '2026-12-13T03:00:00.000Z' && Time.now.utc < Time.iso8601(candidate['expiresAt'])
production_ok = production_env.all? { |key, value| ENV[key] == value }
unless sdk_ok && (staging_ok || production_ok)
  raise 'ALIPAY_MAIN_CANDIDATE_DENIED'
end

Pod::Spec.new do |s|
  s.name = 'IdoAlipay'
  s.version = '0.1.0'
  s.summary = 'Owned Alipay bridge for the ADR-0010 internal iPhone candidate'
  s.description = 'Internal candidate only. Native returns never establish payment authority.'
  s.author = 'IDO'
  s.homepage = 'https://opendocs.alipay.com/common/02km9l'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.{h,m,mm,swift}'
  s.dependency 'ExpoModulesCore'
  s.dependency 'AlipaySDK-iOS', '15.8.30'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.script_phase = {
    :name => 'Verify fixed Alipay SDK bytes',
    :script => <<-SCRIPT,
      if [ -f "${PODS_ROOT}/../.xcode.env" ]; then . "${PODS_ROOT}/../.xcode.env"; fi
      if [ -f "${PODS_ROOT}/../.xcode.env.local" ]; then . "${PODS_ROOT}/../.xcode.env.local"; fi
      "${NODE_BINARY:-node}" "${PODS_TARGET_SRCROOT}/verify-sdk.mjs" "${PODS_ROOT}/AlipaySDK-iOS"
    SCRIPT
    :execution_position => :before_compile,
    :input_files => ['$(PODS_TARGET_SRCROOT)/verify-sdk.mjs', '$(PODS_TARGET_SRCROOT)/../ios-sdk-lock.json'] +
      sdk_lock.fetch('files').keys.map { |name| "$(PODS_ROOT)/AlipaySDK-iOS/#{name}" },
    :always_out_of_date => '1'
  }
end
