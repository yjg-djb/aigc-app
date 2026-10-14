"""Live management web source (purchase delivery e1d172f4) plus the management request-scope fix only.

The unmodified source rebuilds the live bundle byte-for-byte; this export changes one browser file.
Writes a verified source directory for build-purchase-management.mjs. Never builds images or deploys.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
LIVE_SOURCE = 'e1d172f4d0064e7468474736eb252d4fecefee3f32119b4f405a8bd69cc53d4a'
LIVE_WEB = '7de8f12a0ca292dffe9b1ef1e3f86982788ee4b141d67206e4fd12f6e46538f4'
FIX = '1168002c7827505f98590eef729b7199be14e378'
TRANSPORT_BASE = 'd3e7a443048ab2e745216eca447dde6933906717'
TRANSPORT = 'src/app/services/httpTransport.ts'
spec = importlib.util.spec_from_file_location('management_link_purchase', ROOT/'ops/designer-workspace/prepare-purchase-delivery.py')
D = importlib.util.module_from_spec(spec); spec.loader.exec_module(D)


def require(ok, code='MANAGEMENT_LINK_WEB_REFUSED'):
    if not ok: raise ValueError(code)


def blob(commit, name):
    return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)


def assemble():
    files = D.assemble()
    require(D.pin(files[D.MANIFEST])['sha256'] == LIVE_SOURCE, 'MANAGEMENT_LINK_WEB_LIVE_SOURCE_CHANGED')
    require(files[TRANSPORT] == blob(TRANSPORT_BASE, TRANSPORT), 'MANAGEMENT_LINK_WEB_TRANSPORT_BASE_CHANGED')
    fixed = blob(FIX, TRANSPORT)
    require(fixed != files[TRANSPORT], 'MANAGEMENT_LINK_WEB_FIX_MISSING')
    live = json.loads(files[D.MANIFEST])
    files[TRANSPORT] = fixed
    manifest = dict(live)
    manifest['files'] = {**live['files'], TRANSPORT: dict(**D.pin(fixed), sourceCommit=FIX)}
    manifest['managementLinkPatch'] = dict(liveSourceManifestSha256=LIVE_SOURCE, liveWebManifestSha256=LIVE_WEB,
        fixCommit=FIX, files={TRANSPORT: dict(before=D.pin(blob(TRANSPORT_BASE, TRANSPORT)), after=D.pin(fixed))})
    files[D.MANIFEST] = D.canonical(manifest)
    return files


def prepare(directory):
    files = assemble()
    source = Path(directory)
    source.mkdir(parents=True)  # Refuse an existing or partial export.
    for name, raw in files.items():
        target = source / D.safe_name(name)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as output: output.write(raw)
    return dict(sourceManifest=D.pin(files[D.MANIFEST]), files=len(files), patchedFiles=[TRANSPORT], fixCommit=FIX)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('directory')
    print(json.dumps(prepare(parser.parse_args().directory)))
