"""Build-time check of the creation-fix engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live composition engine before any file is replaced: each replaced file holds
its reviewed be287b5e text (LF or CRLF). `successor` proves the shipped bytes, that the engine modules import, and
the two live failure shapes offline: a dense textured motif stays within the receipt budget, and artwork drawn edge
to edge (no plain ground) becomes a panel instead of failing. No model is called.
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path('/app')
FILES = None  # {path: {"parent": [lf, crlf], "successor": sha256}}; set by prepare-images.py
SOURCE_COMMIT = None


def require(ok, code):
    if not ok:
        raise SystemExit(code)


def digest(name):
    path = ROOT / name
    require(path.is_file() and not path.is_symlink(), 'CREATION_FIX_AGENT_FILE_TYPE')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fix_smoke():
    from PIL import Image, ImageChops, ImageDraw
    from app.agents.image_composition import MOTIF_BUDGET_CHARS, _motif_png
    from app.composition import AreaZone, CompositionError, compose_artwork
    from app.composition.finish import as_panel, key_out
    size = (1024, 1024)
    noise = Image.effect_noise(size, 70).convert('RGB')
    # A grassy hill full of texture on white: before the fix its motif PNG broke the receipt limit.
    hill = Image.new('L', size, 0)
    ImageDraw.Draw(hill).ellipse([60, 260, 964, 900], fill=255)
    scene = Image.composite(Image.blend(Image.new('RGB', size, (110, 170, 80)), noise, 0.35), Image.new('RGB', size, 'white'), hill)
    motif = _motif_png(key_out(scene, 'white'))
    require(motif is not None and len(motif) <= MOTIF_BUDGET_CHARS <= 200000, 'CREATION_FIX_MOTIF_BUDGET')
    # Sky and grass to every edge: key_out refuses it, the panel path keeps it whole.
    full = Image.blend(Image.new('RGB', size, (96, 160, 220)), noise, 0.4)
    ImageDraw.Draw(full).rectangle([0, 512, 1024, 1024], fill=(90, 160, 70))
    try:
        key_out(full, 'white')
        refused = False
    except CompositionError as error:
        refused = error.code == 'ARTWORK_BACKGROUND_UNEXPECTED'
    require(refused, 'CREATION_FIX_FULL_FRAME_NOT_REFUSED')
    panel = as_panel(full)
    require(panel.mode == 'RGBA' and panel.width == 1024 and 0 < panel.height < 1024, 'CREATION_FIX_PANEL')
    photo = Image.new('RGB', (800, 800), (219, 219, 221))
    ImageDraw.Draw(photo).rectangle([200, 120, 600, 720], fill=(236, 234, 228))
    zone = AreaZone(option='左胸', view='front', center_x=480, center_y=330, max_width_cm=8, max_height_cm=6, px_per_cm=14, processes=('数码直喷', '电脑刺绣'))
    placed = compose_artwork(photo, panel, zone, '电脑刺绣')
    outside, original = placed.image.copy(), photo.copy()
    outside.paste((0, 0, 0), placed.changed_box); original.paste((0, 0, 0), placed.changed_box)
    require(ImageChops.difference(outside, original).getbbox() is None, 'CREATION_FIX_PHOTO_TOUCHED')
    return True


def main(mode):
    require(isinstance(FILES, dict) and len(FILES) == 3 and isinstance(SOURCE_COMMIT, str), 'CREATION_FIX_AGENT_UNSEALED')
    require(mode in ('parent', 'successor'), 'CREATION_FIX_AGENT_MODE')
    for name, pins in sorted(FILES.items()):
        require(name.startswith('app/') and '..' not in name, 'CREATION_FIX_AGENT_PATH')
        if mode == 'parent':
            require((ROOT / name).exists() and digest(name) in pins['parent'], 'CREATION_FIX_AGENT_PARENT_CHANGED')
        else:
            require(digest(name) == pins['successor'], 'CREATION_FIX_AGENT_OVERLAY_CHANGED')
    if mode == 'parent':
        print(json.dumps(dict(status='creation-fix-agent-parent-verified', files=len(FILES))))
        return
    sys.path.insert(0, str(ROOT))
    import importlib
    for module in ('app.agents.image', 'app.agents.image_composition', 'app.workflows.creative_workflow', 'app.tasks.dependencies'):
        importlib.import_module(module)  # The whole engine module graph loads with the overlay.
    require(fix_smoke(), 'CREATION_FIX_SMOKE')
    print(json.dumps(dict(status='creation-fix-agent-source-verified', sourceCommit=SOURCE_COMMIT, files=len(FILES), modulesLoaded=True,
                          motifWithinBudget=True, fullFrameAsPanel=True, photoUnchangedOutsideZone=True, paidCalls=0, databaseWrites=0)))


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'CREATION_FIX_AGENT_ARGUMENTS')
    main(sys.argv[1])
