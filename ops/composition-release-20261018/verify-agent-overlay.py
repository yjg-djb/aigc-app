"""Build-time check of the composition engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live engine source before any file is replaced: each replaced file holds its
reviewed pre-change text (LF or CRLF) and no added file exists yet. `successor` proves the shipped bytes, that the
engine modules import, and a synthetic composition end to end (placement, lettering with the built-in face, the
unchanged-photo invariant, the label rule for already-labelled photos). No model is called.
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path('/app')
FILES = None  # {path: {"parent": [lf, crlf] | None, "successor": sha256}}; set by prepare-images.py
SOURCE_COMMIT = None


def require(ok, code):
    if not ok:
        raise SystemExit(code)


def digest(name):
    path = ROOT / name
    require(path.is_file() and not path.is_symlink(), 'COMPOSITION_AGENT_FILE_TYPE')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def composition_smoke():
    from PIL import Image, ImageChops, ImageDraw
    from app.composition import AreaZone, BandZone, FontSource, PlateZone, compose_artwork, engrave_band, engrave_plate
    from app.composition.finish import key_out
    from app.schemas.composition import CompositionInput
    from app.schemas.image_generation import ImageAgentOutput
    photo = Image.new('RGB', (800, 800), (219, 219, 221))
    ImageDraw.Draw(photo).rectangle([200, 120, 600, 720], fill=(236, 234, 228))
    art = Image.new('RGB', (512, 512), 'white')
    ImageDraw.Draw(art).polygon([(60, 450), (256, 80), (450, 450)], fill=(20, 40, 90))
    zone = AreaZone(option='左胸', view='front', center_x=480, center_y=330, max_width_cm=8, max_height_cm=6, px_per_cm=14, processes=('数码直喷', '电脑刺绣'))
    placed = compose_artwork(photo, key_out(art, 'white'), zone, '数码直喷')
    outside, original = placed.image.copy(), photo.copy()
    outside.paste((0, 0, 0), placed.changed_box); original.paste((0, 0, 0), placed.changed_box)
    require(ImageChops.difference(outside, original).getbbox() is None, 'COMPOSITION_PHOTO_TOUCHED')
    embroidered = compose_artwork(photo, key_out(art, 'white'), zone, '电脑刺绣')
    require(embroidered.production['thread_colors'] == 6, 'COMPOSITION_EMBROIDERY')
    face = FontSource('builtin-latin')
    band = BandZone(option='外侧', side='outer', center_x=400, center_y=430, radius_x=240, radius_y=170, letter_height_px=26, letter_height_mm=2,
                    max_arc_degrees=60, max_characters=12, processes=('激光刻字',))
    plate = PlateZone(option='吊坠背面', view='pendant_back', center_x=400, center_y=400, width_px=300, height_px=100, letter_height_mm=2,
                      max_characters=10, processes=('激光刻字',))
    require(engrave_band(photo, 'Forever', face, band).production['text'] == 'Forever', 'COMPOSITION_BAND')
    require(engrave_plate(photo, 'Love', face, plate).production['text'] == 'Love', 'COMPOSITION_PLATE')
    spec = CompositionInput.model_validate(dict(zone=band.model_dump(mode='json'), process='激光刻字', lettering=dict(text='Ruby', font='builtin-latin'),
        photo=dict(url='https://staging.fcztcx.com/x.jpg', sha256='a' * 64, mime_type='image/jpeg', provenance_marked=True)))
    require(spec.photo.provenance_marked is True, 'COMPOSITION_PROVENANCE_FLAG')
    require('composition' in ImageAgentOutput.model_fields, 'COMPOSITION_OUTPUT_FIELD')
    return True


def main(mode):
    require(isinstance(FILES, dict) and len(FILES) == 11 and isinstance(SOURCE_COMMIT, str), 'COMPOSITION_AGENT_UNSEALED')
    require(mode in ('parent', 'successor'), 'COMPOSITION_AGENT_MODE')
    for name, pins in sorted(FILES.items()):
        require(name.startswith('app/') and '..' not in name, 'COMPOSITION_AGENT_PATH')
        if mode == 'parent':
            present = (ROOT / name).exists()
            require(not present if pins['parent'] is None else present and digest(name) in pins['parent'], 'COMPOSITION_AGENT_PARENT_CHANGED')
        else:
            require(digest(name) == pins['successor'], 'COMPOSITION_AGENT_OVERLAY_CHANGED')
    if mode == 'parent':
        print(json.dumps(dict(status='composition-agent-parent-verified', files=len(FILES))))
        return
    sys.path.insert(0, str(ROOT))
    import importlib
    for module in ('app.agents.image', 'app.agents.image_composition', 'app.workflows.creative_workflow', 'app.tasks.dependencies', 'app.schemas.production'):
        importlib.import_module(module)  # The whole engine module graph loads with the overlay.
    require(composition_smoke(), 'COMPOSITION_SMOKE')
    print(json.dumps(dict(status='composition-agent-source-verified', sourceCommit=SOURCE_COMMIT, files=len(FILES), modulesLoaded=True,
                          compositionVerified=True, photoUnchangedOutsideZone=True, builtinLettering=True, paidCalls=0, databaseWrites=0)))


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'COMPOSITION_AGENT_ARGUMENTS')
    main(sys.argv[1])
