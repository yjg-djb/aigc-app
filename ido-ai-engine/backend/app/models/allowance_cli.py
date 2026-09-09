"""python -m app.models.allowance_cli; explicit operator actions, never a model POST."""

import argparse
import asyncio
import os
import stat
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Never

from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.models.allowance_operations import ModelAllowanceOperations
from app.models.allowance_plan import AllowanceOperationError, parse_manifest, prepare_allowance
from app.models.invocations import canonical

DATABASE_ENVIRONMENT_KEY = "AGENT_MODEL_OPERATIONS_DATABASE_URL"


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> Never:
        raise AllowanceOperationError("MODEL_ALLOWANCE_ARGUMENTS_INVALID")


def read_manifest_file(path: Path) -> bytes:
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > 65536:
        raise AllowanceOperationError("MODEL_ALLOWANCE_FILE_INVALID")
    with path.open("rb") as handle:
        opened = os.fstat(handle.fileno())
        if (before.st_dev, before.st_ino) != (opened.st_dev, opened.st_ino):
            raise AllowanceOperationError("MODEL_ALLOWANCE_FILE_CHANGED")
        raw = handle.read(65537)
        after = os.fstat(handle.fileno())
    current = path.lstat()
    if (
        len(raw) > 65536
        or before.st_size != len(raw)
        or (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns)
        or (before.st_dev, before.st_ino, before.st_mtime_ns)
        != (current.st_dev, current.st_ino, current.st_mtime_ns)
    ):
        raise AllowanceOperationError("MODEL_ALLOWANCE_FILE_CHANGED")
    return raw


async def run(arguments: argparse.Namespace) -> dict[str, object]:
    manifest = parse_manifest(read_manifest_file(Path(arguments.manifest)))
    if arguments.action == "prepare":
        if arguments.expected_plan_sha256 or arguments.revocation_ref:
            raise AllowanceOperationError("MODEL_ALLOWANCE_ARGUMENTS_INVALID")
        return prepare_allowance(manifest)
    if (
        arguments.action in {"apply", "revoke"}
        and not arguments.expected_plan_sha256
        or arguments.action == "inspect"
        and arguments.expected_plan_sha256
        or (arguments.action == "revoke") != bool(arguments.revocation_ref)
    ):
        raise AllowanceOperationError("MODEL_ALLOWANCE_ARGUMENTS_INVALID")
    # Only database operations read this single explicit secret; no Settings() or .env loading.
    database_url = os.environ.get(DATABASE_ENVIRONMENT_KEY)
    if not database_url:
        raise AllowanceOperationError("MODEL_ALLOWANCE_DATABASE_NOT_CONFIGURED")
    parsed = make_url(database_url)
    if parsed.drivername != "postgresql+asyncpg":
        raise AllowanceOperationError("MODEL_ALLOWANCE_TARGET_MISMATCH")
    engine = create_async_engine(parsed, poolclass=NullPool, connect_args={"timeout": 5})
    try:
        operations = ModelAllowanceOperations(engine, manifest)
        async with asyncio.timeout(30):
            if arguments.action == "inspect":
                return {"operation": "inspect", "snapshot": await operations.inspect()}
            if arguments.action == "apply":
                return await operations.apply(arguments.expected_plan_sha256)
            return await operations.revoke(arguments.expected_plan_sha256, arguments.revocation_ref)
    finally:
        await engine.dispose()


def main(argv: Sequence[str] | None = None) -> int:
    try:
        parser = Parser(
            description="Prepare, inspect, provision or revoke one explicit model allowance."
        )
        parser.add_argument("action", choices=("prepare", "inspect", "apply", "revoke"))
        parser.add_argument("--manifest", required=True)
        parser.add_argument("--expected-plan-sha256")
        parser.add_argument("--revocation-ref")
        result = asyncio.run(run(parser.parse_args(argv)))
        print(canonical({"ok": True, "vendor_contacted": False, **result}))
        return 0
    except Exception as error:
        code = (
            error.code
            if isinstance(error, AllowanceOperationError)
            else "MODEL_ALLOWANCE_OPERATION_FAILED"
        )
        # No exception text, argv, SQL parameters, file content, credential or vendor URL output.
        print(canonical({"ok": False, "code": code}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
