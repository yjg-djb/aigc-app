from pathlib import Path
P=Path(__file__).resolve().parent
text=(P/'collect_evidence.py').read_text(encoding='utf8')
changes={
 "H=P/'rehearsal-v2'":"H=P/'rehearsal-v3'",
 "'unit.stdout','unit.stderr','idle-probe.stdout','idle-probe.stderr'":"'unit.stdout','unit.stderr','idle-probe.stdout','idle-probe.stderr','idle-wait-commit.json','candidate-verification-v3.json','production-diff-v3.patch'",
 "'checks-second-fixtures','checks-initial-116'":"'checks-second-fixtures','checks-initial-116','checks-before-idle'",
 "'collect_evidence.py','probe_idle_poll.py'":"'collect_evidence.py','probe_idle_poll.py','prepare_idle_wait.py','build_commit_v3.py','collect_v3.py','prepare_archive_v3.py'",
 "P/'candidate-v2'":"P/'candidate-v3'",
 "P/'candidate-v2/ido-0149-execution.zip'":"P/'candidate-v3/ido-0149-execution.zip'",
 "sourceCommit='49d67f41eb5fe66ead8442b230c7bfe9cf9e223d',tests=119":"sourceCommit='7ee13162778feed56ce885a11301862d03134a80',tests=123",
}
for old,new in changes.items():
 assert text.count(old)==1,(old,text.count(old));text=text.replace(old,new)
text += '''
for file in sorted((P/'attempt-v2').rglob('*')):
 if file.is_file():copy(file,'prior-v2/'+file.relative_to(P/'attempt-v2').as_posix())
'''
(P/'collect_v3.py').write_text(text,encoding='utf8',newline='\n')
text=(P/'archive_results.py').read_text(encoding='utf8')
text=text.replace("source='49d67f41eb5fe66ead8442b230c7bfe9cf9e223d'","source='7ee13162778feed56ce885a11301862d03134a80'")
text=text.replace('candidate-v2/','candidate-v3/')
(P/'archive_results_v3.py').write_text(text,encoding='utf8',newline='\n')
for name in ('collect_v3.py','archive_results_v3.py'):compile((P/name).read_text(encoding='utf8'),name,'exec')
print('Terminal-only evidence collectors prepared; no production files changed.')
