"""Observe the pinned v2 failure without changing its query, verdicts or exit status."""
import ast
import hashlib
import json
import os
import stat
import sys
import time

PATH = '/home/ecs-user/creation-review11-process-observation-v2.py'
SIZE = 369797
SHA = 'b5119dcc5e868deaa8212932dc3f6c031051a411d47afcc4dc61e6741a2d8ef7'
MODES = ('extract-zones', 'node', 'scan')
STAGES = ('payload', 'sources', 'module', 'contracts', 'classify', 'output')
KINDS = ('AssertionError', 'ValueError', 'TypeError', 'KeyError', 'MemoryError',
         'OSError', 'PermissionError', 'FileNotFoundError', 'ModuleNotFoundError',
         'ImportError', 'WorkerRefused', 'ScanRefused', 'RecursionError', 'Error', 'RangeError', 'SyntaxError')
WORKER_CODES = tuple('REVIEW11_PROCESS_WORKER_' + x for x in (
    'DEPENDENCY_VERSION','SOURCE_FILE','SOURCE_HASH','SOURCE_COMMIT','SNAPSHOT',
    'INPUT_LIMIT_OR_SHAPE','VERDICT_COUNT','VERDICT_SHAPE','VERDICT_POSITION',
    'VERDICT_DIGEST','VERDICT_REASON','ACCOUNTING','INPUT_LIMIT','DUPLICATE_KEY',
    'NON_JSON','JSON','COMMAND','ENVELOPE','OUTPUT_LIMIT')) + tuple(
    'REVIEW11_ZONE_WORKER_' + x for x in (
        'SOURCE_FILE','SOURCE_CHANGED','INPUT_SCOPE','DUPLICATE_POSITION',
        'CLASSIFIER_FAILED','VERDICT','INPUT_LIMIT','INPUT_JSON','ENTRYPOINT')) + tuple(
    'REVIEW11_PROCESS_SCAN_' + x for x in (
        'INPUT_LIMIT','NON_JSON','CLASSIFIER_RESULT','PROJECTOR_RESULT','SNAPSHOT_SCOPE',
        'TABLE_SHAPE','ROW_LIMIT','ROW_COUNT','ROW_SHAPE','VALUE_LIMIT',
        'PROJECTOR_FAILED','CLASSIFIER_FAILED','ACCOUNTING'))
TRANSPORT_CODES = tuple('REVIEW11_PROCESS_TRANSPORT_' + x for x in (
    'INPUT_LIMIT','TIMEOUT','OUTPUT_LIMIT','WORKER_FAILED','SOURCE_SCOPE','SOURCE_HASH',
    'SOURCE_LIMIT','INPUT_LIMIT_OR_SHAPE','MODE','CREATE_RESULT','CONTAINER_BINDING',
    'COMMAND_FAILED','CLEANUP_UNCONFIRMED','EXTRACT_RESULT','NODE_RESULT','REFUSED',
    'SCAN_RESULT','JSON'))
BASE_CODES = tuple('REVIEW11_DATABASE_' + x for x in (
    'COMMAND_INPUT_LIMIT','COMMAND_OUTPUT_LIMIT','COMMAND_TIMEOUT','COMMAND_FAILED',
    'DOCKER_CONFIG_PARENT','DOCKER_CONFIG'))
STATE_FORMAT = ('{"exitCode":{{json .State.ExitCode}},"oomKilled":{{json .State.OOMKilled}},'
                '"running":{{json .State.Running}},"status":{{json .State.Status}},'
                '"id":{{json .ID}},"image":{{json .Image}},'
                '"label":{{json (index .Config.Labels "ido.review11.process-worker")}}}')


def choice(value, allowed, fallback='OTHER'):
    return value if type(value) is str and value in allowed else fallback


def code(error, allowed):
    # No exception string conversion: only an exact string argument from a finite set.
    value = error.args[0] if len(error.args) == 1 else None
    return choice(value, allowed)


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('DIAGNOSTIC_SOURCE_SHAPE')
    return source.replace(old, new, 1)


