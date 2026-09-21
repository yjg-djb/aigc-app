$ErrorActionPreference = 'Stop'
# Fixed existing image and read-only fixtures; no server access or image build.
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    docker run --rm --network none --read-only --user 0:0 --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add KILL --cap-add CHOWN --cap-add FOWNER --cap-add DAC_OVERRIDE --security-opt no-new-privileges --tmpfs /run:rw,mode=755 --env DESIGNER_TEST_COMMON_PATH=/fixture/common.py --mount "type=bind,source=$((Get-Location).Path)/.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py,target=/fixture/common.py,readonly" --tmpfs /var/lib/ido-mobile-candidate-v1:rw,uid=1000,gid=1000,mode=700 --mount "type=bind,source=$((Get-Location).Path)/ops,target=/work/ops,readonly" --mount "type=bind,source=$((Get-Location).Path)/tests/ops,target=/work/tests/ops,readonly" --mount "type=bind,source=$((Get-Location).Path)/.tmp/business-release/expiry-runtime-20260921-v1/runtime/runtime,target=/fixture/old,readonly" --mount "type=bind,source=$((Get-Location).Path)/.tmp/business-release/designer-runtime-20260922-v5/runtime,target=/fixture/new,readonly" --mount "type=bind,source=$((Get-Location).Path)/.tmp/business-release/designer-runtime-20260922-v5,target=/fixture/candidate,readonly" --workdir /work/tests/ops --entrypoint python3 sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84 -B -m unittest -v test_designer_selection_composition test_designer_selection_evidence test_designer_service_control test_designer_start_boundary test_designer_runtime_binding test_designer_successor_database
    if ($LASTEXITCODE -ne 0) { throw 'DESIGNER_SELECTION_COMPOSITION_FAILED' }
} finally {
    Pop-Location
}
