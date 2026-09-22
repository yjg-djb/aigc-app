"""Synthetic host for real Python/Node inherited pipe tests; no Docker/DB/network."""
import importlib.util
from pathlib import Path
import sys

spec=importlib.util.spec_from_file_location('channel',Path(__file__).resolve().parents[2]/'ops/management/ai-operations-activation-channel.py')
channel=importlib.util.module_from_spec(spec);spec.loader.exec_module(channel)
mode=sys.argv[1]
def review(request):
    if mode=='lost-review': raise RuntimeError('synthetic lost reply')
    return dict(dataId=request['dataId'],scopeHash=request['scopeHash'],sha256=request['sha256'],
        moderationPosts=1,policyVersion=request['policyVersion'],reviewId='synthetic-review',decision='allow')
result=channel.serve(sys.stdin,sys.stdout,'a'*64,assert_lease=lambda:None,inspect=lambda:True,
    review=review,verify_complete=lambda:mode!='missing-completion')
sys.exit(0 if result else 2)
