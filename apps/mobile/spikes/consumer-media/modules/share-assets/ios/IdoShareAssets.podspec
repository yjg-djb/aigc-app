Pod::Spec.new do |s|
  s.name = 'IdoShareAssets'
  s.version = '0.1.0'
  s.summary = 'Isolated clipboard and QR poster spike'
  s.description = 'Explicit copy and add-only photo export. No clipboard or gallery reads.'
  s.author = 'IDO'
  s.homepage = 'https://developer.apple.com/documentation/photokit'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.frameworks = 'UIKit', 'Photos', 'CoreImage'
  s.dependency 'ExpoModulesCore'
end