def bootstraps(transport):
    py = transport.PYTHON_BOOTSTRAP
    py = replace_once(py, 'try:\n', "phase='payload'\ntry:\n")
    for old, new in (
        ('    os.umask(0o077)', "    phase='sources'\n    os.umask(0o077)"),
        ('    ns={', "    phase='module'\n    ns={"),
        ('    if __MODE__', "    phase='classify'\n    if __MODE__"),
        ('    raw=ns["canonical"]', "    phase='output'\n    raw=ns[\"canonical\"]"),
    ):
        py = replace_once(py, old, new)
    old = "except Exception:\n    sys.stdout.write('{\"status\":\"refused\",\"code\":\"REVIEW11_TRANSPORT_BOOTSTRAP\"}\\n')\n    sys.exit(1)"
    new = ('except Exception as error:\n'
           '    value=error.args[0] if len(error.args)==1 else None\n'
           f'    safe=value if type(value) is str and value in {WORKER_CODES!r} else "OTHER"\n'
           f'    kind=type(error).__name__; kind=kind if kind in {KINDS!r} else "OTHER"\n'
           '    sys.stdout.write(json.dumps({"status":"refused","code":"REVIEW11_TRANSPORT_BOOTSTRAP",'
           '"workerCode":safe,"exceptionKind":kind,"stage":phase})+"\\n")\n'
           '    sys.exit(1)')
    py = replace_once(py, old, new)
    js = replace_once(transport.NODE_BOOTSTRAP, 'try {', "let phase='payload';\ntry {")
    for old, new in (
        (' process.umask(0o077);', " phase='sources';process.umask(0o077);"),
        (' const m=await import', " phase='module';const m=await import"),
        (' const {classifier,old}=', " phase='contracts';const {classifier,old}="),
        (' const rawZoneVerdicts=', " phase='classify';const rawZoneVerdicts="),
        (' const raw=JSON.stringify', " phase='output';const raw=JSON.stringify"),
    ):
        js = replace_once(js, old, new)
    old = '} catch {\n process.stdout.write(\'{"status":"refused","code":"REVIEW11_TRANSPORT_BOOTSTRAP"}\\n\');\n process.exitCode=1;'
    new = ('} catch (error) {\n'
           f' const codes={json.dumps(WORKER_CODES)},kinds={json.dumps(KINDS)};\n'
           ' const workerCode=codes.includes(error?.message)?error.message:"OTHER";\n'
           ' const exceptionKind=kinds.includes(error?.name)?error.name:"OTHER";\n'
           ' const osCode=["ENOENT","EACCES","EPERM","EROFS","ENOSPC"].includes(error?.code)?error.code:"OTHER";\n'
           ' process.stdout.write(JSON.stringify({status:"refused",code:"REVIEW11_TRANSPORT_BOOTSTRAP",'
           'workerCode,exceptionKind,osCode,stage:phase})+"\\n");\n process.exitCode=1;')
    return py, replace_once(js, old, new)


