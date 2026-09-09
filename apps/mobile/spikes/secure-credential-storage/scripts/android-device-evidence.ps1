[CmdletBinding()]
param(
    [ValidateSet("development", "release-evidence")]
    [string]$Profile = "release-evidence",

    [string]$AdbPath,

    [switch]$Install,

    [switch]$Launch
)

$ErrorActionPreference = "Stop"

$spikeRoot = Split-Path -Parent $PSScriptRoot
$workspaceRoot = Resolve-Path (Join-Path $spikeRoot "..\..\..\..")
$portableAdb = Join-Path $workspaceRoot ".mobile-tools\platform-tools\adb.exe"

$profiles = @{
    "development" = @{
        ArtifactName = "secure-credential-development-0.0.3-3.apk"
        Sha256 = "7EA1DC5AFA662A1BF0148EE442F51812148DE718809CCBD3953A627E77CDE38F"
        PackageName = "com.fcztcx.spike.securecredentials"
        OtherPackageName = "com.fcztcx.spike.securecredentials.release"
        VersionName = "0.0.3"
        VersionCode = "3"
        RequiresMetro = $true
    }
    "release-evidence" = @{
        ArtifactName = "secure-credential-release-evidence-0.0.4-4.apk"
        Sha256 = "B8340828779D7C48D29EBCB2F2C81AC5E1828176932E2CC7F5C65F7EBB9F61CC"
        PackageName = "com.fcztcx.spike.securecredentials.release"
        OtherPackageName = "com.fcztcx.spike.securecredentials"
        VersionName = "0.0.4"
        VersionCode = "4"
        RequiresMetro = $false
    }
}

$selected = $profiles[$Profile]
$artifactPath = Join-Path $spikeRoot ".eas-artifacts\$($selected.ArtifactName)"

function Resolve-AdbExecutable {
    param([string]$RequestedPath)

    $candidates = @()
    if ($RequestedPath) {
        $candidates += $RequestedPath
    }

    $pathCommand = Get-Command adb.exe -ErrorAction SilentlyContinue
    if ($pathCommand) {
        $candidates += $pathCommand.Source
    }

    $candidates += $portableAdb
    $localApplicationData = [Environment]::GetFolderPath("LocalApplicationData")
    $candidates += (Join-Path $localApplicationData "Android\Sdk\platform-tools\adb.exe")

    foreach ($candidate in $candidates | Select-Object -Unique) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }

    throw "ADB was not found. Install Android SDK Platform-Tools after accepting Google's SDK License, or pass -AdbPath explicitly."
}

$adb = Resolve-AdbExecutable -RequestedPath $AdbPath

function Invoke-Adb {
    param([string[]]$Arguments)

    $output = @(& $adb @Arguments 2>&1)
    if ($LASTEXITCODE -ne 0) {
        throw "ADB failed: adb $($Arguments -join ' ')`n$($output -join [Environment]::NewLine)"
    }

    return $output
}

function Get-SerialFingerprint {
    param([string]$Serial)

    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($Serial)
        $digest = [System.BitConverter]::ToString($sha256.ComputeHash($bytes)).Replace("-", "")
        return $digest.Substring(0, 12)
    }
    finally {
        $sha256.Dispose()
    }
}

if (-not (Test-Path -LiteralPath $artifactPath -PathType Leaf)) {
    throw "Expected ignored artifact is missing: $artifactPath"
}

$artifactHash = (Get-FileHash -LiteralPath $artifactPath -Algorithm SHA256).Hash
if ($artifactHash -ne $selected.Sha256) {
    throw "APK SHA-256 mismatch for $artifactPath. Expected $($selected.Sha256), received $artifactHash."
}

$deviceLines = @(Invoke-Adb -Arguments @("devices"))
$deviceRows = @(
    $deviceLines |
        Select-Object -Skip 1 |
        Where-Object { $_ -match "\S" } |
        ForEach-Object {
            $columns = $_ -split "\s+"
            [pscustomobject]@{
                Serial = $columns[0]
                State = $columns[1]
            }
        }
)

$unauthorized = @($deviceRows | Where-Object { $_.State -eq "unauthorized" })
if ($unauthorized.Count -gt 0) {
    throw "An Android device is connected but unauthorized. Unlock the phone and approve the USB debugging prompt."
}

$readyDevices = @($deviceRows | Where-Object { $_.State -eq "device" })
if ($readyDevices.Count -ne 1) {
    throw "Exactly one authorized Android device is required; found $($readyDevices.Count)."
}

