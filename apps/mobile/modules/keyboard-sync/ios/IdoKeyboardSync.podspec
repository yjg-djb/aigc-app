Pod::Spec.new do |s|
  s.name = 'IdoKeyboardSync'
  s.version = '0.1.0'
  s.summary = 'First-party iOS UIKit main-thread keyboard synchronization'
  s.description = 'Synchronizes bottom composers and sheets with UIKit keyboard frames on the main thread using the system keyboard animation curve.'
  s.author = 'IDO'
  s.homepage = 'https://developer.apple.com/documentation/uikit/uiresponder/1621609-keyboardwillchangeframenotificat'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.frameworks = 'UIKit'
  s.dependency 'ExpoModulesCore'
end
