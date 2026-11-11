"""Real Linux descriptor, permission and public-runtime verification, no host actions."""
import importlib.util,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('startup',ROOT/'ops/creation-display-release-20261111/rehearse-startup.py');h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
reader=h.RECOVERY.replace_once(h.files['entry-review32.py'],b'        return json.loads(raw)\n',b'        return raw\n')
(h.F/'receipt-reader.py').write_bytes(reader)
script=(ROOT/'ops/crowdfunding-cover-20261110/linux-public-check.py').read_bytes().replace(b'ido-crowdfunding-api-20261110-v2',b'ido-creation-display-api-20261111-v1')
(h.F/'linux-public-check.py').write_bytes(script)
config=dict(authority=h.D8.AUTHORITY,before=h.M.BEFORE,after=h.M.AFTER,receiptSha=h.M.HOST_RECEIPT_SHA)
(h.F/'public-check-config.json').write_text(json.dumps(config))
result=h.run(['run','--rm','--pull=never','--network=none','--read-only','--user=0:0','--cap-drop=ALL','--cap-add=SETUID','--cap-add=SETGID','--tmpfs','/srv:rw,mode=755','--tmpfs','/var/tmp:rw,mode=1777',*h.bind(h.W/'runtime-before','/input-before'),*h.bind(h.R,'/input-after'),*h.bind(h.F,'/fixture'),*h.bind(h.W/'local-image-receipt.json','/original-receipt.json'),'--entrypoint=python',h.PREFIX+'-agent:local','-I','-B','/fixture/linux-public-check.py'])
proof=json.loads(result);assert proof['status']=='linux-public-inputs-and-receipt-reader-passed'
proof.update(h.artifact_binding(__file__))
(h.W/'linux-public-proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8');print(json.dumps(proof))
