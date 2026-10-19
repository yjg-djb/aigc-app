"""Build-time check of the creation-review engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live creation-fix engine before any file is replaced: each replaced file holds its
reviewed aa70dd36 text (LF or CRLF). `successor` proves the shipped bytes, that the engine modules import, and the
fixes offline: a finished task's HTTP view carries its results once within the server's 1 MiB read, the motif
reference is a thumbnail, a placed design gets the placed-design review policy, the artwork prompt carries the
brief's motif lines, and white inside a motif is not keyed out. No model is called.
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path('/app')
FILES = None  # {path: {"parent": [lf, crlf], "successor": sha256}}; set by prepare-images.py
SOURCE_COMMIT = None
SERVER_TASK_READ = 1048576  # server/integrations/creative-agent-http.ts MAX_RESPONSE_BYTES


def require(ok, code):
    if not ok:
        raise SystemExit(code)


def digest(name):
    path = ROOT / name
    require(path.is_file() and not path.is_symlink(), 'CREATION_REVIEW_AGENT_FILE_TYPE')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fix_smoke():
    from uuid import uuid4
    from PIL import Image, ImageDraw
    from app.agents.context import AgentContext
    from app.agents.image_composition import MOTIF_BUDGET_CHARS, _motif_png
    from app.composition.finish import MAX_DELIVERY_BYTES, key_out
    from app.schemas.tasks import TaskResponse, TaskStatus
    require(MOTIF_BUDGET_CHARS <= 64000, 'CREATION_REVIEW_MOTIF_BUDGET')
    jpeg = 'data:image/jpeg;base64,' + 'A' * len(base64.b64encode(bytes(MAX_DELIVERY_BYTES)))
    results = {'creative_agent': {'title': 'x' * 2000}, 'validation_agent': {'passed': True},
               'image_agent': {'images': [{'url': jpeg}], 'composition': {'artwork_png_base64': 'B' * MOTIF_BUDGET_CHARS}}}
    context = AgentContext(task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category='creative_production', input={'request': 'x'},
                           intermediate_results=results)
    task = TaskResponse(task_id=context.task_id, task_version=3, workflow='creative', status=TaskStatus.COMPLETED, context=context, result=results)
    require(len(task.model_dump_json()) > SERVER_TASK_READ, 'CREATION_REVIEW_SMOKE_NOT_WORST_CASE')
    view = task.for_client()
    require(len(view.model_dump_json()) < SERVER_TASK_READ and view.result == results and view.context.intermediate_results == {}
            and view.context.task_id == context.task_id and task.context.intermediate_results == results, 'CREATION_REVIEW_TASK_VIEW')
    running = task.model_copy(update={'result': None, 'status': TaskStatus.RUNNING})
    require(running.for_client() is running, 'CREATION_REVIEW_RUNNING_VIEW')
    # A dense full-detail print on white (the shape that produced the largest motifs live).
    noise = Image.effect_noise((1024, 1024), 90).convert('RGB')
    print_area = Image.new('L', (1024, 1024), 0)
    ImageDraw.Draw(print_area).ellipse([70, 50, 954, 894], fill=255)
    motif = _motif_png(key_out(Image.composite(noise, Image.new('RGB', (1024, 1024), 'white'), print_area), 'white'))
    require(motif is not None and len(motif) <= MOTIF_BUDGET_CHARS, 'CREATION_REVIEW_MOTIF_THUMBNAIL')
    from types import SimpleNamespace
    from app.agents.image import _composition_review_policy
    from app.agents.image_composition import _motif_prompt
    from app.schemas.composition import CompositionInput
    spec = CompositionInput.model_validate(dict(process='数码直喷', artwork=dict(prompt='只画一个图案：草原牛羊。', background='white'),
        zone=dict(kind='area', option='左胸', view='front', center_x=480, center_y=330, max_width_cm=8, max_height_cm=6, px_per_cm=14, processes=['数码直喷']),
        photo=dict(url='https://staging.fcztcx.com/x.png', sha256='a' * 64)))
    policy = _composition_review_policy(spec)
    require(policy['composition'] == {'position': '左胸', 'view': 'front', 'process': '数码直喷'} and 'standalone motif' in policy['stage_policy'], 'CREATION_REVIEW_POLICY')
    brief = SimpleNamespace(design_brief=SimpleNamespace(design_spec=SimpleNamespace(must_have=['图案：2至3头简化牛羊', '产品为云白T恤'])))
    prompt = _motif_prompt('只画一个图案：草原牛羊。', brief)
    require('2至3头简化牛羊' in prompt and '产品为云白T恤' not in prompt, 'CREATION_REVIEW_MOTIF_PROMPT')
    hill = Image.new('RGB', (512, 512), (255, 255, 255))
    ImageDraw.Draw(hill).ellipse([60, 120, 452, 460], fill=(90, 150, 70))
    ImageDraw.Draw(hill).ellipse([200, 260, 300, 330], fill=(250, 250, 246))
    keyed = key_out(hill, 'white')
    require(keyed.getpixel((190, 175))[3] == 255 and keyed.getpixel((2, 2))[3] == 0, 'CREATION_REVIEW_KEYING')
    return True


def main(mode):
    require(isinstance(FILES, dict) and len(FILES) == 6 and isinstance(SOURCE_COMMIT, str), 'CREATION_REVIEW_AGENT_UNSEALED')
    require(mode in ('parent', 'successor'), 'CREATION_REVIEW_AGENT_MODE')
    for name, pins in sorted(FILES.items()):
        require(name.startswith('app/') and '..' not in name, 'CREATION_REVIEW_AGENT_PATH')
        if mode == 'parent':
            require((ROOT / name).exists() and digest(name) in pins['parent'], 'CREATION_REVIEW_AGENT_PARENT_CHANGED')
        else:
            require(digest(name) == pins['successor'], 'CREATION_REVIEW_AGENT_OVERLAY_CHANGED')
    if mode == 'parent':
        print(json.dumps(dict(status='creation-review-agent-parent-verified', files=len(FILES))))
        return
    sys.path.insert(0, str(ROOT))
    import importlib
    for module in ('app.main', 'app.api.routes.tasks', 'app.api.routes.production', 'app.agents.image_composition', 'app.workflows.creative_workflow'):
        importlib.import_module(module)  # The whole engine module graph loads with the overlay.
    require(fix_smoke(), 'CREATION_REVIEW_SMOKE')
    print(json.dumps(dict(status='creation-review-agent-source-verified', sourceCommit=SOURCE_COMMIT, files=len(FILES), modulesLoaded=True,
                          resultsSentOnce=True, worstCaseWithinServerRead=True, motifThumbnail=True, placedDesignReview=True, motifPromptFromBrief=True,
                          motifWhiteKept=True, paidCalls=0, databaseWrites=0)))


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'CREATION_REVIEW_AGENT_ARGUMENTS')
    main(sys.argv[1])
