param(
  [ValidateSet('module-release', 'app-debug', 'app-release')]
  [string]$Target = 'module-release'
)

$ErrorActionPreference = 'Stop'
$spikeRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repositoryRoot = (Resolve-Path (Join-Path $spikeRoot '../../../..')).Path
$nativeCache = Join-Path $repositoryRoot '.tmp/alipay-native'
$toolchain = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'android-toolchain.json') -Raw | ConvertFrom-Json
$publicInput = Get-Content -LiteralPath (Join-Path $spikeRoot 'spike.public.json') -Raw | ConvertFrom-Json
$expectedPackage = switch ($publicInput.environment) {
  'development' { 'com.fcztcx.spike.alipay' }
  'release-evidence' { 'com.fcztcx.spike.alipay.release' }
  default { throw 'Only isolated development/release-evidence builds are permitted.' }
}
if ($Target -eq 'app-release' -and $publicInput.environment -ne 'release-evidence') { throw 'An app Release build requires the release-evidence public configuration and fresh CNG generation.' }
if ($Target -eq 'app-debug' -and $publicInput.environment -ne 'development') { throw 'An app Development build requires the development public configuration and fresh CNG generation.' }
$androidRoot = (Resolve-Path (Join-Path $spikeRoot 'android')).Path
$applicationGradle = Get-Content -LiteralPath (Join-Path $androidRoot 'app/build.gradle') -Raw
if ($applicationGradle -notmatch ('applicationId\s+[''"]' + [regex]::Escape($expectedPackage) + '[''"]')) { throw 'Regenerate this isolated profile before building.' }
$properties = Get-Content -LiteralPath (Join-Path $androidRoot 'gradle.properties') -Raw
foreach ($requiredProperty in @('newArchEnabled', 'hermesEnabled', 'android.enableMinifyInReleaseBuilds', 'android.enableShrinkResourcesInReleaseBuilds')) {
  if ($properties -notmatch ('(?m)^' + [regex]::Escape($requiredProperty) + '=true\s*$')) { throw 'New Architecture, Hermes, Release R8 and resource shrinking must remain enabled.' }
}
$wrapper = Get-Content -LiteralPath (Join-Path $androidRoot 'gradle/wrapper/gradle-wrapper.properties') -Raw
if ($wrapper -notmatch ('gradle-' + [regex]::Escape($toolchain.gradle.version) + '-bin\.zip')) { throw 'CNG Gradle version differs from the reviewed portable toolchain.' }

foreach ($artifact in @($toolchain.java, $toolchain.commandLineTools, $toolchain.gradle)) {
  $archive = Join-Path $nativeCache $artifact.archive
  if (!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $artifact.sha256) { throw ('Missing or changed verified toolchain archive: ' + $artifact.archive) }
}
$env:JAVA_HOME = Join-Path $nativeCache $toolchain.java.home
$env:ANDROID_HOME = Join-Path $nativeCache 'sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:ANDROID_USER_HOME = Join-Path $nativeCache 'android-user'
$env:GRADLE_USER_HOME = Join-Path $nativeCache 'gradle-cache'
$env:NODE_ENV = if ($Target -eq 'app-debug') { 'development' } else { 'production' }
# This app has one reviewed public JSON input; never load unrelated local .env files.
$env:EXPO_NO_DOTENV = '1'
$env:IDO_ALIPAY_SPIKE_ROOT = $spikeRoot
$gradle = Join-Path (Join-Path $nativeCache $toolchain.gradle.home) 'bin/gradle.bat'
foreach ($required in @((Join-Path $env:JAVA_HOME 'bin/javac.exe'), $gradle,
  (Join-Path $env:ANDROID_HOME ('platforms/android-' + $toolchain.sdk.compileSdk + '/android.jar')),
  (Join-Path $env:ANDROID_HOME ('build-tools/' + $toolchain.sdk.buildTools + '/aapt2.exe')))) {
  if (!(Test-Path -LiteralPath $required)) { throw 'The reviewed portable JDK/Android SDK is not fully installed.' }
}
[string[]]$gradleTasks = switch ($Target) {
  'module-release' { @(':fcztcx-spikes-alipay:compileReleaseKotlin') }
  'app-debug' { @(':app:assembleDebug') }
  'app-release' { @(':app:assembleRelease') }
}
Push-Location -LiteralPath $androidRoot
try {
  # Build only. No install, upload, native-source edits, signing retrieval or provider calls.
  # Keep Maven artifact reuse local to this workspace. Gradle still verifies the remote repository checksum.
  $localMavenCache = '-Dmaven.repo.local=' + (Join-Path $nativeCache 'maven-cache')
  & $gradle @gradleTasks '--no-daemon' '--console=plain' '--max-workers=2' $localMavenCache '-PreactNativeArchitectures=arm64-v8a' '--init-script' (Join-Path $PSScriptRoot 'windows-build-paths.init.gradle')
  if ($LASTEXITCODE -ne 0) { throw ('Native ' + $Target + ' build failed with exit code ' + $LASTEXITCODE) }
} finally { Pop-Location }
