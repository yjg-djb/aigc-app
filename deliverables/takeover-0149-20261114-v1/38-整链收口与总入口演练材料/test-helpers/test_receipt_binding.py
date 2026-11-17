import hashlib,importlib.util,json
from pathlib import Path
P=Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('receiver',P/'verify_rehearsal_inputs.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
v={'format':'ido-0149-replica-input-export-v1','status':'exported'};raw=json.dumps(v).encode()
proof={'format':'ido-0149-existing-export-observation-v1','status':'existing-export-files-verified','filesVerified':True,'receiptSha256':hashlib.sha256(raw).hexdigest()}
assert m.verify_returned_receipt(raw,v)==v and m.verify_returned_receipt(raw,proof)==v
for changed in (dict(proof,receiptSha256='0'*64),dict(proof,filesVerified=False),dict(proof,status='export-incomplete-no-receipt')):
 try:m.verify_returned_receipt(raw,changed);raise AssertionError('BAD_RETURN_ACCEPTED')
 except ValueError:pass
try:m.verify_returned_receipt(raw+b' ',proof);raise AssertionError('DIFFERENT_RECEIPT_ACCEPTED')
except ValueError:pass
result={'status':'passed','originalReceiptAccepted':True,'readOnlyDigestAccepted':True,'invalidReturnsRefused':4,'realDownloadedFilesChecked':False}
(P/'receipt-binding-check.json').write_text(json.dumps(result),encoding='utf8');print(json.dumps(result))
