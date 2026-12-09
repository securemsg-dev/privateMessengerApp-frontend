# Not "MlkitTranslate": that differs from Google's "MLKitTranslate" pod only in
# letter case, and on macOS's case-insensitive disk CocoaPods then deletes this
# pod's files while installing Google's (pod install fails on Macs and EAS).
Pod::Spec.new do |s|
  s.name           = 'ExpoMlkitTranslate'
  s.version        = '1.0.0'
  s.summary        = 'On-device translation and language identification with Google ML Kit'
  s.description    = 'Local Expo module: ML Kit Translate + Language ID. No message text leaves the device.'
  s.author         = ''
  s.homepage       = 'https://developers.google.com/ml-kit/language/translation'
  # ML Kit 9 needs iOS 15.5; the app itself targets 16.4.
  s.platforms      = {
    :ios => '15.5'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'GoogleMLKit/Translate', '9.0.0'
  s.dependency 'GoogleMLKit/LanguageID', '9.0.0'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,swift}"
end
