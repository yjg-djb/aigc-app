"""Replay recorded local build results through preparation; no Docker/host claim."""
import argparse,json
from pathlib import Path
import release_prepare as P
from test_release_prepare import Replay,D,M,HERE,REPO

def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--out',type=Path,required=True);args=parser.parse_args()
 output=args.out.resolve();P.require(output.is_relative_to((REPO/'.tmp').resolve()) and not output.exists(),'LOCAL_NEW_OUTPUT')
 output.mkdir();adapter=Replay()
 result=P.prepare(adapter=adapter,job=output,D=D,M=M,web_bundle=(HERE/'release-prepare-inputs/web.json.gz').read_bytes(),recipient_raw=(HERE/'release-prepare-inputs/recipient-public.json').read_bytes())
 evidence=dict(format='ido-launch0149-prepare-replay-v1',status='recorded-build-results-replay-passed',prepared=result,buildCallbacks=adapter.calls,historicalLocalBuildResultsReplayed=True,currentDockerImagesVerified=False,hostAuthorityFixture=True,wholePackageRehearsal=False,serverActions=0)
 P.record(output,'replay-evidence',evidence);P.write(output/'consistency-ledger.json',P.canonical(dict(after=json.loads(adapter.ledger))))
 print(json.dumps(evidence,sort_keys=True))
if __name__=='__main__':main()
