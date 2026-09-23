"""Seal a small source-only staging archive; never uploads or builds an IPA/APK."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent


def main():
    spec = importlib.util.spec_from_file_location('derive', HERE / 'derive.py')
    derive = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(derive)
    def git(*args):
        return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, check=True).stdout
    source = git('rev-parse', derive.SOURCE).decode().strip()
    files = {name: git('show', source + ':ido-ai-engine/backend/' + name) for name in derive.PATCHES}
    files['display-repair-source.json'] = derive.canonical(dict(sourceCommit=source,
        baseImage=derive.BASE, patches={name: derive.pin(raw) for name, raw in files.items()}))
    for name in ('derive.py', 'image-verify.py', 'stage.py'):
        files[name] = (HERE / name).read_bytes().replace(b'\r\n', b'\n')
    # Preserve the reviewed repair; staging invokes only its default read-only mode.
    files['repair-ski-try-on.py'] = git('show', source + ':scripts/experience-catalog/repair-ski-try-on.py')
    files['Dockerfile'] = ('FROM ido-display-repair-base:20260923\nUSER root\n'
        'COPY --chown=1000:1000 app /app/app\n'
        'COPY --chown=1000:1000 display-repair-source.json image-verify.py /app/\n'
        'WORKDIR /app\nUSER 1000:1000\nRUN python -B /app/image-verify.py\n'
        'LABEL io.ido.display-repair.source="' + source + '"\n').encode()
    files['delivery.json'] = derive.canonical(dict(format='ido-display-repair-stage-v1',
        sourceCommit=source, files={name: derive.pin(raw) for name, raw in files.items()}))
    output = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=output, mtime=0) as stream:
        with tarfile.open(fileobj=stream, mode='w|', format=tarfile.USTAR_FORMAT) as archive:
            for name, raw in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size, info.mode = len(raw), 0o444
                archive.addfile(info, io.BytesIO(raw))
    target = ROOT / '.tmp/display-repair-20260923-v1'
    target.mkdir(exist_ok=True)
    raw = output.getvalue()
    (target / 'display-repair-20260923-v1.tar.gz').write_bytes(raw)
    for name, content in files.items():
        path = target / 'source' / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(content)
    print(json.dumps(dict(path=str(target / 'display-repair-20260923-v1.tar.gz'),
        **derive.pin(raw), deliverySha256=hashlib.sha256(files['delivery.json']).hexdigest())))


if __name__ == '__main__':
    main()
