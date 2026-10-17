"""Build-time check of the mainline-ai engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live engine source before any file is replaced: the three
replaced files are byte-identical to their reviewed pre-change versions. `successor` proves the
replaced bytes, that the engine modules import, and the shipped repair behaviour.
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path('/app')
FILES = None  # {path: {"parent": sha256, "successor": sha256}}; set by prepare-images.py
SOURCE_COMMIT = None


def require(ok, code):
    if not ok:
        raise SystemExit(code)


def digest(name):
    path = ROOT / name
    require(path.is_file() and not path.is_symlink(), 'MAINLINE_AI_AGENT_FILE_TYPE')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main(mode):
    require(isinstance(FILES, dict) and len(FILES) == 3 and isinstance(SOURCE_COMMIT, str), 'MAINLINE_AI_AGENT_UNSEALED')
    require(mode in ('parent', 'successor'), 'MAINLINE_AI_AGENT_MODE')
    for name, pins in sorted(FILES.items()):
        require(name.startswith('app/') and '..' not in name, 'MAINLINE_AI_AGENT_PATH')
        require(digest(name) == pins[mode], 'MAINLINE_AI_AGENT_PARENT_CHANGED' if mode == 'parent' else 'MAINLINE_AI_AGENT_OVERLAY_CHANGED')
    if mode == 'parent':
        print(json.dumps(dict(status='mainline-ai-agent-parent-verified', files=len(FILES))))
        return
    sys.path.insert(0, str(ROOT))
    from app.agents.presentation import PresentationAgent  # noqa: F401 - the whole agent module graph loads
    from app.presentation.diagnostics import ReviewDiagnostic
    from app.schemas.presentation import UNREPAIRABLE_PRESENTATION_CHECKS, PresentationAssetReview
    require('failed_checks' in PresentationAssetReview.model_fields and 'failed_checks' in ReviewDiagnostic.model_fields, 'MAINLINE_AI_AGENT_FAILED_CHECKS')
    require(set(UNREPAIRABLE_PRESENTATION_CHECKS) == {'person_reference_insufficient'}, 'MAINLINE_AI_AGENT_REPAIR_POLICY')
    source = (ROOT / 'app/agents/presentation.py').read_text(encoding='utf-8')
    require('preserve their face, hair and proportions' in source and 'UNREPAIRABLE_PRESENTATION_CHECKS.intersection(review.failed_checks)' in source, 'MAINLINE_AI_AGENT_REPAIR_WIRING')
    print(json.dumps(dict(status='mainline-ai-agent-source-verified', sourceCommit=SOURCE_COMMIT, files=len(FILES), modulesLoaded=True,
                          failedChecksRecorded=True, insufficientPhotoStopsRepair=True, paidCalls=0, databaseWrites=0)))


if __name__ == '__main__':
    require(len(sys.argv) == 2, 'MAINLINE_AI_AGENT_ARGUMENTS')
    main(sys.argv[1])
