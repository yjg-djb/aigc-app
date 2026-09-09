$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../../..')).Path
$nativeCache = [IO.Path]::GetFullPath((Join-Path $repositoryRoot '.tmp/alipay-native'))
$toolchain = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'android-toolchain.json') -Raw | ConvertFrom-Json
if ($env:OS -ne 'Windows_NT' -or $toolchain.platform -ne 'windows-x64') { throw 'This portable toolchain supports Windows x64 only.' }

function Assert-CachePath([string]$Path) {
  $absolute = [IO.Path]::GetFullPath($Path)
  if ($absolute -ne $nativeCache -and !$absolute.StartsWith($nativeCache + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Toolchain paths must remain inside the isolated cache.'
  }
  $ancestor = $absolute
  while ($ancestor -and $ancestor -ne $repositoryRoot) {
    if (Test-Path -LiteralPath $ancestor) {
      $item = Get-Item -LiteralPath $ancestor
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Toolchain cache paths must not contain junctions or symbolic links.' }
    }
    $ancestor = [IO.Path]::GetDirectoryName($ancestor)
  }
  return $absolute
}

function Get-VerifiedArchive($Artifact) {
  $archive = Assert-CachePath (Join-Path $nativeCache $Artifact.archive)
  if (!(Test-Path -LiteralPath $archive)) {
    $partial = Assert-CachePath ($archive + '.partial')
    Write-Host ('Downloading ' + $Artifact.archive)
    Invoke-WebRequest -Uri $Artifact.url -OutFile $partial
    if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $Artifact.sha256) { throw ('Download checksum mismatch: ' + $Artifact.archive) }
    # Both final absolute paths are checked before this single-file move.
    Move-Item -LiteralPath $partial -Destination $archive
  }
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Artifact.sha256) { throw ('Cached archive checksum mismatch: ' + $Artifact.archive) }
  return $archive
}

function Expand-VerifiedTool($Artifact, [string]$Parent, [string]$Executable) {
  $archive = Get-VerifiedArchive $Artifact
  $destination = Assert-CachePath (Join-Path $nativeCache $Parent)
  $executablePath = Assert-CachePath (Join-Path $nativeCache ($Artifact.home + '/' + $Executable))
  if (!(Test-Path -LiteralPath $executablePath)) {
    if (Test-Path -LiteralPath $destination) { throw ('Incomplete tool installation; inspect before retrying: ' + $destination) }
    Expand-Archive -LiteralPath $archive -DestinationPath $destination
  }
  if (!(Test-Path -LiteralPath $executablePath)) { throw 'Verified archive did not provide the required tool.' }
}

$null = Assert-CachePath $nativeCache
$null = New-Item -Path $nativeCache -ItemType Directory -Force
Expand-VerifiedTool $toolchain.java 'jdk' 'bin/javac.exe'
Expand-VerifiedTool $toolchain.gradle 'gradle-dist' 'bin/gradle.bat'
$toolsArchive = Get-VerifiedArchive $toolchain.commandLineTools
$toolsHome = Assert-CachePath (Join-Path $nativeCache ('sdk/cmdline-tools/' + $toolchain.commandLineTools.version))
$sdkManager = Join-Path $toolsHome 'bin/sdkmanager.bat'
if (!(Test-Path -LiteralPath $sdkManager)) {
  $staging = Assert-CachePath (Join-Path $nativeCache 'command-line-stage')
  if ((Test-Path -LiteralPath $staging) -or (Test-Path -LiteralPath $toolsHome)) { throw 'Incomplete command-line tools installation; inspect before retrying.' }
  Expand-Archive -LiteralPath $toolsArchive -DestinationPath $staging
  $source = Assert-CachePath ((Resolve-Path (Join-Path $staging 'cmdline-tools')).Path)
  $destination = Assert-CachePath $toolsHome
  $null = New-Item -Path ([IO.Path]::GetDirectoryName($destination)) -ItemType Directory -Force
  Move-Item -LiteralPath $source -Destination $destination
}

# Process-local environment only; no system PATH or global Android configuration changes.
$env:JAVA_HOME = Join-Path $nativeCache $toolchain.java.home
$env:ANDROID_HOME = Join-Path $nativeCache 'sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:ANDROID_USER_HOME = Join-Path $nativeCache 'android-user'
$env:GRADLE_USER_HOME = Join-Path $nativeCache 'gradle-cache'
# SDK Manager verifies Google's package metadata and presents any unaccepted SDK license.
# Do not pipe automatic acceptance or request unrelated licenses/packages.
[string[]]$sdkPackages = @('platforms;android-' + $toolchain.sdk.compileSdk)
$sdkPackages += 'build-tools;' + $toolchain.sdk.buildTools
$sdkPackages += @($toolchain.sdk.additionalBuildTools | ForEach-Object { 'build-tools;' + $_ })
$sdkPackages += 'ndk;' + $toolchain.sdk.ndk
$sdkPackages += 'cmake;' + $toolchain.sdk.cmake
$sdkPackages += 'platform-tools'
& $sdkManager ('--sdk_root=' + $env:ANDROID_HOME) '--install' @sdkPackages
if ($LASTEXITCODE -ne 0) { throw ('Android SDK installation failed with exit code ' + $LASTEXITCODE) }
Write-Host 'Verified portable Android toolchain is ready in .tmp/alipay-native.'
