"""Private inherited-pipe protocol. Caller owns the verified journal lock for the whole session.

No CLI, process launcher, evidence defaults, credentials or lock release here.
"""
import contextlib
import json
import re
import sys

LIMIT = 8192


def require(ok):
    if not ok:
        raise ValueError('DESIGNER_MAINTENANCE_CHANNEL_REFUSED')


def serve(reader, writer, journal, inspect):
    session, sequence, active = None, 0, False
    while True:
        raw = reader.readline(LIMIT + 1)
        if not raw:
            return False  # EOF is never a completion record.
        try:
            require(len(raw.encode('utf-8')) <= LIMIT and raw.endswith('\n'))
            request = json.loads(raw)
            require(isinstance(request, dict) and set(request) == {'session', 'sequence', 'planSha256', 'operation', 'args'})
            require(isinstance(request['session'], str) and re.fullmatch('[a-f0-9]{32}', request['session']) is not None)
            require(type(request['sequence']) is int and request['sequence'] == sequence + 1)
            require(request['planSha256'] == journal.plan_sha)
            require(session is None or request['session'] == session)
            session, sequence = request['session'], request['sequence']
            operation, args = request['operation'], request['args']
            journal.assert_lease()
            # Progress.set prints diagnostic JSON. Never mix it with protocol replies.
            with contextlib.redirect_stdout(sys.stderr):
                if operation == 'begin':
                    require(not active and sequence == 1 and args is None)
                    active, result = True, True
                else:
                    require(active)
                    if operation == 'inspect':
                        require(args is None)
                        result = inspect()
                    elif operation == 'read':
                        require(args is None)
                        result = journal.read()
                    elif operation == 'cas':
                        require(isinstance(args, dict) and set(args) == {'before', 'after'})
                        journal.compare_and_set(args['before'], args['after'])
                        result = True
                    elif operation == 'end':
                        require(args is None)
                        result = True
                    else:
                        raise ValueError('DESIGNER_MAINTENANCE_OPERATION_REFUSED')
            journal.assert_lease()
            response = json.dumps(dict(session=session, sequence=sequence, planSha256=journal.plan_sha,
                                       ok=True, result=result), separators=(',', ':'), allow_nan=False) + '\n'
            require(len(response.encode('utf-8')) <= LIMIT)
            writer.write(response)
            writer.flush()
            if operation == 'end':
                return True
        except Exception:
            # No raw exception or host data leaves the private protocol.
            writer.write('{"ok":false,"error":"DESIGNER_MAINTENANCE_CHANNEL_REFUSED"}\n')
            writer.flush()
            return False
