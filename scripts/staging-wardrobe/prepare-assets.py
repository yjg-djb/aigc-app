"""Copy the existing, reviewed apparel assets without changing their pixels."""
import hashlib
import json
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1] / "apps/mobile/assets"
NAMES = (
    "ski-lava-ridge.webp", "ski-polar-glacier.webp",
    "trousers-frost-grey.webp", "architectural-coat-ivory.webp",
    "crescent-bag-smoke.webp", "technical-shell-black.webp",
    "longsleeve-lilac.webp", "ski-campaign.webp", "creator-zdy-avatar.webp",
)
target = HERE / "assets"
target.mkdir(exist_ok=True)
entries = []
for name in NAMES:
    raw = (SOURCE / name).read_bytes()
    with Image.open(SOURCE / name) as picture:
        width, height = picture.size
        assert picture.format == "WEBP"
        picture.verify()
    (target / name).write_bytes(raw)
    entries.append({"name": name, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                    "contentType": "image/webp", "width": width, "height": height})
manifest = {"format": "ido-wardrobe-assets-v1", "executionId": "34bcd68236c945dcaa6c181b1d505867",
            "baseUrl": "https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/",
            "source": "apps/mobile/assets", "files": entries}
(HERE / "assets-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"assets": len(entries), "bytes": sum(item["bytes"] for item in entries), "pixelsChanged": False}))
