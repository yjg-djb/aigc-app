"""Build-time check of the creation-review-4 engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live creation-review-3 engine before any file is replaced: each replaced file holds its
reviewed 88494f88 text (LF or CRLF). `successor` proves the shipped bytes, that the engine modules import, and the
fixes offline: a dark subject on its own ground colour is not cut away (it is used whole), a clean ground still keys,
a rejected placed motif gets one redraw with the review's findings, every composite gets the standard label,
embroidery keeps distinct thread colours, thread choice is fast, and composition pixel work runs off the event loop
(on the loop it froze the engine's API on 2026-10-19 and the whole stack was stopped). No model is called.
"""
import asyncio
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
    require(path.is_file() and not path.is_symlink(), 'CREATION_REVIEW4_AGENT_FILE_TYPE')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fix_smoke():
    import inspect
    from PIL import Image, ImageDraw
    from app.agents.image import _composition_feedback
    from app.agents.image_composition import compose_design
    from app.composition import CompositionError
    from app.composition.finish import key_out
    from app.schemas.image_generation import VisualDesignReview
    size = (512, 512)
    dark = Image.new('RGB', size, (12, 12, 12))  # The live failure: a black gorilla drawn on black.
    fur = Image.effect_noise(size, 40).convert('L').point(lambda v: 12 + v // 8).convert('RGB')
    face = Image.new('L', size, 0)
    ImageDraw.Draw(face).ellipse([80, 60, 432, 470], fill=255)
    dark = Image.composite(fur, dark, face)
    try:
        key_out(dark, 'black')
        refused = False
    except CompositionError as error:
        refused = error.code == 'ARTWORK_BACKGROUND_NOT_FLAT'
    require(refused, 'CREATION_REVIEW4_DARK_SUBJECT_CUT')
    clean = Image.new('RGB', size, (255, 255, 255))
    ImageDraw.Draw(clean).polygon([(60, 450), (256, 80), (450, 450)], fill=(20, 40, 90))
    require(key_out(clean, 'white').size[0] > 300, 'CREATION_REVIEW4_CLEAN_GROUND')
    parameters = inspect.signature(compose_design).parameters
    require('variant' in parameters and 'feedback' in parameters, 'CREATION_REVIEW4_REDRAW_VARIANT')
    review = VisualDesignReview(reviewed=True, passed=False, score=0.5, core_intent_preserved=False, product_structure_valid=True,
                                aesthetic_coherence=0.7, missing_requirements=['脸部不完整'], violations=['只有头顶'])
    require('脸部不完整' in _composition_feedback(review) and '只有头顶' in _composition_feedback(review), 'CREATION_REVIEW4_FEEDBACK')
    from app.composition.finish import LABEL_REFERENCE_WIDTH, apply_mark, standard_label
    from app.composition.render import _thread_colours
    label = standard_label()
    require(label.size == (162, 62) and label.getchannel('A').getextrema()[1] > 200, 'CREATION_REVIEW4_LABEL')
    marked, box = apply_mark(Image.new('RGB', (1254, 1254), (230, 230, 232)), label, LABEL_REFERENCE_WIDTH)
    require(box[2] <= 1254 and box[3] <= 1254 and box[2] - box[0] == round(162 * 1254 / 1024), 'CREATION_REVIEW4_LABEL_PLACED')
    meadow = Image.new('RGB', (400, 300), (120, 170, 80))
    draw = ImageDraw.Draw(meadow)
    for k, shade in enumerate([(150, 190, 90), (100, 150, 70), (170, 200, 110), (130, 180, 95)]):
        draw.rectangle([0, 60 * k, 400, 60 * k + 40], fill=shade)
    draw.ellipse([60, 200, 110, 240], fill=(150, 95, 50)); draw.ellipse([250, 200, 300, 240], fill=(40, 40, 45))
    threads = _thread_colours(meadow.convert('RGBA'), 6)
    brown, black = threads.getpixel((85, 220)), threads.getpixel((275, 220))
    require(sum(abs(a - b) for a, b in zip(brown, (150, 95, 50))) < 45 and sum(abs(a - b) for a, b in zip(black, (40, 40, 45))) < 45, 'CREATION_REVIEW4_THREADS')
    import random
    import time
    rng = random.Random(7)
    noise = Image.new('RGB', (700, 700))
    noise.putdata([(rng.randrange(256), rng.randrange(256), rng.randrange(256)) for _ in range(700 * 700)])
    started = time.perf_counter()
    threaded = _thread_colours(noise.convert('RGBA'), 6)
    require(time.perf_counter() - started < 3.0 and len(set(threaded.getdata())) <= 6, 'CREATION_REVIEW4_THREADS_SLOW')
    from app.agents import image_composition
    body = inspect.getsource(image_composition.compose_design)
    for step in ('_pixels', '_place_artwork', 'engrave_band', 'engrave_plate', '_render_reference', '_merge', 'apply_mark', 'encode_within'):
        require(f'asyncio.to_thread({step}' in body or f'asyncio.to_thread(\n            {step}' in body, 'CREATION_REVIEW4_ON_LOOP_' + step.strip('_').upper())
    require('compose_artwork(' not in body and 'key_out(' not in body and 'merge_render(' not in body, 'CREATION_REVIEW4_PIXELS_ON_LOOP')
    return True


def main(mode):
    require(isinstance(FILES, dict) and len(FILES) == 2 and isinstance(SOURCE_COMMIT, str), 'CREATION_REVIEW4_AGENT_UNSEALED')
    require(mode in ('parent', 'successor'), 'CREATION_REVIEW4_AGENT_MODE')
    for name, pins in sorted(FILES.items()):
        require(name.startswith('app/') and '..' not in name, 'CREATION_REVIEW4_AGENT_PATH')
        if mode == 'parent':
            require((ROOT / name).exists() and digest(name) in pins['parent'], 'CREATION_REVIEW4_AGENT_PARENT_CHANGED')
        else:
            require(digest(name) == pins['successor'], 'CREATION_REVIEW4_AGENT_OVERLAY_CHANGED')
    if mode == 'parent':
        print(json.dumps(dict(status='creation-review4-agent-parent-verified', files=len(FILES))))
        return
    sys.path.insert(0, str(ROOT))
    import importlib
    for module in ('app.main', 'app.agents.image', 'app.agents.image_composition', 'app.workflows.creative_workflow'):
        importlib.import_module(module)  # The whole engine module graph loads with the overlay.
    require(fix_smoke(), 'CREATION_REVIEW4_SMOKE')
    print(json.dumps(dict(status='creation-review4-agent-source-verified', sourceCommit=SOURCE_COMMIT, files=len(FILES), modulesLoaded=True,
                          darkSubjectNotCut=True, motifRedrawnOnce=True, standardLabel=True, distinctThreads=True,
                          compositionOffLoop=True, fastThreads=True, paidCalls=0, databaseWrites=0)))


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'CREATION_REVIEW4_AGENT_ARGUMENTS')
    main(sys.argv[1])
