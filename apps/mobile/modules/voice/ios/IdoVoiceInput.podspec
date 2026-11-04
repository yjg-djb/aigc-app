Pod::Spec.new do |s|
  s.name = 'IdoVoiceInput'
  s.version = '0.1.0'
  s.summary = 'First-party system speech input (ADR-0014 internal candidate)'
  s.description = 'System speech recognition; no stored audio or automatic submission.'
  s.author = 'IDO'
  s.homepage = 'https://developer.apple.com/documentation/speech'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.frameworks = 'Speech', 'AVFoundation'
  s.dependency 'ExpoModulesCore'
end
