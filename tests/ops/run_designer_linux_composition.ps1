param([string]$TestCase = '')
$ErrorActionPreference = 'Stop'
if ($TestCase -and $TestCase -notmatch '^LinuxCompositionTests\.[a-z_]+$') { throw 'INVALID_TEST_CASE' }
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$toolsDir = Join-Path $repo '.tmp/designer-linux-tools'
# Prepared local test dependencies only. Never download, build or silently change versions here.
$pins = @{
    'usr/bin/docker' = 'dda0804fca9b37a16e688356049ddf51fdd4c1a435c0a41055ec81cdf121535a'
    'wheels/cryptography-50.0.1-cp311-abi3-manylinux_2_28_x86_64.whl' = '51593d180cf6d179bde5c5d065bed81386b1f381656ae7d042b7ffc87a9895ad'
    'wheels/cffi-2.1.1-cp312-cp312-manylinux2014_x86_64.manylinux_2_17_x86_64.whl' = 'c1453022f490d2459a11819d83ad1d586e9ff65a12ac3e705ffebd46d3685dcf'
    'wheels/pycparser-3.0-py3-none-any.whl' = 'b727414169a36b7d524c1c3e31839a521725078d7b2ff038656844266160a992'
}
foreach ($item in $pins.GetEnumerator()) {
    if ((Get-FileHash -LiteralPath (Join-Path $toolsDir $item.Key) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $item.Value) {
        throw 'DESIGNER_LINUX_TEST_DEPENDENCY_CHANGED'
    }
}
$testName = 'ido-designer-linux-suite-' + [guid]::NewGuid().ToString('N').Substring(0,12)
$bootstrap = @'
import subprocess,sys,runpy,importlib
subprocess.run([sys.executable,"-m","pip","install","--no-index","--no-cache-dir","--quiet","--root-user-action=ignore","--find-links=/work/.tmp/designer-linux-tools/wheels","--target=/run/test-libs","cryptography==50.0.1","cffi==2.1.1","pycparser==3.0"],check=True)
sys.path.insert(0,"/run/test-libs")
importlib.invalidate_caches()
sys.argv=["/work/tests/ops/test_designer_linux_composition.py","-v"]
runpy.run_path(sys.argv[0],run_name="__main__")
'@
$dockerArgs = @(
    'run', '--rm', '--name', $testName, '--network', 'none', '--read-only', '--user', '0:0',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/run:rw,exec,mode=755',
    '--env', 'TMPDIR=/run', '--mount', "type=bind,source=$repo,target=/work,readonly",
    '--mount', "type=bind,source=$toolsDir/usr/bin/docker,target=/usr/bin/docker,readonly",
    '--mount', 'type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock',
    '--mount', "type=bind,source=$repo/.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py,target=/fixture/deployment-common.py,readonly",
    '--env', 'DESIGNER_TEST_COMMON_PATH=/fixture/deployment-common.py', '--env', "DESIGNER_TEST_CONTAINER=$testName",
    '--entrypoint', 'python3', 'sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84', '-B', '-c', $bootstrap
)
if ($TestCase) {
    $dockerArgs[$dockerArgs.Length - 1] = $bootstrap.Replace('runpy.run_path(sys.argv[0],run_name="__main__")', "sys.argv.append('$TestCase')`nrunpy.run_path(sys.argv[0],run_name=`"__main__`")")
}
& docker @dockerArgs
if ($LASTEXITCODE -ne 0) { throw 'DESIGNER_LINUX_COMPOSITION_TEST_FAILED' }
