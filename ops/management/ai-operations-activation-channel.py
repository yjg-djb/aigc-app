"""Inherited pipe server under the maintenance owner's retained lock.
Host callbacks must check the live target/closed admission/stopped writers/dual
restored backups and DB receipts. No truthy fallback and no CLI entry point.
"""
import contextlib
import json
import re
import sys


def require(value):
    if value is not True: raise ValueError('AI_ACTIVATION_CHANNEL_REFUSED')


def serve(reader, writer, plan_sha, *, assert_lease, inspect, review, verify_complete):
    require(isinstance(plan_sha,str) and re.fullmatch('[a-f0-9]{64}',plan_sha) is not None)
    session = None; sequence = 0; active = False; dispatched = False
    while True:
        raw=reader.readline(8193)
        if not raw: return False
        try:
            require(len(raw.encode('utf-8'))<=8192 and raw.endswith('\n'))
            req=json.loads(raw)
            require(isinstance(req,dict) and set(req)=={'session','sequence','planSha256','operation','args'})
            require(req['planSha256']==plan_sha and type(req['sequence']) is int and req['sequence']==sequence+1)
            require(isinstance(req['session'],str) and re.fullmatch('[a-f0-9]{32}',req['session']) is not None)
            require(session is None or session==req['session'])
            session,sequence=req['session'],req['sequence']
            assert_lease()
            with contextlib.redirect_stdout(sys.stderr):
                op,args=req['operation'],req['args']
                if op=='begin':
                    require(not active and sequence==1 and args is None); require(inspect() is True)
                    active=True; result=True
                else:
                    require(active)
                    if op=='inspect':
                        require(args is None); require(inspect() is True); result=True
                    elif op=='review':
                        require(not dispatched and isinstance(args,dict)); require(inspect() is True)
                        dispatched=True; result=review(args); require(inspect() is True)
                    elif op=='end':
                        require(args is None); require(inspect() is True)
                        require(verify_complete() is True); result=True
                    else: raise ValueError('AI_ACTIVATION_CHANNEL_OPERATION_REFUSED')
            assert_lease()
            raw=json.dumps(dict(session=session,sequence=sequence,planSha256=plan_sha,ok=True,result=result),separators=(',',':'),allow_nan=False)+'\n'
            require(len(raw.encode('utf-8'))<=8192)
            writer.write(raw);writer.flush()
            if op=='end': return True
        except Exception:
            writer.write('{"ok":false,"error":"AI_ACTIVATION_CHANNEL_REFUSED"}\n');writer.flush();return False
