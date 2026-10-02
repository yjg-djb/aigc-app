import contextlib
import importlib.util
import io
from pathlib import Path
from unittest import mock

import pytest

PATH = Path(__file__).with_name("flow-records-readonly.py")
spec = importlib.util.spec_from_file_location("flow_readonly", PATH)
flow = importlib.util.module_from_spec(spec)
spec.loader.exec_module(flow)


@pytest.mark.parametrize("boundary", ["host", "identity", "runtime", "readonly", "ok"])
def test_only_reports_after_identity_readonly_and_runtime_recheck(boundary):
    before = {"app-db": {"id": "a" * 64}}
    data = {"checkedAt": "synthetic", "counts": {}, "taskStates": [], "recentSessions": [],
            "recentTasks": [{"synthetic": True}], "transactionReadOnly": "off" if boundary == "readonly" else "on"}
    identity = {} if boundary == "identity" else flow.EXPECTED_IDENTITY
    output = io.StringIO()
    with mock.patch.object(flow.os, "geteuid", create=True, return_value=0), \
            mock.patch.object(flow.socket, "gethostname", return_value="other" if boundary == "host" else "ido-staging-app-01"), \
            mock.patch.object(flow, "manifest"), \
            mock.patch.object(flow, "inspect", side_effect=[before, {} if boundary == "runtime" else before]), \
            mock.patch.object(flow, "query", side_effect=[identity, data, identity]) as query, \
            contextlib.redirect_stdout(output):
        result = flow.main()
    if boundary == "ok":
        assert result == 0
        assert "IDO_FLOW_READONLY_OK" in output.getvalue()
        assert "synthetic" in output.getvalue()
    else:
        assert result == 1
        assert "synthetic" not in output.getvalue()
        assert "IDO_FLOW_READONLY_FAILED" in output.getvalue()
    if boundary == "identity":
        assert query.call_count == 1


def test_actual_psql_transaction_is_readonly_bounded_and_rolled_back():
    with mock.patch.object(flow, "run", return_value="{}") as run:
        flow.query("a" * 64, "select 1;")
    args, transaction = run.call_args.args
    assert args[:4] == ["exec", "-i", "--user", "postgres"]
    assert "VERBOSITY=sqlstate" in args
    assert transaction.startswith("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;")
    assert "statement_timeout='8s'" in transaction
    assert transaction.endswith("ROLLBACK;\n")


def test_packaged_command_matches_reviewed_source_and_query():
    root = PATH.resolve().parents[2]
    command = (root / "docs/optimizations/2026-10-02/creation-display-flow-readonly-command.txt").read_text(encoding="utf-8")
    sql = PATH.with_name("flow-records.sql").read_text(encoding="utf-8")
    source = PATH.read_text(encoding="utf-8").replace('SQL = "__FLOW_SQL__"', 'SQL = r"""' + sql + '"""')
    assert command == "sudo -n python3 -I -B - <<'IDO_FLOW_READONLY'\n" + source + "IDO_FLOW_READONLY\n"
    compile(source, "<flow-command>", "exec")


def test_failure_output_does_not_expose_database_error_text():
    response = mock.Mock(returncode=1, stderr="ERROR:  42703\nSECRET sql text, password", stdout="")
    with mock.patch.object(flow.subprocess, "run", return_value=response), \
            pytest.raises(ValueError, match="^COMMAND_FAILED_SQLSTATE_42703$"):
        flow.run(["exec"])
