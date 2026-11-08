"""Local only: run the reviewed standalone PostgreSQL suites (POSTGRES_VERIFICATION_POLICY.standaloneSuites) one by one.

The official runner (pnpm verify:postgres) covers the 22 runner suites with a disposable container. The other suites pin
their own local databases (agent_app 56437/25437, experience 56448, c_storage 56432/56433, display 56435/56436, ...).
This harness points them all at ONE local test container that you own:

  python scripts/local/run-standalone-pg-lanes.py <results.json> [tests/integration/<suite>.test.ts ...]

Environment: LANE_CONTAINER (default ido-deletion-pg), LANE_PORT (its host port, default 56438), LANE_REPO (checkout to
test, default this one), LANE_NODE / LANE_PYTHON (interpreters). Its superuser must be agent_app_test / synthetic_only.

Per suite: recreate every pinned database (and role) fresh, point every *_TEST_DATABASE_URL the suite reads at either
its pinned URL (port swapped) or a new empty database, temporarily swap pinned ports (plain and regex-literal forms) in
the suite and in tests/fixtures (byte-exact restore afterwards, also on failure), run vitest on that file alone, record
the outcome; full logs go to <results dir>/logs/. Suites needing a named container, a database-name variable, a 64-hex
runner password or Python packages need their exact setup instead (docs/handoff/经验教训与规则.md). Never point this
at someone else's container; it drops and recreates the pinned databases.
"""
import json, os, re, shutil, subprocess, sys, time
from pathlib import Path

REPO = Path(os.environ.get("LANE_REPO", Path(__file__).resolve().parents[2]))
OUT = Path(sys.argv[1])
ONLY = set(sys.argv[2:])
NODE = os.environ.get("LANE_NODE", "node")
PY = os.environ.get("LANE_PYTHON", sys.executable)
PORT = os.environ.get("LANE_PORT", "56438")
CONTAINER = os.environ.get("LANE_CONTAINER", "ido-deletion-pg")
PINNED = re.compile(rb"postgresql(?:\+asyncpg)?://([a-z0-9_]+):([a-z0-9_]+)@127\.0\.0\.1:(\d+)(/[a-z0-9_]*)?")
ENVVAR = re.compile(r"process\.env\.([A-Z0-9_]+)")
SKIP_ENV = {"DOCKER_HOST", "DOCKER_CONTEXT", "SAVED_WORK_REHEARSAL_CONTAINER", "NODE_ENV"}

def psql(sql, db="postgres"):
    env = dict(os.environ, MSYS_NO_PATHCONV="1")
    r = subprocess.run(["docker", "exec", CONTAINER, "psql", "-v", "ON_ERROR_STOP=1", "-U", "agent_app_test", "-d", db, "-qtAc", sql],
                       capture_output=True, text=True, env=env, timeout=120)
    if r.returncode: raise RuntimeError(f"psql failed: {sql[:80]}: {r.stderr.strip()[:200]}")
    return r.stdout.strip()

def standalone():
    text = (REPO / "scripts/postgres-verification-policy.ts").read_text(encoding="utf-8")
    block = text[text.index("standaloneSuites: ["):]
    return re.findall(r'"(tests/integration/[^"]+)"', block[: block.index("]")])

def fresh(role, password, db):
    if psql(f"select count(*) from pg_roles where rolname='{role}'") == "0":
        psql(f"create role {role} superuser login password '{password}'")
    if db:
        psql(f"drop database if exists {db} with (force)")
        psql(f"create database {db} owner {role}")

