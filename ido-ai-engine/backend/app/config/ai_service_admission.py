"""Explicit managed public AI release admission. This validates operator-reviewed artifacts,
not the authenticity or legal sufficiency of registration evidence. Internal testing is unchanged.
"""

import hashlib
import json
import os
import re
import stat
from collections.abc import Callable
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, NoReturn

from app.config.settings import get_settings

REQUIREMENTS = (
    "serviceRegistration",
    "modelAuthorization",
    "contentSafety",
    "generatedContentLabels",
    "complaints",
    "privacy",
    "releaseApproval",
)


class PublicAiAdmissionError(RuntimeError):
    pass


def _fail(code: str) -> NoReturn:
    raise PublicAiAdmissionError(code)


def _record(value: object, keys: tuple[str, ...]) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != set(keys):
        _fail("AI_PUBLIC_READINESS_INVALID")
    return value


def _text(value: object) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 200
        and value == value.strip()
        and not re.search(r"[\x00-\x1f\x7f]", value)
    )


def _timestamp(value: object) -> float:
    if not isinstance(value, str) or not re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z", value
    ):
        _fail("AI_PUBLIC_READINESS_INVALID")
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        _fail("AI_PUBLIC_READINESS_INVALID")
    raise AssertionError()


def _read(path: Path, maximum: int) -> bytes:
    if not path.is_absolute():
        _fail("AI_PUBLIC_READINESS_FILE_INVALID")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    try:
        info = os.fstat(fd)
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid != 0
            or info.st_nlink != 1
            or stat.S_IMODE(info.st_mode) not in (0o400, 0o444)
            or not 0 < info.st_size <= maximum
        ):
            _fail("AI_PUBLIC_READINESS_FILE_INVALID")
        with os.fdopen(os.dup(fd), "rb") as stream:
            data = stream.read(maximum + 1)
        if len(data) != info.st_size:
            _fail("AI_PUBLIC_READINESS_FILE_INVALID")
        return data
    finally:
        os.close(fd)


def verify_public_readiness(
    data: bytes,
    expected_sha: str,
    bindings: dict[str, str],
    read_evidence: Callable[[str], bytes],
    now: float,
    require_current: bool = True,
) -> dict[str, object]:
    if (
        not re.fullmatch(r"[a-f0-9]{64}", expected_sha)
        or len(data) > 65536
        or hashlib.sha256(data).hexdigest() != expected_sha
    ):
        _fail("AI_PUBLIC_READINESS_DIGEST_MISMATCH")
    try:
        raw = json.loads(data)
    except (ValueError, UnicodeError):
        _fail("AI_PUBLIC_READINESS_INVALID")
    value = _record(
        raw,
        (
            "format",
            "releaseSha",
            "schemaVersion",
            "appOrigin",
            "approvedAt",
            "expiresAt",
            "models",
            "requirements",
        ),
    )
    if (
        value["format"] != "ido-public-ai-readiness-v1"
        or not re.fullmatch(r"[a-f0-9]{40}", str(value["releaseSha"]))
        or any(value[key] != bindings[key] for key in ("releaseSha", "schemaVersion", "appOrigin"))
    ):
        _fail("AI_PUBLIC_READINESS_BINDING_MISMATCH")
    from urllib.parse import urlsplit

    origin = urlsplit(str(value["appOrigin"]))
    if (
        origin.scheme != "https"
        or not origin.hostname
        or origin.username
        or origin.password
        or origin.path
        or origin.query
        or origin.fragment
    ):
        _fail("AI_PUBLIC_READINESS_BINDING_MISMATCH")
    approved, expires = _timestamp(value["approvedAt"]), _timestamp(value["expiresAt"])
    if approved > now or expires <= approved or expires - approved > 366 * 86400:
        _fail("AI_PUBLIC_READINESS_INVALID")
    if require_current and expires <= now:
        _fail("AI_PUBLIC_READINESS_EXPIRED")
    models = _record(value["models"], ("provider", "image", "vision", "text"))
    if (
        models["provider"] != "direct-ark"
        or not all(_text(models[key]) for key in ("image", "vision", "text"))
        or any(models[key] != bindings[key] for key in ("image", "vision", "text"))
    ):
        _fail("AI_PUBLIC_MODELS_MISMATCH")
    requirements = _record(value["requirements"], REQUIREMENTS)
    for name in REQUIREMENTS:
        evidence = _record(requirements[name], ("status", "reference", "file", "sha256"))
        if (
            evidence["status"] != "verified"
            or not _text(evidence["reference"])
            or not isinstance(evidence["file"], str)
            or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,119}", evidence["file"])
            or not isinstance(evidence["sha256"], str)
            or not re.fullmatch(r"[a-f0-9]{64}", evidence["sha256"])
        ):
            _fail("AI_PUBLIC_EVIDENCE_REQUIRED")
        try:
            artifact = read_evidence(evidence["file"])
        except (OSError, PublicAiAdmissionError):
            _fail("AI_PUBLIC_EVIDENCE_REQUIRED")
        if (
            not 0 < len(artifact) <= 10485760
            or hashlib.sha256(artifact).hexdigest() != evidence["sha256"]
        ):
            _fail("AI_PUBLIC_EVIDENCE_DIGEST_MISMATCH")
    return {
        "mode": "public",
        "readiness_sha256": expected_sha,
        "release_sha": value["releaseSha"],
        "expires_at": value["expiresAt"],
        "models": models,
    }


