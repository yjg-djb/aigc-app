from pathlib import Path
import os,subprocess,sys
here=Path(__file__).resolve().parent
repo=Path(os.environ['IDO_STAGED_TEST_REPOSITORY']).resolve(strict=True)
assert '.tmp' in here.parts, 'Copy this test driver under .tmp before running'
ops=repo/'ops/launch-release-20261112'
dst=here/'authenticated-fixture'
dst.mkdir(exist_ok=True)
for name in ('production_owner_start.py','owner_unit_start.py','maintenance_owner_channel.py','staged_service_entry.py','owner_start_fixture.py','test_owner_start.py','fixture_source_pins.py','maintenance_flow.py','maintenance_journal.py','old_runtime_resources.py','root_template_handoff.py','deployment_lease.py','stopped-template-handoff.py','cooperative_unit_control.py','host_unit_control.py','staged-owner.py','staged-protocol.py','resource_fixture.py','docker-stdio-bridge.py','staged-test-fixture.py','staged-runtime-derive.py','staged-runner.py','test_staged_owner_linux.py'):
    data=(ops/name).read_bytes().replace(b'\r\n',b'\n')
    (dst/name).write_bytes(data)
def replace(name,before,after):
    path=dst/name
    src=path.read_text(encoding='utf8')
    assert src.count(before)==1,before
    path.write_text(src.replace(before,after),encoding='utf8',newline='\n')
replace('test_owner_start.py',"('success','root-channel-loss')","('success',)")
replace('owner_start_fixture.py',"package=base/'entry';","s['synchronizeDatabaseStart']=True\n    package=base/'entry';")
replace('owner_start_fixture.py','        startup=starter.start()',"""        calls = []
        spike = []
        captured = []
        real_read = server.read_state
        real_serve = server.serve_one
        def timed_read():
            state = real_read()
            phase_file = fixture['statePath'].parent/('launch0149-phase-'+s['operationId']+'.json')
            if server.last_timing['action']=='run' and phase_file.is_file() and not spike:
                phase = json.loads(phase_file.read_bytes())
                if phase['operationId']==s['operationId'] and phase['phase']=='db-starting' and set(phase['containers'])=={'app-db'}:
                    spike.append(time.monotonic())
                    time.sleep(8.779)
            return state
        def timed_serve():
            result=real_serve()
            if result:
                stamp = time.monotonic()
                item=server.last_timing
                calls.append(dict(action=item['action'],ok=item['acknowledged'],
                    at=stamp,serviceMs=item['stagesMs'].get('sent')))
                if item['action']=='ready' and item['acknowledged']:
                    captured.append(stamp)
            return result
        server.read_state=timed_read
        server.serve_one=timed_serve
        startup=starter.start()
        assert len(spike)==1 and len(captured)==1 and all(row['ok'] for row in calls)
        marker=Path(s['endpoint']).with_name(K.DATABASE_VERIFICATION_MARKER)
        assert marker.is_dir() and len(calls)>2 and all(x['action']=='run' for x in calls[:2])
        # The second reply authorizes the owner to begin its timed database start.
        elapsed_ms=round((captured[0]-calls[1]['at'])*1000)
        assert 8779<=elapsed_ms<=180000,elapsed_ms
        answer['localStartupTiming']=dict(readyAfterInitialGrantsMs=elapsed_ms,addedDelayMs=8779,
            requestTypes=[v['action'] for v in calls],requestServiceMs=[v['serviceMs'] for v in calls])
""")
replace('test_owner_start.py',"""                os.close(readfd)
                response=controller(root,source_pins,base,fixture,newer,names,plan,contract_raw,full,selected,scenario)
                with os.fdopen(writefd,'wb') as pipe:pipe.write(json.dumps(response).encode()+b'\\n')
                os._exit(0)""","""                os.close(readfd)
                try:
                    response=controller(root,source_pins,base,fixture,newer,names,plan,contract_raw,full,selected,scenario)
                    encoded=json.dumps(response).encode()
                except BaseException as exc:
                    import traceback,re
                    where=[(Path(f.filename).name,f.lineno) for f in traceback.extract_tb(exc.__traceback__)[-9:]]
                    encoded=json.dumps(dict(problem=type(exc).__name__,where=where,code=str(exc) if re.fullmatch('[A-Z0-9_]{1,100}',str(exc)) else None)).encode()
                with os.fdopen(writefd,'wb') as pipe:pipe.write(encoded+b'\\n')
                os._exit(0)""")
