"""Full-resolution JPEG display derivatives for the 30 experience catalog PNGs.

Same pixel size as the original (no downscaling), 4:4:4 chroma. Each image starts at quality 90 and
steps up (93, 95, 97) until it meets the fidelity floor, so texture-heavy fabrics keep detail. Refuses any
source whose bytes differ from the server-verified originals in mobile-images-manifest.json, any
source with transparency (JPEG would flatten it), and any output below the fidelity floor.
Local only: never deploys. Usage: python prepare-display-images.py PUBLIC_DIR OUTPUT_DIR
"""
from __future__ import annotations
import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import zipfile

from PIL import Image, ImageChops, ImageStat

VERSION = 'experience-display-images-20261017-v1'
QUALITIES, MIN_PSNR_DB = (90, 93, 95, 97), 43.0
HERE = Path(__file__).resolve().parent


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def psnr(left: Image.Image, right: Image.Image) -> float:
    mse = sum(value * value for value in ImageStat.Stat(ImageChops.difference(left, right)).rms) / 3
    return float('inf') if mse == 0 else 10 * math.log10(255 * 255 / mse)


def derive(source: Path, pin: dict) -> tuple[bytes, dict]:
    raw = source.read_bytes()
    if len(raw) != pin['sourceBytes'] or sha(raw) != pin['sourceSha256']: raise ValueError('SOURCE_NOT_SERVER_VERIFIED:' + source.name)
    image = Image.open(io.BytesIO(raw)); image.load()
    if image.mode != 'RGB' or 'transparency' in image.info: raise ValueError('SOURCE_HAS_TRANSPARENCY_OR_PALETTE:' + source.name)
    for quality in QUALITIES:
        buffer = io.BytesIO()
        image.save(buffer, 'JPEG', quality=quality, subsampling=0, optimize=True, progressive=True)
        output = buffer.getvalue()
        decoded = Image.open(io.BytesIO(output)); decoded.load()
        if decoded.size != image.size: raise ValueError('DERIVATIVE_SIZE_CHANGED:' + source.name)
        fidelity = psnr(image, decoded.convert('RGB'))
        if fidelity >= MIN_PSNR_DB: break
    else: raise ValueError('DERIVATIVE_FIDELITY_TOO_LOW:' + source.name)
    if len(output) >= len(raw): raise ValueError('DERIVATIVE_NOT_SMALLER:' + source.name)
    name = source.name[:-len('.png')] + '.display-v1.jpg'
    return output, {'name': name, 'source': source.name, 'sourceBytes': len(raw), 'sourceSha256': pin['sourceSha256'],
                    'width': image.size[0], 'height': image.size[1], 'bytes': len(output), 'sha256': sha(output),
                    'quality': quality, 'chroma': '4:4:4', 'psnrDb': round(fidelity, 2)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('public', type=Path); parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.exists(): raise ValueError('OUTPUT_MUST_BE_NEW')
    pins = {item['source']: item for item in json.loads((HERE / 'mobile-images-manifest.json').read_text())['files']}
    if len(pins) != 30: raise ValueError('SOURCE_PINS_INCOMPLETE')
    payload, files = {}, []
    for name in sorted(pins):
        data, item = derive(args.public / name, pins[name])
        payload[item['name']] = data; files.append(item)
    manifest = {'version': VERSION, 'basePath': '/mobile-candidate/static/experience-catalog-v1/', 'files': files,
                'bytes': sum(item['bytes'] for item in files), 'sourceBytes': sum(item['sourceBytes'] for item in files),
                'minPsnrDb': min(item['psnrDb'] for item in files), 'originalsPreserved': True, 'deploymentPerformed': False}
    manifest_raw = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
    args.output.mkdir(parents=True)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_STORED) as archive:
        for name, data in [('display-images-manifest.json', manifest_raw), *sorted(payload.items())]:
            info = zipfile.ZipInfo(name, date_time=(2026, 10, 17, 0, 0, 0)); info.external_attr = 0o644 << 16
            archive.writestr(info, data)
    (args.output / (VERSION + '.zip')).write_bytes(buffer.getvalue())
    (HERE / 'display-images-manifest.json').write_bytes(manifest_raw)
    print(json.dumps({'version': VERSION, 'files': len(files), 'bytes': manifest['bytes'], 'sourceBytes': manifest['sourceBytes'],
                      'minPsnrDb': manifest['minPsnrDb'], 'archiveSha256': sha(buffer.getvalue())}))


if __name__ == '__main__':
    main()
