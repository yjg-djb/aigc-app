"""Read-only: replay the last failed composition step by step with the live engine's own code, offline.

Fetches that task's two stored model outputs (artwork, realism render) and its store photo, then runs key_out,
compose_artwork and merge_render in a throwaway container of the live engine image with no network, and saves each
stage as an image under /home/ecs-user/creation-debug-<task>/ for inspection. No database write, no model call, no
service change. Prints only sizes, coverage and merge metrics (no URL, token or key).
"""
import json, os, pwd, shutil, socket, subprocess, urllib.request
from pathlib import Path

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def sql(statement):
    r = subprocess.run(["/usr/bin/docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): raise SystemExit("STOP: query failed " + r.stderr.decode("utf-8", "replace").strip()[-200:])


def fetch(url, limit=25 * 1024 * 1024):
    if not url.startswith("https://"): raise SystemExit("STOP: unexpected image source")
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "ido-diagnostic"}), timeout=40) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit: raise SystemExit("STOP: image too large")
    return raw


schema = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")[0]
task = sql(f"""SELECT row_to_json(t) FROM (SELECT id::text id, jsonb_path_query_first(snapshot->'context'->'input', '$.**.composition') composition
  FROM {schema}.agent_runtime_tasks WHERE status='failed' AND snapshot->>'error'='ProductionWorkflowError'
  ORDER BY (snapshot->>'updated_at') DESC LIMIT 1) t""")
if not task or not task.get("composition"): raise SystemExit("STOP: no failed composition task found")
urls = sql(f"""SELECT coalesce(json_agg(receipt #>> '{{output,images,0,url}}' ORDER BY started_at),'[]'::json) FROM {schema}.agent_model_invocations
  WHERE task_id='{task['id']}'::uuid AND capability='image' AND receipt IS NOT NULL""")
if len(urls) != 2 or not all(urls): raise SystemExit(f"STOP: expected artwork and render outputs, found {len(urls)}")
work = Path("/var/tmp/creation-debug-" + task["id"][:8]); shutil.rmtree(work, ignore_errors=True)
(work / "out").mkdir(parents=True, mode=0o700)
try:
    for name, url in (("artwork.png", urls[0]), ("render.png", urls[1]), ("photo.png", task["composition"]["photo"]["url"])):
        (work / name).write_bytes(fetch(url))
except Exception as error:  # Expired provider links or a moved photo; print the kind, never the URL.
    raise SystemExit("STOP: download failed: " + type(error).__name__ + " " + str(getattr(error, "code", ""))[:20])
(work / "composition.json").write_text(json.dumps(task["composition"], ensure_ascii=False), encoding="utf-8")
(work / "stage.py").write_text(r'''
import json, sys
from io import BytesIO
from pathlib import Path
sys.path.insert(0, "/app")
from PIL import Image
from app.composition import compose_artwork
from app.composition.finish import as_panel, encode_within, key_out, merge_render, recolor, square_crop
from app.schemas.composition import CompositionInput
W = Path("/work"); O = W / "out"
spec = CompositionInput.model_validate(json.loads((W / "composition.json").read_text(encoding="utf-8")))
photo = Image.open(W / "photo.png").convert("RGB")
raw = Image.open(W / "artwork.png").convert("RGB"); raw.save(O / "1-artwork-from-model.png")
report = {"photo": photo.size, "artwork": raw.size, "process": spec.process, "zone": spec.zone.option}
try:
    art = key_out(raw, spec.artwork.background); report["keyed"] = "background removed"
except Exception as error:
    art = as_panel(raw); report["keyed"] = "used whole as panel (" + getattr(error, "code", type(error).__name__) + ")"
if spec.artwork.ink is not None: art = recolor(art, spec.artwork.ink)
alpha = art.getchannel("A"); opaque = sum(1 for v in alpha.getdata() if v > 64)
report["motif"] = {"size": art.size, "opaqueShare": round(opaque / (art.width * art.height), 3)}
checker = Image.new("RGB", art.size, (255, 0, 255)); checker.paste(art, (0, 0), art); checker.save(O / "2-motif-after-keying-on-magenta.png")
result = compose_artwork(photo, art, spec.zone, spec.process, width_cm=spec.artwork.width_cm)
report["placed"] = {"changedBox": result.changed_box, "widthCm": round(result.width_cm, 1), "heightCm": round(result.height_cm, 1)}
crop = square_crop(photo.size, result.changed_box)
result.image.crop(crop).save(O / "3-placed-before-render.png")
rendered = Image.open(W / "render.png").convert("RGB"); size = (crop[2] - crop[0], crop[3] - crop[1])
rendered.resize(size, Image.Resampling.LANCZOS).save(O / "4-render-from-model.png")
merged, metrics = merge_render(photo.crop(crop), result.image.crop(crop), rendered.resize(size, Image.Resampling.LANCZOS))
final = result.image.copy()
if metrics["accepted"]: final.paste(merged, crop[:2])
final.crop(crop).save(O / "5-final-zone.png")
Image.open(BytesIO(encode_within(final))).save(O / "6-final-delivered.jpg")
report["render"] = {k: (round(v, 3) if isinstance(v, float) else v) for k, v in metrics.items()}
print(json.dumps(report, ensure_ascii=False))
''', encoding="utf-8")
for path in [work, *work.rglob("*")]: os.chown(path, 1000, 1000)
image = subprocess.run(["/usr/bin/docker", "inspect", "--type", "container", "--format", "{{.Image}}", PREFIX + "agent"], capture_output=True, timeout=30, env=ENV).stdout.decode().strip()
r = subprocess.run(["/usr/bin/docker", "run", "--rm", "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=1000:1000",
                    "--memory=1g", "--pids-limit=128", "--tmpfs", "/tmp", "-v", f"{work}:/work", "--entrypoint=python", image, "-I", "-B", "/work/stage.py"],
                   capture_output=True, timeout=300, env=ENV)
print(r.stdout.decode("utf-8", "replace").strip()[-1500:] or r.stderr.decode("utf-8", "replace").strip()[-800:])
owner = pwd.getpwnam("ecs-user"); target = Path(owner.pw_dir) / ("creation-debug-" + task["id"][:8])
shutil.rmtree(target, ignore_errors=True); shutil.copytree(work / "out", target)
for path in [target, *target.rglob("*")]: os.chown(path, owner.pw_uid, owner.pw_gid)
shutil.rmtree(work, ignore_errors=True)
print("images saved:", str(target), sorted(p.name for p in target.iterdir()))
