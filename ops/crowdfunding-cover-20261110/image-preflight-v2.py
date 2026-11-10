"""Extra read-only guards for the v2 image build; embedded in the reviewed image-only builder."""
PREVIOUS_FOLDER = Path('/var/tmp/ido-crowdfunding-api-20261110-v1')
PREVIOUS_SCRIPT_SHA = 'fb82ad8056611422d38cf77decec5e015a33fc5306596ccea5cb9fab339c2b90'
METADATA_PROGRAM = r"""import { lstatSync } from 'node:fs';
console.log(JSON.stringify(['/app/server/engines','/app/server/engines/product-photo-oss-storage.ts'].map(path => {
 const s=lstatSync(path); return {path,kind:s.isDirectory()?'directory':s.isFile()?'file':'other',mode:(s.mode&0o7777).toString(8),uid:s.uid,gid:s.gid};
})));"""
EXPECTED_METADATA = [
    dict(path='/app/server/engines', kind='directory', mode='700', uid=1000, gid=1000),
    dict(path='/app/server/engines/product-photo-oss-storage.ts', kind='file', mode='400', uid=1000, gid=1000),
]


def verify_metadata(identifier):
    actual = json.loads(run_node(identifier, ['--input-type=module', '-e', METADATA_PROGRAM]))
    require(actual == EXPECTED_METADATA, 'HOTFIX_ENGINE_METADATA_CHANGED')
    return actual


def prior_rows(raw):
    rows = [json.loads(s) for s in raw.decode().splitlines() if s.startswith('{')]
    require(len(rows) == 4, 'HOTFIX_PREVIOUS_LOG_SHAPE')
    first, built, compared, last = rows
    require(first.get('phase') == 'inputs-verified' and first.get('contextFiles') == 130
            and first.get('parentLayers') == 3 and first.get('failedLayers') == 4, 'HOTFIX_PREVIOUS_INPUTS')
    require(built.get('phase') == 'image-built' and built.get('layers') == 4
            and re.fullmatch(r'sha256:[a-f0-9]{64}', built.get('image', '')) is not None, 'HOTFIX_PREVIOUS_IMAGE')
    require(compared.get('phase') == 'tree-compared' and compared.get('paths') == 12860 and compared.get('changedCount') == 9
            and compared.get('changedPaths') == sorted(CHANGED_PATHS + ['/app/server/engines']), 'HOTFIX_PREVIOUS_DIFF')
    require(last == dict(status='api-hotfix-image-failed', code='HOTFIX_TREE_SCOPE', servicesChanged=False,
                         databaseWrites=0, mobileBuilds=0), 'HOTFIX_PREVIOUS_RESULT')
    return built['image']


def prior_file(path):
    import stat
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        s = os.fstat(fd)
        require(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and s.st_nlink == 1 and s.st_size <= 3000000, 'HOTFIX_PREVIOUS_FILE')
        with os.fdopen(fd, 'rb', closefd=False) as stream: return stream.read(3000001)
    finally:
        os.close(fd)


def verify_previous_attempt():
    require(not (PREVIOUS_FOLDER / 'receipt.json').exists() and not (PREVIOUS_FOLDER / 'receipt.json').is_symlink(), 'HOTFIX_PREVIOUS_RECEIPT_PRESENT')
    require(sha(prior_file(PREVIOUS_FOLDER / 'run.py')) == PREVIOUS_SCRIPT_SHA, 'HOTFIX_PREVIOUS_SCRIPT_CHANGED')
    raw = prior_file(PREVIOUS_FOLDER / 'progress.log')
    previous_image = prior_rows(raw)
    state = command(['/usr/bin/systemctl', 'show', 'ido-crowdfunding-api-20261110-v1.service', '--no-pager',
                     '--property=ActiveState,SubState,Result,ExecMainStatus']).decode().splitlines()
    require(dict(s.split('=', 1) for s in state if '=' in s) ==
            dict(ActiveState='failed', SubState='failed', Result='exit-code', ExecMainStatus='1'), 'HOTFIX_PREVIOUS_UNIT_CHANGED')
    require(image(previous_image)['Id'] == previous_image, 'HOTFIX_PREVIOUS_IMAGE_MISSING')
    return dict(operation=PREVIOUS_FOLDER.name, image=previous_image, logSha256=sha(raw), failure='HOTFIX_TREE_SCOPE')