def instrument(entry, report):
    configure = entry['configure']

    def install(pack):
        ns = configure(pack)  # Original authenticated modules, query and guards.
        owned = {}
        transport = sys.modules['review11_transport']
        source = entry['held_sources'](pack)['process-worker-transport.py'].decode()
        tree = ast.parse(source)
        function = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'bounded_start')
        body = ast.get_source_segment(source, function)
        marker = 'require(process.wait(timeout=max(0.001, deadline - time.monotonic())) == 0, "WORKER_FAILED")'

        def observe_exit(returncode, output):
            report['workerStdoutBytes'] = len(output)
            report['workerExitCode'] = returncode if type(returncode) is int and -255 <= returncode <= 255 else None
            if returncode != 0:
                report['workerFailure'] = {'code':'UNAVAILABLE'}
                if len(output) <= 4096:
                    try:
                        value = transport.decode(output)
                        if type(value) is dict and value.get('status') == 'refused' and value.get('code') == 'REVIEW11_TRANSPORT_BOOTSTRAP':
                            report['workerFailure'] = {
                                'code':'REVIEW11_TRANSPORT_BOOTSTRAP',
                                'workerCode':choice(value.get('workerCode'), WORKER_CODES),
                                'exceptionKind':choice(value.get('exceptionKind'), KINDS),
                                'stage':choice(value.get('stage'), STAGES),
                                'osCode':choice(value.get('osCode'), ('ENOENT','EACCES','EPERM','EROFS','ENOSPC')),
                            }
                    except Exception:
                        pass  # Diagnostic only; the original nonzero error is retained below.
            return returncode

        body = replace_once(body, marker, 'require(observe_exit(process.wait(timeout=max(0.001, deadline - time.monotonic())), bytes(output)) == 0, "WORKER_FAILED")')
        scope = dict(transport.__dict__, observe_exit=observe_exit)
        exec(compile(body, 'diagnostic-bounded-pipe', 'exec'), scope)
        start = scope['bounded_start']

        def bounded_start(namespace, guard, identifier, data):
            report['workerStartAttempts'] += 1
            report['packetBytes'] = len(data)
            began = time.monotonic()
            try:
                return start(namespace, guard, identifier, data)
            except Exception:
                # Only the already identity-checked current diagnostic container, before cleanup.
                report['workerState'] = {'observed':False}
                try:
                    raw = namespace['run'](guard, ['inspect','--type','container','--format',STATE_FORMAT,identifier], data=b'', timeout=20, limit=2048)
                    state = transport.decode(raw)
                    expected = owned.get(identifier)
                    if (type(state) is dict and expected is not None
                        and {key:state.get(key) for key in ('id','image','label')} == expected):
                        report['workerState'] = {
                            'observed':True,
                            'exitCode':state.get('exitCode') if type(state.get('exitCode')) is int and 0 <= state['exitCode'] <= 255 else None,
                            'oomKilled':state.get('oomKilled') if type(state.get('oomKilled')) is bool else None,
                            'running':state.get('running') if type(state.get('running')) is bool else None,
                            'status':choice(state.get('status'), ('created','running','paused','restarting','removing','exited','dead')),
                        }
                except Exception:
                    pass  # Never suppress the original failure or its finally cleanup.
                raise
            finally:
                report['workerElapsedMs'] = min(2147483647, max(0, int((time.monotonic()-began)*1000)))

        transport.bounded_start = bounded_start
        transport.PYTHON_BOOTSTRAP, transport.NODE_BOOTSTRAP = bootstraps(transport)
        original_invoke = transport.WorkerTransport.invoke
        original_classify = transport.WorkerTransport.classify
        original_run = ns['run']
        original_init = transport.WorkerTransport.__init__

        def run(guard, args, *args_tail, **kwargs):
            phase = args[0] if args and args[0] in ('create','inspect','rm') else None
            if phase: report['lastDockerOperation'] = phase
            try:
                value = original_run(guard, args, *args_tail, **kwargs)
                if phase == 'create':
                    report['createCommandsSucceeded'] += 1
                    if type(value) is bytes and len(value) in (64,65):
                        identifier = value.strip().decode('ascii')
                        if len(identifier) == 64 and all(x in '0123456789abcdef' for x in identifier):
                            owned[identifier] = {'id':identifier,
                                'image':args[args.index('--entrypoint')+2],
                                'label':args[args.index('--label')+1].split('=',1)[1]}
                if phase == 'rm': report['removeCommandsSucceeded'] += 1
                return value
            except Exception as error:
                if phase:
                    report['dockerFailure'] = {'operation':phase,'code':code(error, BASE_CODES)}
                raise

        def invoke(self, mode, payload):
            report['phase'] = choice(mode, MODES)
            for key in ('workerExitCode','workerStdoutBytes','workerFailure','workerState',
                        'packetBytes','workerElapsedMs','lastDockerOperation','dockerFailure'):
                report.pop(key, None)
            result = original_invoke(self, mode, payload)
            report['completedModes'].append(choice(mode, MODES))
            return result

        def classify(self, snapshot):
            report['phase'] = 'initial-validation'
            report['classifierEntered'] = True
            try:
                result = original_classify(self, snapshot)
                report['classificationReturned'] = True
                return result
            except Exception as error:
                report['transportCode'] = code(error, TRANSPORT_CODES)
                raise

        def initialize(self, *args, **kwargs):
            report['phase'] = 'source-initialization'
            try:
                original_init(self, *args, **kwargs)
            except Exception as error:
                report['transportCode'] = code(error, TRANSPORT_CODES)
                raise

        ns['run'] = run
        transport.WorkerTransport.invoke = invoke
        transport.WorkerTransport.classify = classify
        transport.WorkerTransport.__init__ = initialize
        return ns

    entry['configure'] = install


def diagnose(entry):
    report = {'status':'CLASSIFIER_DIAGNOSTIC','phase':'before-classifier',
              'classifierEntered':False,'classificationReturned':False,'completedModes':[],
              'workerStartAttempts':0,'createCommandsSucceeded':0,'removeCommandsSucceeded':0,
              'databaseWrites':0,'servicesChanged':False,'rawDatabaseRowsEmitted':False,
              'automaticRetry':False,'rolloutReady':False}
    instrument(entry, report)
    returned = entry['main']()  # Original receipts and failure exit status stay unchanged.
    report['entryReturnCode'] = returned if type(returned) is int and 0 <= returned <= 255 else None
    print(json.dumps(report, sort_keys=True, indent=2))
    return returned


def main():
    try:
        fd = os.open(PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        with os.fdopen(fd, 'rb') as stream:
            meta = os.fstat(stream.fileno())
            if not stat.S_ISREG(meta.st_mode) or meta.st_nlink != 1 or meta.st_size != SIZE:
                raise ValueError('UPLOAD_FILE')
            raw = stream.read(SIZE+1)
        if len(raw) != SIZE or hashlib.sha256(raw).hexdigest() != SHA:
            raise ValueError('UPLOAD_CHANGED')
        entry = {'__name__':'verified_classifier_diagnostic'}
        exec(compile(raw,'verified-process-v2','exec'), entry)
        return diagnose(entry)
    except Exception:
        print(json.dumps({'status':'CLASSIFIER_DIAGNOSTIC_STOPPED','rolloutReady':False}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