replace('test_owner_start.py',"response=dict(errorType=type(error).__name__,error=str(error),parent=journal.snapshot() if journal else None,dispatch=dispatch)","raise")
# A rejected command invalidates its lease. Exercise that rejection after the positive case.
negative="""        try:resources.call(['volume','rm','not-authorized'])
        except ValueError as error:assert str(error)=='RESOURCE_COMMAND_SCOPE'
        else:raise AssertionError('MUTATION_ALLOWED')
"""
replace('test_owner_start.py',negative,'')
replace('test_owner_start.py','    except Exception as error:\n        raise',negative+"        assert lease.poisoned\n"+'    except Exception as error:\n        raise')
assert sys.argv[1:] in ([], ['--full-scope'])
def replace_scaled(*args):
    if sys.argv[1:]:
        replace(*args)
replace_scaled('test_owner_start.py',"        child=None;readfd=None;fence_root=None;created=[];overlays=[]","""        extra = ['writer'+str(i) for i in range(39)]
        for key in extra:
            names[key]=prefix+'-'+key+'.service'
        timer_keys=['clock'+str(i)+'-timer' for i in range(41)]
        for key in timer_keys:
            names[key]=prefix+'-'+key+'.timer'
        assert len(names)==88 and sum(name.endswith('.timer') for name in names.values())==43
        child=None;readfd=None;fence_root=None;created=[];overlays=[]""")
replace_scaled('test_owner_start.py',"names[key.removesuffix('-timer')]","(names[extra[timer_keys.index(key)%len(extra)]] if key in timer_keys else names[key.removesuffix('-timer')])")
replace_scaled('test_owner_start.py',"if key!='probe':systemctl('start',name)","if key not in extra and key not in timer_keys and key!='probe':systemctl('start',name)")
replace_scaled('test_owner_start.py',"'observe' if key in ('recovery','signer','probe') else 'stop' if key.startswith('external') else 'fence'","'observe' if key=='recovery' else 'stop' if key.startswith('external') or key in ('signer','probe') else 'fence'")
replace_scaled('test_owner_start.py',"assert C.observe(names['signer'])['activeState']=='active','FIXTURE_SIGNER_NOT_ACTIVE'","assert C.drained(C.observe(names['signer'])),'FIXTURE_SIGNER_NOT_DRAINED'")
replace_scaled('owner_start_fixture.py',"        startup=starter.start()","""        rows=control.contract['units']
        states=[r for r in rows if r['control'] in ('fence','stop') and r['name']!=names['main']]
        assert len(rows)==88 and len(states)==86 and sum(r['name'].endswith('.timer') for r in states)==43
        answer['localScope']=dict(configurations=len(rows),states=len(states),timers=43)
        try:
            startup=starter.start()
        finally:
            answer['startupObserved']=dict(requestTypes=[r['action'] for r in calls],acknowledged=[r['ok'] for r in calls],
                      requestServiceMs=[r['serviceMs'] for r in calls],spikes=len(spike),readyReplies=len(captured))
""")
os.environ['IDO_STAGED_TEST_REPOSITORY']=str(repo)
ret=subprocess.run([sys.executable,'-I','-B',str(dst/'test_owner_start.py'),'--module-directory',str(dst),'--artifacts',str(here)])
raise SystemExit(ret.returncode)
