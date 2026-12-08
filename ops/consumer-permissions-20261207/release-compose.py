"""Render the ordinary Compose override for this release, retaining existing service definitions."""
import json
import sys
from pathlib import Path

from public_photo_base import management_photo_base

NODE = ("api","management-book","agent-scheduler","accounting","native-auth","commerce-maintenance","crowdfunding-settler","deletion-worker")


def bind(source, target):
    return {"type":"bind","source":str(source),"target":target,"read_only":True,"bind":{"create_host_path":False}}


def render(compose, directory):
    manifest=json.loads((directory/"manifest.json").read_bytes())
    overlay=json.loads((directory/"compose.permissions.json").read_bytes())["services"]
    manager=overlay["management-book"]
    manager["environment"].update(MANAGEMENT_PRODUCT_PHOTO_BASE=management_photo_base(compose),
        AI_OPERATIONS_ENABLED=compose["services"]["api"]["environment"].get("AI_OPERATIONS_ENABLED","false"))
    sources=[rel for rel in manifest["files"] if rel.startswith("server/")]
    for name in NODE:
        if name not in compose["services"]:
            raise ValueError("Missing service "+name)
        service=overlay.setdefault(name,{})
        service.setdefault("volumes",[]).extend(bind(directory/rel,"/app/"+rel) for rel in sorted(sources))
    overlay["edge"]={"volumes":[bind(directory/"remote-edge.independent.mjs","/candidate-edge.mjs"),
                                  bind(directory/"management-web","/candidate-management-web")]}
    return {"services":overlay}


if __name__=="__main__":
    root=Path(__file__).resolve().parent
    base=Path(sys.argv[1])
    output=Path(sys.argv[2])
    data=render(json.loads(base.read_bytes()),root)
    output.write_text(json.dumps(data,indent=2)+"\n",encoding="utf8")
