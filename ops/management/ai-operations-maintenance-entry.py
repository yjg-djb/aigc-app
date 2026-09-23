"""Single verified Linux entry; no implicit consent or arbitrary module loading."""
import copy
import types

def require(value):
    if value is not True:raise ValueError('AI_OPERATIONS_ENTRY_REFUSED')

def execute(verifier,manifest_sha,*,mode,authorize=None):
    require(mode in ('check','apply','resume','cleanup'))
    sources=verifier.verify(manifest_sha)
    def load(name):
        require(name in sources and verifier.verify(manifest_sha)==sources)
        result=types.ModuleType('verified_ai_'+name.replace('/','_'))
        result.__file__=str(verifier.ROOT/name)
        exec(compile(sources[name],result.__file__,'exec'),result.__dict__)
        return result
    entry=load('designer-orders/maintenance-host-entry.py')
    modules={key:load('management/ai-operations-'+name+'.py') for key,name in dict(
        owner='container-owner',readback='host-readback',channel='activation-channel',dispatch='review-dispatch',snapshot='snapshot').items()}
    base=load('management/switch-management-login-runtime.py')
    host=load('management/ai-operations-host.py').host_class(base)(entry,verifier,manifest_sha,load('management/derive-ai-operations-runtime.py'),modules)
    try:
        if mode=='check':return host.check()
        require(callable(authorize) and authorize(copy.deepcopy(host.scope)) is True)
        return getattr(host,mode)(authorize)
    finally:host.close()
