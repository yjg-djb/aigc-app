"""Metadata-only probe: original guards, four bindings, stop before any SQL or worker."""
import hashlib
import json
import os
import stat

PATH='/home/ecs-user/creation-review11-process-observation-v2.py'
SHA='b5119dcc5e868deaa8212932dc3f6c031051a411d47afcc4dc61e6741a2d8ef7'
FIELDS={
    'container':('id','name','image','configuredImage','running','paused','restarting',
        'oomKilled','dead','started','restartCount','deployment','role','mounts',
        'configuredMounts','networkMode','networks','portBindings'),
    'volume':('name','driver','scope','mountpoint','created','optionCount','deployment','role'),
    'network':('id','name','driver','scope','internal','deployment','role'),
}


def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()


def compare(before,after):
    changed=[]
    unknown=False
    for group,fields in FIELDS.items():
        left,right=before[group],after[group]
        for key in fields:
            if (key in left)!=(key in right) or canonical(left.get(key))!=canonical(right.get(key)):
                changed.append(group+'.'+key)
        extras=(set(left)|set(right))-set(fields)
        if any((key in left)!=(key in right) or canonical(left.get(key))!=canonical(right.get(key)) for key in extras):
            unknown=True
    order={}
    for key in ('mounts','configuredMounts'):
        left,right=before['container'].get(key),after['container'].get(key)
        order[key]=bool(type(left) is list and type(right) is list and len(left)==len(right)==2
            and canonical(left)!=canonical(right)
            and sorted(map(canonical,left))==sorted(map(canonical,right)))
    return {'changedFields':changed,'unknownFieldChanged':unknown,'listOrderOnly':order}


def diagnose(entry):
    configure=entry['configure']
    report={'status':'BINDING_PROBE_NOT_REACHED','metadataSamples':0,'comparisons':[],
        'databaseQueries':0,'databaseWrites':0,'workerContainersStarted':0,
        'servicesChanged':False,'rawConfigurationEmitted':False,'rolloutReady':False}

    def install(pack):
        ns=configure(pack)
        original=ns['binding']

        def probe(docker,resources,template):
            samples=[]
            for _ in range(4):
                docker.snapshot.verify()
                value=original(docker,resources,template)
                docker.snapshot.verify()
                samples.append(value)
                report['metadataSamples']=len(samples)
            report['comparisons']=[compare(samples[0],item) for item in samples[1:]]
            report['status']='BINDING_METADATA_OBSERVED'
            raise ValueError('REVIEW11_DATABASE_BINDING_PROBE_STOP')

        def no_query(*args,**kwargs):
            raise ValueError('REVIEW11_DATABASE_BINDING_PROBE_QUERY_FORBIDDEN')

        ns['binding']=probe
        ns['Docker'].query=no_query
        return ns

    entry['configure']=install
    returned=entry['main']()
    report['entryReturnCode']=returned if type(returned) is int and 0<=returned<=255 else None
    print(json.dumps(report,indent=2))
    return 1  # Diagnostic deliberately stops; never an acceptance result.


def main():
    try:
        fd=os.open(PATH,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
        with os.fdopen(fd,'rb') as stream:
            meta=os.fstat(stream.fileno())
            if not stat.S_ISREG(meta.st_mode) or meta.st_nlink!=1 or meta.st_size!=369797:
                raise ValueError('UPLOAD_FILE')
            raw=stream.read(369798)
        if len(raw)!=369797 or hashlib.sha256(raw).hexdigest()!=SHA:
            raise ValueError('UPLOAD_CHANGED')
        entry={'__name__':'verified_binding_probe'}
        exec(compile(raw,'verified-v2','exec'),entry)
        return diagnose(entry)
    except Exception:
        print(json.dumps({'status':'BINDING_PROBE_STOPPED','rolloutReady':False}))
        return 1


if __name__=='__main__':
    raise SystemExit(main())
