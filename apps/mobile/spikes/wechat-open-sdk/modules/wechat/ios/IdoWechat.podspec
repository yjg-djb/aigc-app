require 'json'
sdk_lock = JSON.parse(File.read(File.expand_path('../ios-sdk-lock.json', __dir__)))
# Spike: no build may include this module until an admission ADR pins the registered AppID and candidate window.
raise 'WECHAT_CANDIDATE_DENIED' unless ENV['IDO_WECHAT_SPIKE_PODSPEC_REVIEW'] == '1' &&
  sdk_lock['pod'] == 'WechatOpenSDK-XCFramework' && sdk_lock['version'] == '2.0.9' &&
  sdk_lock['archiveSha256'] == 'ebbdd935f840bedabe1c39ad6149356b37764645ff939ce0160a438520545697'

Pod::Spec.new do |s|
  s.name = 'IdoWechat'
  s.version = '0.1.0'
  s.summary = 'Owned WeChat Pay bridge (isolated spike)'
  s.description = 'Internal candidate only. Native returns never establish payment authority.'
  s.author = 'IDO'
  s.homepage = 'https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Access_Guide/iOS.html'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.{h,m,mm,swift}'
  s.dependency 'ExpoModulesCore'
  s.dependency 'WechatOpenSDK-XCFramework', '2.0.9'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.script_phase = {
    :name => 'Verify fixed WeChat SDK bytes',
    :script => <<-SCRIPT,
      if [ -f "${PODS_ROOT}/../.xcode.env" ]; then . "${PODS_ROOT}/../.xcode.env"; fi
      if [ -f "${PODS_ROOT}/../.xcode.env.local" ]; then . "${PODS_ROOT}/../.xcode.env.local"; fi
      "${NODE_BINARY:-node}" "${PODS_TARGET_SRCROOT}/verify-sdk.mjs" "${PODS_ROOT}/WechatOpenSDK-XCFramework"
    SCRIPT
    :execution_position => :before_compile,
    :input_files => ['$(PODS_TARGET_SRCROOT)/verify-sdk.mjs', '$(PODS_TARGET_SRCROOT)/../ios-sdk-lock.json'] +
      sdk_lock.fetch('files').keys.map { |name| "$(PODS_ROOT)/WechatOpenSDK-XCFramework/#{name}" },
    :always_out_of_date => '1'
  }
end
