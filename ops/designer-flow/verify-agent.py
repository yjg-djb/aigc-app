"""Verify preserved source inventories and imports without invoking any provider."""
import ast
import hashlib
import json
import sys
from pathlib import Path


def verify(root):
    patch = json.loads((root / 'designer-flow-source.json').read_bytes())
    if (patch['format'] != 'ido-designer-flow-overlay-v1' or patch['role'] != 'agent'
            or patch['baseImage'] != 'sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c'):
        raise ValueError('IMAGE_OVERLAY_INVALID')
    original = json.loads((root / 'ai-operations-source.json').read_bytes())
    previous = json.loads((root / 'display-repair-source.json').read_bytes())
    expected = {item['path']: {key: item[key] for key in ('bytes', 'sha256')} for item in original['files']}
    expected.update(previous['patches'])
    expected.update(patch['patches'])
    found = set()
    for path in (root / 'app').rglob('*'):
        if path.is_symlink():
            raise ValueError('IMAGE_SOURCE_LINK')
        if path.is_file():
            found.add(path.relative_to(root).as_posix())
        elif not path.is_dir():
            raise ValueError('IMAGE_SOURCE_TYPE')
    if found != set(expected):
        raise ValueError('IMAGE_SOURCE_SET')
    for name, item in expected.items():
        raw = (root / name).read_bytes()
        if {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()} != item:
            raise ValueError('IMAGE_SOURCE_BYTES')
        if name.endswith('.py'):
            ast.parse(raw)
    return patch, len(found)


def main():
    root = Path('/app')
    patch, count = verify(root)
    sys.path.insert(0, str(root))
    from app.agents.image import ImageAgent
    from app.agents.presentation import PresentationAgent
    from app.image_generation.capture import generated_image_handoff
    from app.models.providers.ark import ArkModelProvider

    from app.runtime import create_runtime_app
    if not all(callable(item) for item in (create_runtime_app, ImageAgent, PresentationAgent,
                                           ArkModelProvider, generated_image_handoff)):
        raise ValueError('IMAGE_IMPORT_FAILED')
    print(json.dumps({'status': 'offline-image-verified', 'role': 'agent',
                      'sourceCommit': patch['sourceCommit'], 'files': count,
                      'paidCalls': 0, 'runtimeStarted': False}))


if __name__ == '__main__':
    main()