@lru_cache(maxsize=4)
def _load(
    path: str,
    digest: str,
    release: str,
    schema: str,
    origin: str,
    image: str,
    vision: str,
    text: str,
) -> dict[str, object]:
    source = Path(path)
    try:
        return verify_public_readiness(
            _read(source, 65536),
            digest,
            {
                "releaseSha": release,
                "schemaVersion": schema,
                "appOrigin": origin,
                "image": image,
                "vision": vision,
                "text": text,
            },
            lambda name: _read(source.parent / "evidence" / name, 10485760),
            datetime.now(UTC).timestamp(),
            require_current=False,
        )
    except OSError:
        _fail("AI_PUBLIC_READINESS_FILE_INVALID")
    raise AssertionError()


def current_ai_service_admission(require_current: bool = True) -> dict[str, object]:
    settings = get_settings()
    if settings.ai_service_mode == "internal-test":
        if any(
            (
                settings.ai_service_readiness_path,
                settings.ai_service_readiness_sha256,
                settings.ai_service_release_sha,
                settings.ai_service_schema_version,
                settings.ai_service_app_origin,
                settings.ai_service_text_model,
            )
        ):
            _fail("AI_PUBLIC_MODE_CONFIGURATION_INVALID")
        return {"mode": "internal-test"}
    if not all(
        (
            settings.task_store_backend == "postgres",
            settings.task_service_token
            and len(settings.task_service_token.get_secret_value()) >= 32,
            settings.task_queue_enabled,
            settings.direct_ark_enabled,
            settings.ai_operations_enabled,
            settings.visual_review_required,
            settings.presentation_review_required,
        )
    ):
        _fail("AI_PUBLIC_MANAGED_CONFIGURATION_REQUIRED")
    values = (
        settings.ai_service_readiness_path,
        settings.ai_service_readiness_sha256,
        settings.ai_service_release_sha,
        settings.ai_service_schema_version,
        settings.ai_service_app_origin,
        settings.direct_ark_image_model,
        settings.direct_ark_vision_model,
        settings.ai_service_text_model,
    )
    if not all(values):
        _fail("AI_PUBLIC_READINESS_REQUIRED")
    result = _load(*(str(value) for value in values))
    if (
        require_current
        and _timestamp(result["expires_at"]) <= datetime.now(UTC).timestamp()
    ):
        _fail("AI_PUBLIC_READINESS_EXPIRED")
    return result.copy()