$serial = $readyDevices[0].Serial
$adbPrefix = @("-s", $serial)

foreach ($conflictingPackage in @($selected.OtherPackageName, "com.fcztcx.mobile")) {
    # A missing package is an empty successful list; match exactly, not a package-name prefix.
    $installedPackages = @(Invoke-Adb -Arguments ($adbPrefix + @("shell", "pm", "list", "packages", $conflictingPackage)))
    if ($installedPackages -contains "package:$conflictingPackage") {
        throw "Callback conflict: $conflictingPackage is installed and also handles the fcztcx URI scheme. Use a separate device for this Spike. For main-app review, keep com.fcztcx.mobile and uninstall the old Spike profiles manually."
    }
}

if ($Install) {
    [void](Invoke-Adb -Arguments ($adbPrefix + @("install", "-r", $artifactPath)))
}

$packagePath = @(Invoke-Adb -Arguments ($adbPrefix + @("shell", "pm", "path", $selected.PackageName)))
if ($packagePath.Count -eq 0 -or ($packagePath -join "") -notmatch "package:") {
    throw "$($selected.PackageName) is not installed. Re-run with -Install or install the matching EAS artifact on the phone."
}

$packageDump = @(Invoke-Adb -Arguments ($adbPrefix + @("shell", "dumpsys", "package", $selected.PackageName)))
$versionNameMatch = [regex]::Match(($packageDump -join "`n"), "(?m)^\s*versionName=([^\s]+)")
$versionCodeMatch = [regex]::Match(($packageDump -join "`n"), "(?m)^\s*versionCode=(\d+)")

if (-not $versionNameMatch.Success -or -not $versionCodeMatch.Success) {
    throw "Installed package version could not be read from dumpsys."
}

$installedVersionName = $versionNameMatch.Groups[1].Value
$installedVersionCode = $versionCodeMatch.Groups[1].Value
if ($installedVersionName -ne $selected.VersionName -or $installedVersionCode -ne $selected.VersionCode) {
    throw "Installed package version is $installedVersionName ($installedVersionCode); expected $($selected.VersionName) ($($selected.VersionCode))."
}

$launchSucceeded = $false
if ($Launch) {
    $launchOutput = @(Invoke-Adb -Arguments ($adbPrefix + @("shell", "monkey", "-p", $selected.PackageName, "-c", "android.intent.category.LAUNCHER", "1")))
    $launchSucceeded = ($launchOutput -join "`n") -match "Events injected:\s*1"
    if (-not $launchSucceeded) {
        throw "The package was installed but the launcher probe did not inject an event."
    }
}

$manufacturer = (@(Invoke-Adb -Arguments ($adbPrefix + @("shell", "getprop", "ro.product.manufacturer"))) -join "").Trim()
$model = (@(Invoke-Adb -Arguments ($adbPrefix + @("shell", "getprop", "ro.product.model"))) -join "").Trim()
$androidRelease = (@(Invoke-Adb -Arguments ($adbPrefix + @("shell", "getprop", "ro.build.version.release"))) -join "").Trim()
$androidSdk = (@(Invoke-Adb -Arguments ($adbPrefix + @("shell", "getprop", "ro.build.version.sdk"))) -join "").Trim()

$result = [ordered]@{
    schemaVersion = 1
    capturedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    profile = $Profile
    packageName = $selected.PackageName
    versionName = $installedVersionName
    versionCode = $installedVersionCode
    artifactName = $selected.ArtifactName
    artifactSha256 = $artifactHash
    requiresMetro = $selected.RequiresMetro
    installedByThisRun = [bool]$Install
    launchRequested = [bool]$Launch
    launchSucceeded = $launchSucceeded
    device = [ordered]@{
        manufacturer = $manufacturer
        model = $model
        androidRelease = $androidRelease
        androidSdk = $androidSdk
        serialFingerprint = Get-SerialFingerprint -Serial $serial
    }
    privacyBoundary = "No raw device serial, token, credential, logcat, screenshot, or app-private storage was collected."
    pendingInteractiveEvidence = @(
        "OIDC Authorization Code + PKCE S256 browser login"
        "/api/account HTTP 200 and Request ID"
        "refresh and account re-verification"
        "logout, revoke, and local credential deletion"
        "process death, reboot, reinstall, device lock, and account switch"
        "accessibility, Safe Area, keyboard, and no-secret visual/log review"
    )
}

$result | ConvertTo-Json -Depth 5
