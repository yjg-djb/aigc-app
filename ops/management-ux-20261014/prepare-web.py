"""Live management web source (management-link export of purchase delivery e1d172f4) plus the console UX overlay.

Base = exactly the source that built the live management web. Every overlay file is pinned here, and every
replaced file must still hold its pinned live bytes. Consumer APP files are never touched; the overlay only
changes management-entry pages and adds console-only views (the default "panel" layouts are unchanged).
Writes a verified source directory for build-purchase-management.mjs. Never builds images or deploys.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OVERLAY = Path(__file__).resolve().parent/'overlay'
LIVE_SOURCE = 'd03b13b7084c565f2c52c7869dec247fecadb838e9ef12abec6364c840225086'  # management-link patched source manifest
# path: (overlay sha256, live sha256 or None for an added file)
FILES = {
    'management.html': ('9c4bd6c44c41188ea20c24a9ed960c6c6ce7a6876cab1e1323995f7fb2bdc744', '0f969952975360fffa33f268d8343dcf279f3671244079a39b2089d9ac44262e'),
    'src/management.tsx': ('51740bfbd112fd0a24eb1fb3e56ea820d4d6f53d8b2430c77164ca2cb940a33d', 'f27cf9bc9b76f0596de40479195728513beb9679dd90dc88f2b657f9dadb5649'),
    'src/app/components/MerchantOrderConsoleView.tsx': ('6238ac732a789cce9b3290ad1a60ae5a157200962b9b38d30fd8ab36a00dafed', None),
    'src/app/components/MerchantOrderManagementPage.tsx': ('f57e13a9a7cf5466bd1eef11a8075c18c6921de0530c6d186cc07b4a5dd8dda2', '9aa48cbaaf07b24fe4723e7e7f71085dba80406187b11163c09c66bb2596babf'),
    'src/app/components/PlatformOrderManagementPage.tsx': ('bd01fbeb4ebeaecc19077b83050828cd41556bea564a1efacf10a5628373d6c3', '3cad58d35f3d219eaa83f898fbda82ad76d0fa0d6fbaf462422391fb5e76428b'),
    'src/app/components/PlatformProductReviewPage.tsx': ('7b3355109c1b6eafbbb4e7b7b4f045d36fd8a980576c60325698a51a9f93b55f', '95a68ea7600397af3ebaf789bee3ecd4680c6d5f34e28d1fbe76a2c7520c0756'),
    'src/app/components/PlatformStoreReviewPage.tsx': ('a5616df5058486ab2d33471d0ffb2861763b41405db7220c229526aae53b860b', '8785b047ac3e96247b6af4744867213373454e53eeccd4be5e0beb99637bdcd8'),
    'src/app/components/StoreProductConsoleView.tsx': ('b7bbad16cf602865166c95be444360ee57407b91f5f88d11205ab9b555fcc08a', None),
    'src/app/components/StoreProductManagerPage.tsx': ('582615fab4ab0590e1a8164fd38da15036ef54a22147c22fbdad8a9bfeb332e9', 'c5575ec52c2e96bc48ed6348a37a1abd9962da28c554a7d07ad3efc6e1611c63'),
    'src/app/features/management/ManagementConsoleFrame.tsx': ('4071e41ed530a8dc155f12718b06ed772e28e997ae9e9391671517cfb8325c27', None),
    'src/app/features/management/ManagementEntry.tsx': ('c54cae54a091d049a69a3b38b55815821a53cf6d736ec82ecb6358563783825a', 'feca86db0511bf5484cf5d38c440c2bc26f1210ba7e5e23ae6d0bb664db5829d'),
    'src/app/features/management/ManagementPageBoundary.tsx': ('3f5aad5437c0431122fd57bc399ef29a82d66f335515c1562478cf3ace2e9805', None),
    'src/app/features/management/ManagementSplitView.tsx': ('bfdc424acd85aadaf2c30eda9074ed4eae7c945f001b5faa9447c4ddf8ea84a5', None),
    'src/app/features/management/management-console.css': ('5bd9de6f18f544f7b2f00fa5ce4509a69c5b89fef3613d42bdbbaca255ffe433', None),
    'src/app/features/management/management-document.css': ('ad7e8fb09cfae46410d18106b606f0ceb6ed0383d5fe41eebd2476739e9ee112', None),
}
spec = importlib.util.spec_from_file_location('management_ux_link_web', ROOT/'ops/management-link-fix/prepare-web.py')
L = importlib.util.module_from_spec(spec); spec.loader.exec_module(L)
D = L.D


def require(ok, code='MANAGEMENT_UX_WEB_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def overlay():
    found = sorted(p.relative_to(OVERLAY).as_posix() for p in OVERLAY.rglob('*') if p.is_file())
    require(found == sorted(FILES), 'MANAGEMENT_UX_OVERLAY_MEMBERSHIP')
    files = {}
    for name, (after, _) in FILES.items():
        raw = (OVERLAY/name).read_bytes()
        require(sha(raw) == after and b'\r' not in raw and b'preview-mocks' not in raw, 'MANAGEMENT_UX_OVERLAY_CHANGED')
        files[name] = raw
    return files


def assemble():
    files = L.assemble()
    require(D.pin(files[D.MANIFEST])['sha256'] == LIVE_SOURCE, 'MANAGEMENT_UX_LIVE_SOURCE_CHANGED')
    live = json.loads(files[D.MANIFEST])
    patch = {}
    for name, raw in overlay().items():
        before = FILES[name][1]
        if before is None: require(name not in files and name not in live['files'], 'MANAGEMENT_UX_ADDED_FILE_EXISTS')
        else: require(name in files and sha(files[name]) == before and live['files'][name]['sha256'] == before, 'MANAGEMENT_UX_LIVE_FILE_CHANGED')
        patch[name] = dict(before=None if before is None else D.pin(files[name]), after=D.pin(raw))
        files[name] = raw
    manifest = dict(live)
    manifest['files'] = {**live['files'], **{n: D.pin(files[n]) for n in FILES}}
    manifest['managementUxPatch'] = dict(liveSourceManifestSha256=LIVE_SOURCE, files=patch, consumerFilesChanged=0)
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
    return dict(sourceManifest=D.pin(files[D.MANIFEST]), files=len(files), patchedFiles=sorted(FILES))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('directory')
    print(json.dumps(prepare(parser.parse_args().directory)))
