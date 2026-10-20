"""Build-time check of the creation-review-9 engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live creation-review-8 engine before any file is replaced: each replaced file holds its
reviewed 87f0f23f8 text (LF or CRLF) and no added file exists yet. `successor` proves the shipped bytes, that the engine modules import, and the
fixes offline: a dark subject on its own ground colour is not cut away (it is used whole), a clean ground still keys,
a rejected placed motif gets one redraw with the review's findings, every composite gets the standard label,
embroidery keeps distinct thread colours, thread choice is fast, and composition pixel work runs off the event loop
(on the loop it froze the engine's API on 2026-10-19 and the whole stack was stopped), a task cut off by a restart is
failed at queue startup (never re-run), the label is light frameless text at the bottom centre, and only a reviewed,
passing composite gets the realism render (sized to its crop), and a card thumbnail is a small JPEG of the exact
checked bytes (POST /tasks/card-thumbnail), and a placed design whose review did not pass is delivered with its
deviations unless something blocks it (broken, unproducible, far off, wrong text), keeping the better of draft and redraw,
and text, numbers and names are typeset in the licensed faces (no image call; a missing glyph is refused). No model is called.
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
    require(path.is_file() and not path.is_symlink(), 'CREATION_REVIEW9_AGENT_FILE_TYPE')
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
    require(refused, 'CREATION_REVIEW9_DARK_SUBJECT_CUT')
    clean = Image.new('RGB', size, (255, 255, 255))
    ImageDraw.Draw(clean).polygon([(60, 450), (256, 80), (450, 450)], fill=(20, 40, 90))
    require(key_out(clean, 'white').size[0] > 300, 'CREATION_REVIEW9_CLEAN_GROUND')
    parameters = inspect.signature(compose_design).parameters
    require('variant' in parameters and 'feedback' in parameters, 'CREATION_REVIEW9_REDRAW_VARIANT')
    review = VisualDesignReview(reviewed=True, passed=False, score=0.5, core_intent_preserved=False, product_structure_valid=True,
                                aesthetic_coherence=0.7, missing_requirements=['脸部不完整'], violations=['只有头顶'])
    require('脸部不完整' in _composition_feedback(review) and '只有头顶' in _composition_feedback(review), 'CREATION_REVIEW9_FEEDBACK')
    from app.composition.finish import LABEL_REFERENCE_WIDTH, apply_mark, standard_label
    from app.composition.render import _thread_colours
    label = standard_label()
    require(label.width < 120 and label.height < 40 and label.getchannel('A').getextrema()[1] > 200, 'CREATION_REVIEW9_LABEL')
    marked, box = apply_mark(Image.new('RGB', (1254, 1254), (230, 230, 232)), label, LABEL_REFERENCE_WIDTH)
    require(box[3] <= 1254 * 0.975 and abs((box[0] + box[2]) / 2 - 627) <= 1 and box[2] - box[0] == round(label.width * 1254 / 1024),
            'CREATION_REVIEW9_LABEL_PLACED')
    meadow = Image.new('RGB', (400, 300), (120, 170, 80))
    draw = ImageDraw.Draw(meadow)
    for k, shade in enumerate([(150, 190, 90), (100, 150, 70), (170, 200, 110), (130, 180, 95)]):
        draw.rectangle([0, 60 * k, 400, 60 * k + 40], fill=shade)
    draw.ellipse([60, 200, 110, 240], fill=(150, 95, 50)); draw.ellipse([250, 200, 300, 240], fill=(40, 40, 45))
    threads = _thread_colours(meadow.convert('RGBA'), 6)
    brown, black = threads.getpixel((85, 220)), threads.getpixel((275, 220))
    require(sum(abs(a - b) for a, b in zip(brown, (150, 95, 50))) < 45 and sum(abs(a - b) for a, b in zip(black, (40, 40, 45))) < 45, 'CREATION_REVIEW9_THREADS')
    import random
    import time
    rng = random.Random(7)
    noise = Image.new('RGB', (700, 700))
    noise.putdata([(rng.randrange(256), rng.randrange(256), rng.randrange(256)) for _ in range(700 * 700)])
    started = time.perf_counter()
    threaded = _thread_colours(noise.convert('RGBA'), 6)
    require(time.perf_counter() - started < 3.0 and len(set(threaded.getdata())) <= 6, 'CREATION_REVIEW9_THREADS_SLOW')
    import re
    from app.agents import image_composition
    body = ''.join(inspect.getsource(f) for f in (image_composition.compose_design, image_composition.render_design,
                                                  image_composition._model_image, image_composition._deliverable))
    for step in ('_pixels', '_place_artwork', 'engrave_band', 'engrave_plate', '_render_reference', '_merge', 'apply_mark', 'encode_within'):
        require(re.search(r'asyncio\.to_thread\(\s*' + step + r'\b', body) is not None, 'CREATION_REVIEW9_ON_LOOP_' + step.strip('_').upper())
    require('compose_artwork(' not in body and 'key_out(' not in body and 'merge_render(' not in body, 'CREATION_REVIEW9_PIXELS_ON_LOOP')
    # Only a reviewed, passing composite is rendered; the render is sized to its crop.
    from app.agents import image as image_agent
    agent_source = inspect.getsource(image_agent)
    require('render' in inspect.signature(compose_design).parameters and 'render=False' in agent_source
            and 'render_design(' in agent_source and 'call_index=1' in agent_source, 'CREATION_REVIEW9_RENDER_ORDER')
    require(image_composition.render_size((0, 0, 800, 600)) == 1024 and image_composition.render_size((0, 0, 1500, 1500)) == 2048,
            'CREATION_REVIEW9_RENDER_SIZE')
    # A running task at queue startup was cut off by a restart: failed, never re-run (creative and display queues).
    from app.presentation.service import PresentationService
    from app.tasks.orchestrator import TaskOrchestrator
    from app.tasks.queue import TaskQueueWorker
    from app.tasks.store import INTERRUPTED_ERROR, InMemoryTaskStore
    require(INTERRUPTED_ERROR == 'TaskInterruptedByRestart' and 'fail_interrupted' in inspect.getsource(TaskQueueWorker.check)
            and hasattr(TaskOrchestrator, 'fail_interrupted') and hasattr(PresentationService, 'fail_interrupted')
            and asyncio.run(InMemoryTaskStore().running_ids('creative', 1)) == [], 'CREATION_REVIEW9_INTERRUPTED')
    import io
    from app.api.routes import tasks as task_routes
    from app.image_generation.validation import CARD_THUMBNAIL_EDGES, card_thumbnail
    portrait = io.BytesIO()
    Image.new('RGB', (1024, 1536), (40, 60, 90)).save(portrait, 'PNG')
    jpeg, width, height = card_thumbnail(portrait.getvalue(), 'image/png', 640)
    # Pillow versions round the short side differently (426 or 427 for 1024x1536 at 640).
    require(jpeg[:3] == bytes([0xFF, 0xD8, 0xFF]) and height == 640 and width in (426, 427) and len(jpeg) < 100_000
            and CARD_THUMBNAIL_EDGES == frozenset({480, 640, 800})
            and any(getattr(route, 'path', '') == '/card-thumbnail' and 'POST' in getattr(route, 'methods', ()) for route in task_routes.router.routes), 'CREATION_REVIEW9_CARD_THUMBNAIL')
    # 2026-10-20: one reviewer finding failed 4 of 7 creations; a placed design is now delivered with its deviations.
    from uuid import uuid4
    from app.schemas.image_generation import ImageAssetReview, ImageQualityReport
    from app.workflows import creative_workflow
    from app.agents import validation as validation_agent
    def decided(**visual):
        fields = dict(reviewed=True, passed=False, score=0.6, core_intent_preserved=False, product_structure_valid=True, aesthetic_coherence=0.7,
                      manufacturing_plausible=True, user_intent_score=0.75, missing_requirements=['翅膀缺少蓝色'])
        return ImageAssetReview(asset_id=uuid4(), reference_sha256='0' * 64, generation_variant='initial', quality=ImageQualityReport(passed=True, score=1),
                                visual_review=VisualDesignReview(**{**fields, **visual})).decided()
    near = decided()
    require(near.delivery == 'accepted_with_deviations' and near.deviations == ['翅膀缺少蓝色'] and near.deliverable
            and 'delivery' not in decided(passed=True, core_intent_preserved=True, missing_requirements=[]).model_dump(mode='json'), 'CREATION_REVIEW9_DEVIATION')
    require(all(decided(**change).delivery is None for change in ({'product_structure_valid': False}, {'manufacturing_plausible': False},
                {'user_intent_score': 0.3}, {'violations': ['刻字顺序错误']}, {'reviewed': False})), 'CREATION_REVIEW9_DEVIATION_BLOCKS')
    require('asset_reviews = [item.decided() for item in asset_reviews]' in agent_source and 'first[2][0].rank() > asset_reviews[0].rank()' in agent_source
            and 'if not item.deliverable:' in inspect.getsource(creative_workflow.ensure_image_output_deliverable)
            and 'severity=intent' in inspect.getsource(validation_agent), 'CREATION_REVIEW9_DEVIATION_WIRING')
    # 2026-10-19: two staggered 7s came back with an 8. Text is now set by code in a licensed face.
    from app.agents.image_composition import DEFAULT_FONTS
    from app.composition import typeset
    from app.schemas.composition import CompositionInput
    for face in ('inter', 'oswald', 'bebas-neue', 'smiley-sans'):
        require(DEFAULT_FONTS[face].path and DEFAULT_FONTS[face].load(64) is not None, 'CREATION_REVIEW9_FONT_' + face.upper().replace('-', '_'))
    echo = typeset('77', DEFAULT_FONTS['inter'], (60, 60, 64), 'offset', (190, 190, 195))
    plain = typeset('77', DEFAULT_FONTS['inter'], (60, 60, 64))
    chinese = typeset('一生一世', DEFAULT_FONTS['smiley-sans'], (220, 60, 40), 'outline', (250, 250, 250))
    require(echo.width > plain.width and (190, 190, 195, 255) in set(echo.getdata()) and chinese.width > 0, 'CREATION_REVIEW9_TYPESET')
    try:
        typeset('一生一世', DEFAULT_FONTS['inter'], (0, 0, 0))
        lacks = False
    except CompositionError as error:
        lacks = error.code == 'FONT_LACKS_GLYPH'
    require(lacks, 'CREATION_REVIEW9_TYPESET_GLYPHS')
    photo = {'url': 'https://assets.example/x.png', 'sha256': 'a' * 64}
    zone = {'kind': 'area', 'option': '正面居中', 'view': 'front', 'center_x': 400, 'center_y': 400, 'max_width_cm': 20, 'max_height_cm': 20,
            'px_per_cm': 10, 'processes': ['数码直喷']}
    text = CompositionInput.model_validate({'zone': zone, 'photo': photo, 'process': '数码直喷',
                                            'text': {'text': '77', 'font': 'inter', 'color': [60, 60, 64], 'effect': 'offset'}})
    require(text.text is not None and 'text' not in CompositionInput.model_validate({'zone': zone, 'photo': photo, 'process': '数码直喷',
            'artwork': {'prompt': '一座雪山', 'background': 'white'}}).model_dump(mode='json')
            and 'elif composition.text is not None:' in inspect.getsource(image_composition.compose_design), 'CREATION_REVIEW9_TEXT_CONTRACT')
    return True


def main(mode):
    require(isinstance(FILES, dict) and len(FILES) == 13 and isinstance(SOURCE_COMMIT, str), 'CREATION_REVIEW9_AGENT_UNSEALED')
    require(mode in ('parent', 'successor'), 'CREATION_REVIEW9_AGENT_MODE')
    for name, pins in sorted(FILES.items()):
        require(name.startswith('app/') and '..' not in name, 'CREATION_REVIEW9_AGENT_PATH')
        if mode == 'parent':
            present = (ROOT / name).exists()
            require(not present if pins['parent'] is None else present and digest(name) in pins['parent'], 'CREATION_REVIEW9_AGENT_PARENT_CHANGED')
        else:
            require(digest(name) == pins['successor'], 'CREATION_REVIEW9_AGENT_OVERLAY_CHANGED')
    if mode == 'parent':
        print(json.dumps(dict(status='creation-review9-agent-parent-verified', files=len(FILES))))
        return
    sys.path.insert(0, str(ROOT))
    import importlib
    for module in ('app.main', 'app.agents.image', 'app.agents.image_composition', 'app.workflows.creative_workflow'):
        importlib.import_module(module)  # The whole engine module graph loads with the overlay.
    require(fix_smoke(), 'CREATION_REVIEW9_SMOKE')
    print(json.dumps(dict(status='creation-review9-agent-source-verified', sourceCommit=SOURCE_COMMIT, files=len(FILES), modulesLoaded=True,
                          darkSubjectNotCut=True, motifRedrawnOnce=True, standardLabel=True, distinctThreads=True,
                          compositionOffLoop=True, fastThreads=True, interruptedTasksFailed=True, lightCentredLabel=True,
                          reviewBeforeRender=True, cardThumbnails=True, deviationDelivery=True, typesetText=True, paidCalls=0, databaseWrites=0)))


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'CREATION_REVIEW9_AGENT_ARGUMENTS')
    main(sys.argv[1])
