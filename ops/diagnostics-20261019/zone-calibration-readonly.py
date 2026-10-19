"""Read-only: are the store's print zones calibrated? For each measured zone: its limits and px/cm, and the garment's
width in its own photo at the zone's height, converted with that px/cm (a flat tee is about 50-56 cm wide).

Reads product templates and fetches each zone photo from this host's public URL; the pixel measurement runs in the
engine container (Pillow) on bytes passed through stdin. Prints product titles, zone names and numbers only.
No write, restart or paid call.
"""
import json, os, socket, subprocess, urllib.parse, urllib.request

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
ALLOWED = "staging.fcztcx.com"
MEASURE = r"""
import io, json, sys
from PIL import Image
args = json.loads(sys.argv[1])
image = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")
w, h = image.size
corner = [image.getpixel(p) for p in ((3, 3), (w - 4, 3), (3, h - 4), (w - 4, h - 4))]
base = tuple(sorted(c[i] for c in corner)[1] for i in range(3))
def garment(x, y): return sum(abs(a - b) for a, b in zip(image.getpixel((x, y)), base)) > 36
y = min(h - 1, max(0, int(args["y"])))
row = [x for x in range(w) if garment(x, y)]
print(json.dumps({"photo": [w, h], "garmentPx": (row[-1] - row[0] + 1) if row else 0}))
"""
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def sql(statement):
    r = subprocess.run(["docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return {"sqlError": r.stderr.decode("utf-8", "replace").strip()[-160:]}


rows = sql("""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT left(coalesce(p.name,''),24) title, z AS zone
  FROM product_templates t JOIN products p ON p.id=t.product_id AND p.store_id=t.store_id, jsonb_array_elements(t.manufacturing_rules->'design_zones') z
  WHERE t.status='active' AND jsonb_typeof(t.manufacturing_rules->'design_zones')='array' ORDER BY p.name LIMIT 12) t""")
if not isinstance(rows, list): raise SystemExit(f"STOP: {rows}")
print("商品 | 位置 | 上限(宽x高cm) | 每厘米像素 | 照片(宽x高) | 该高度衣服宽(px) | 换算衣服宽(cm)")
cache = {}
for row in rows:
    zone = row.get("zone") or {}
    ppcm = zone.get("px_per_cm")
    url = str((zone.get("photo") or {}).get("url") or "")
    measured = {}
    if urllib.parse.urlsplit(url).hostname == ALLOWED and isinstance(ppcm, (int, float)) and ppcm > 0:
        try:
            if url not in cache:
                with urllib.request.urlopen(url, timeout=20) as response: cache[url] = response.read(16 * 1024 * 1024)
            r = subprocess.run(["docker", "exec", "-i", PREFIX + "agent", "python", "-I", "-c", MEASURE, json.dumps({"y": zone.get("center_y", 0)})],
                               input=cache[url], capture_output=True, timeout=60, env=ENV)
            measured = json.loads(r.stdout.decode().strip().splitlines()[-1])
        except Exception as error:
            measured = {"error": type(error).__name__}
    garment = measured.get("garmentPx")
    print(" | ".join(str(v) for v in (row.get("title"), zone.get("option"), f"{zone.get('max_width_cm')}x{zone.get('max_height_cm')}", ppcm,
          "x".join(map(str, measured.get("photo", []))) or measured.get("error", "-"), garment,
          round(garment / ppcm, 1) if garment and ppcm else "-")))
