import json
from pathlib import Path
P=Path(__file__).resolve().parent;D=P/'delivery'
before=json.loads((D/'profile/formal-timings.json').read_bytes())['timings']
after=json.loads((D/'optimized/formal-timings.json').read_bytes())['timings']
names=('runtime.recheck','guardian.authenticate','transition.verify','context.verify','systemd.configuration')
rows={}
for name in names:
 a,b=before[name],after[name]
 rows[name]=dict(priorCalls=a['calls'],priorMeanMs=1000*a['totalSeconds']/a['calls'],
 optimizedCalls=b['calls'],optimizedMeanMs=1000*b['totalSeconds']/b['calls'],
 optimizedTotalSeconds=b['totalSeconds'],optimizedSelfSeconds=b['selfSeconds'])
value=dict(scope='local-formal-guardian-chain',baselineRunIntentionallyStopped=True,
 bothFullChainPassed=False,nestedTotalsCannotBeAdded=True,
 systemdTotalsIncludeParallelThreads=True,rows=rows)
(D/'checks/timing-comparison.json').write_text(json.dumps(value,sort_keys=True,separators=(',',':')),encoding='utf8')
(D/'reproduction/summarize_timings.py').write_bytes(Path(__file__).read_bytes())
print(json.dumps(value))
