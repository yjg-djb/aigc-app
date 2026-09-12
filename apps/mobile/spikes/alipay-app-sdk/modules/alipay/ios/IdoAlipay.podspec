require 'json'
sdk_lock = JSON.parse(File.read(File.expand_path('../ios-sdk-lock.json', __dir__)))

Pod::Spec.new do |s|
  s.name = 'IdoAlipay'
  s.version = '0.1.0'
  s.summary = 'Owned Alipay bridge for the isolated payment acceptance app'
  s.description = 'SPIKE ONLY. Native returns never establish payment authority.'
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