def main():
    fixtures = sorted([*(REPO / "tests/fixtures").glob("*.ts"), *(REPO / "tests/fixtures").glob("*.py")])
    results = json.loads(OUT.read_text()) if OUT.exists() else {}
    for suite in (sorted(ONLY) if ONLY else standalone()):
        if suite in results and not ONLY: continue
        path = REPO / suite
        raw = path.read_bytes()
        names = sorted(set(ENVVAR.findall(raw.decode("utf-8", "replace"))))
        backups = {p: p.read_bytes() for p in [path, *fixtures]}
        pins = set(PINNED.findall(raw))
        for p in fixtures: pins |= set(PINNED.findall(backups[p]))
        started = time.time(); record = {"env": names}
        try:
            env = {k: v for k, v in os.environ.items()}
            env.update(NODE_ENV="test", SKIP_LOCAL_ENV_FILE="true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED="false")
            own = [m for m in PINNED.findall(raw)]
            if not own:  # pinned in an imported fixture instead of the suite itself
                for name in re.findall(rb'from "\.\./fixtures/([A-Za-z0-9_.-]+?)(?:\.ts)?"', raw):
                    fixture = REPO / "tests/fixtures" / (name.decode() + ".ts")
                    if fixture in backups: own += PINNED.findall(backups[fixture])
            for role, password, port, db in pins:
                fresh(role.decode(), password.decode(), (db.decode().lstrip("/") or None) if db.decode() not in ("/postgres",) else None)
            for p, data in backups.items():
                swapped = PINNED.sub(lambda m: m.group(0).replace(b":" + m.group(3) + (m.group(4) or b""), b":" + PORT.encode() + (m.group(4) or b"")), data)
                # Regex-literal pins in fixtures (127\.0\.0\.1:56437) for the same pinned ports.
                swapped = re.sub(rb"127\\\.0\\\.0\\\.1:(5643[0-9]|5644[0-9]|25437)", b"127\\\\.0\\\\.0\\\\.1:" + PORT.encode(), swapped)
                if swapped != data: p.write_bytes(swapped)
            default_pin = own[0] if own else None
            for i, name in enumerate(n for n in names if n.endswith("_DATABASE_URL")):
                if default_pin:
                    role, password, _, db = (x.decode() for x in default_pin)
                    env[name] = f"postgresql://{role}:{password}@127.0.0.1:{PORT}{db or '/postgres'}"
                else:
                    db = f"lane_{abs(hash(suite)) % 10**8}_{i}"
                    fresh("agent_app_test", "synthetic_only", db)
                    env[name] = f"postgresql://agent_app_test:synthetic_only@127.0.0.1:{PORT}/{db}"
            for name in names:
                if name.endswith("_PYTHON"): env[name] = PY
                if name == "UNIFIED_RELEASE_INSTALL_SQL": env[name] = str(REPO / "ops/unified-release-20261107/install.sql")
            record["skippedEnv"] = [n for n in names if n in SKIP_ENV]
            logs = OUT.parent / "logs"; logs.mkdir(exist_ok=True)
            report = logs / (Path(suite).name + ".json")
            r = subprocess.run([NODE, "node_modules/vitest/vitest.mjs", "run", suite, "--no-file-parallelism", "--reporter=json", "--reporter=default",
                                "--outputFile.json=" + str(report)],
                               cwd=REPO, env=env, capture_output=True, text=True, timeout=900, encoding="utf-8", errors="replace")
            (logs / (Path(suite).name + ".log")).write_text(r.stdout + "\n" + r.stderr, encoding="utf-8")
            r = subprocess.CompletedProcess(r.args, r.returncode, report.read_text(encoding="utf-8") if report.exists() else r.stdout, r.stderr)
            try:
                rep = json.loads(r.stdout[r.stdout.index("{"):])
                tests = [t for f in rep.get("testResults", []) for t in f.get("assertionResults", [])]
                record.update(status="passed" if r.returncode == 0 else "failed",
                              passed=sum(t["status"] == "passed" for t in tests), failed=sum(t["status"] == "failed" for t in tests),
                              skipped=sum(t["status"] in ("skipped", "pending", "todo") for t in tests),
                              failures=[{"name": t["fullName"][:160], "message": (t.get("failureMessages") or [""])[0][:400]} for t in tests if t["status"] == "failed"][:5],
                              fileError=[(f.get("message") or "")[:400] for f in rep.get("testResults", []) if f.get("status") == "failed" and not f.get("assertionResults")][:2])
            except ValueError:
                record.update(status="no-report", tail=(r.stdout + r.stderr)[-600:])
        except Exception as error:  # noqa: BLE001 - recorded, never hidden
            record.update(status="harness-error", error=str(error)[:400])
        finally:
            for p, data in backups.items():
                if p.read_bytes() != data: p.write_bytes(data)
        record["seconds"] = round(time.time() - started, 1)
        results[suite] = record
        OUT.write_text(json.dumps(results, ensure_ascii=False, indent=1))
        print(f"{record['status']:>13} {record.get('passed', '-')}/{record.get('failed', '-')}/{record.get('skipped', '-')} {suite}", flush=True)
    dirty = subprocess.run(["git", "status", "--short", "--", "tests"], cwd=REPO, capture_output=True, text=True).stdout.strip()
    print("tests tree after restore:", dirty or "clean")

if __name__ == "__main__":
    main()
