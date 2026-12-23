param(
    [string]$SdkRoot = $env:ANDROID_HOME,
    [string]$BuildTools = '34.0.0',
    [string]$CompilePlatform = 'android-34'
)

$ErrorActionPreference = 'Stop'
if (-not $SdkRoot) { $SdkRoot = $env:ANDROID_SDK_ROOT }
if (-not $SdkRoot) { $SdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }

$androidJar = Join-Path $SdkRoot "platforms\$CompilePlatform\android.jar"
$tools = Join-Path $SdkRoot "build-tools\$BuildTools"
$aapt = Join-Path $tools 'aapt2.exe'
$zipAlign = Join-Path $tools 'zipalign.exe'
$d8 = Join-Path $tools 'lib\d8.jar'
$signer = Join-Path $tools 'lib\apksigner.jar'
foreach ($dependency in @($androidJar, $aapt, $zipAlign, $d8, $signer)) {
    if (-not (Test-Path -LiteralPath $dependency -PathType Leaf)) { throw "Android SDK file missing: $dependency" }
}

function Invoke-BuildTool([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Build tool $Executable exited with status $LASTEXITCODE" }
}

$output = Join-Path $PSScriptRoot 'build'
$temp = Join-Path ([IO.Path]::GetTempPath()) ('runflex-android-' + [Guid]::NewGuid().ToString('N'))
$classes = Join-Path $temp 'classes'
$testClasses = Join-Path $temp 'test'
$dex = Join-Path $temp 'dex'
New-Item -ItemType Directory -Path $output, $classes, $testClasses, $dex -Force | Out-Null
$source = Join-Path $PSScriptRoot 'src\app\runflex\calendarbridge'
$testSource = Join-Path $PSScriptRoot 'test\app\runflex\calendarbridge\TimeBlocksTest.java'
$blockSource = Join-Path $source 'TimeBlocks.java'
$appSource = Join-Path $source 'CalendarBridgeActivity.java'
$classJar = Join-Path $temp 'classes.jar'
$unsigned = Join-Path $temp 'unsigned.apk'
$aligned = Join-Path $temp 'aligned.apk'
$signed = Join-Path $temp 'signed.apk'
$apk = Join-Path $output 'runflex-calendar-bridge-debug.apk'
$debugKey = Join-Path $output 'debug.p12'

Invoke-BuildTool 'javac' @('--release', '8', '-encoding', 'UTF-8', '-d', $testClasses, $blockSource, $testSource)
Invoke-BuildTool 'java' @('-cp', $testClasses, 'app.runflex.calendarbridge.TimeBlocksTest')
Invoke-BuildTool 'javac' @('--release', '8', '-encoding', 'UTF-8', '-cp', $androidJar, '-d', $classes, $blockSource, $appSource)
Invoke-BuildTool 'jar' @('--create', '--file', $classJar, '-C', $classes, '.')
Invoke-BuildTool 'java' @('-cp', $d8, 'com.android.tools.r8.D8', '--min-api', '26', '--lib', $androidJar, '--output', $dex, $classJar)
Invoke-BuildTool $aapt @('link', '-o', $unsigned, '-I', $androidJar, '--manifest', (Join-Path $PSScriptRoot 'AndroidManifest.xml'))
Invoke-BuildTool 'jar' @('--update', '--file', $unsigned, '-C', $dex, 'classes.dex')
Invoke-BuildTool $zipAlign @('-f', '4', $unsigned, $aligned)
if (-not (Test-Path -LiteralPath $debugKey -PathType Leaf)) {
    Invoke-BuildTool 'keytool' @('-genkeypair', '-storetype', 'PKCS12', '-keystore', $debugKey, '-storepass', 'android',
        '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=RunFlex Debug')
}
Invoke-BuildTool 'java' @('-jar', $signer, 'sign', '--ks', $debugKey, '--ks-key-alias', 'androiddebugkey',
    '--ks-pass', 'pass:android', '--out', $signed, $aligned)
Invoke-BuildTool 'java' @('-jar', $signer, 'verify', '--verbose', $signed)
$permissions = @(Invoke-BuildTool $aapt @('dump', 'permissions', $signed) | Where-Object { $_ -match '^uses-permission:' })
if ($permissions.Count -ne 1 -or $permissions[0] -notmatch 'android\.permission\.READ_CALENDAR\b') {
    throw 'The APK must declare only READ_CALENDAR.'
}
Copy-Item -LiteralPath $signed -Destination $apk -Force
Write-Output $apk
