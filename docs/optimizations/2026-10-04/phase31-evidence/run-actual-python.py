"""Actual-source test runner with synthetic settings and no dotenv/provider/DB access."""

import faulthandler
import os
import sys
from pathlib import Path

os.environ.clear()
os.environ["SYSTEMROOT"] = r"C:\Windows"
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/ido-ai-engine/backend")
sys.path.insert(0, str(actual))
import app.config.settings as configuration

settings = configuration.Settings(
    _env_file=None, environment="test",
    task_service_token="synthetic-image-validation-token-0000000000000000",
)
configuration.get_settings = lambda: settings

import pytest

faulthandler.dump_traceback_later(20, repeat=True)
raise SystemExit(pytest.main([
    "-c", str(actual / "pyproject.toml"), "-p", "no:cacheprovider", "-v",
    str(actual / "tests/test_image_validation_api.py"),
    str(actual / "tests/test_image_validation.py"),
    *sys.argv[1:],
]))
