"""Stage-only import overlay; no actual source or installed dependency is changed."""

import importlib
import faulthandler
import sys
from pathlib import Path

actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/ido-ai-engine/backend")
stage = Path(__file__).resolve().parent / "ido-ai-engine/backend"
sys.path.insert(0, str(actual))
for name in ("app", "app.api", "app.api.routes", "app.image_generation"):
    module = importlib.import_module(name)
    module.__path__.insert(0, str(stage / name.replace(".", "/")))

import app.config.settings as configuration

settings = configuration.Settings(_env_file=None, environment="test", task_service_token="synthetic-image-validation-token-0000000000000000")
configuration.get_settings = lambda: settings

import pytest

faulthandler.dump_traceback_later(20, repeat=True)
raise SystemExit(pytest.main([
    "-c", str(actual / "pyproject.toml"), "-p", "no:cacheprovider", "-v",
    str(stage / "tests/test_image_validation_api.py"),
    *sys.argv[1:],
]))
