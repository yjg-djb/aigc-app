"""Bind verified owner-state transition/pipe algorithms to the purchase runtime.

Parent retains the purchase lease; a non-root ecs-user child owns state.json.
No on-disk generated executable, root state write or second maintenance lock.
"""
import ast
import copy
import hashlib
from pathlib import Path
import types

PINS = {
    'worker': ('mobile-candidate/session-review-transition-worker.py','98bd2e74323a900c05c453813476a59cf3a5aea1e86b704729677bdcd3fce12b'),
    'channel': ('mobile-candidate/session-review-transition-channel.py','e3fab7441fdf408965024d097bd74f052ed1df84e2a7b1b8b4c69adb365a2f67'),
    'transition': ('designer-orders/maintenance-state-transition.py','0a54775b981cfafb76b72058c66a56df2a83ef2ea3f1acaae2d5fbc1fd0b2dde'),
}


def require(ok):
    if ok is not True: raise ValueError('PURCHASE_TRANSITION_REFUSED')


def source(key):
    name,sha=PINS[key]
    raw=(Path(__file__).parents[1]/name).read_bytes().replace(b'\r\n',b'\n')
    require(hashlib.sha256(raw).hexdigest()==sha)
    return raw


class PurchaseTransition:
    def __init__(self, switch):
        self.switch=switch
        before=switch.current.public_files()[1]
        sources={key:files['runtime/'+name] for key,files,name in (
            ('old-runtime',before,'linux-runtime.py'),('old-state',before,'linux-state.py'),
            ('new-runtime',switch.files,'linux-runtime.py'),('new-state',switch.files,'linux-state.py'))}
        text=source('transition').decode()
        replacements={'BEFORE':switch.record['beforeTemplateSha256'],'AFTER':switch.record['afterTemplateSha256'],
                      'AUTHORITY':switch.U.AUTHORITY}
        # Rebind only the three pinned literals; all transition checks are retained.
        for key,value in replacements.items():
            nodes=[node for node in ast.parse(text).body if isinstance(node,ast.Assign)
                   and any(isinstance(t,ast.Name) and t.id==key for t in node.targets)]
            require(len(nodes)==1)
            literal=ast.get_source_segment(text,nodes[0].value)
            require(text.count(literal)==1)
            text=text.replace(literal,repr(value))
        sources.update(transition=text.encode(),channel=source('channel'))
        self.base=types.ModuleType('purchase_bound_transition_worker')
        exec(compile(source('worker'),'<verified-purchase-worker>','exec'),self.base.__dict__)
        # Paths name authenticated in-memory sources, never a filesystem import.
        self.base.PINS={key:(Path('/verified-purchase-transition')/key,hashlib.sha256(raw).hexdigest())
                        for key,raw in sources.items()}
        self.sources=copy.deepcopy(sources)
        by_path={self.base.PINS[key][0]:raw for key,raw in self.sources.items()}
        common=types.SimpleNamespace(read=lambda path:by_path[path])
        self.worker=self.base.StateTransitionWorker(common,switch.journal.progress.fd,lambda:switch.reader.read())
        modules=self.base.load_sources(self.sources)
        require(modules['transition'].BEFORE==switch.record['beforeTemplateSha256']
                and modules['transition'].AFTER==switch.record['afterTemplateSha256']
                and modules['transition'].AUTHORITY==switch.U.AUTHORITY)

    def transition_candidate(self, guard):
        require(guard() is True)
        require(self.switch.journal.assert_lease() is True)
        result=self.worker.transition_candidate(guard)
        require(guard() is True and self.switch.journal.assert_lease() is True)
        return result
