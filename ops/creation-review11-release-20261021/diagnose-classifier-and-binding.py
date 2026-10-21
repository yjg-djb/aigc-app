"""One original classifier diagnostic run, with value-free binding differences."""
import copy
import hashlib
import json
import os
import stat

PATH='/home/ecs-user/creation-review11-classifier-diagnostic-v1.py'
SHA='cbeb5ea3790767325284622a1d83741ecd07a0f52bb9fd0eeaa57bad9d7b7a2c'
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


def install(diagnostic):
    original_instrument=diagnostic['instrument']

    def instrument(entry,report):
        original_instrument(entry,report)
        configure=entry['configure']
        report['bindingObservations']=[]

        def configure_with_binding(pack):
            ns=configure(pack)
            original=ns['binding']
            first=None
            calls=0

            def binding(*args,**kwargs):
                nonlocal first,calls
                value=original(*args,**kwargs)
                calls+=1
                detail={'check':calls}
                if first is None:
                    first=copy.deepcopy(value)
                    detail['baselineCaptured']=True
                else:
                    detail.update(compare(first,value))
                report['bindingObservations'].append(detail)
                return value

            ns['binding']=binding
            return ns

        entry['configure']=configure_with_binding

    diagnostic['instrument']=instrument


def main():
    try:
        fd=os.open(PATH,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
        with os.fdopen(fd,'rb') as stream:
            meta=os.fstat(stream.fileno())
            if not stat.S_ISREG(meta.st_mode) or meta.st_nlink!=1 or meta.st_size!=14004:
                raise ValueError('UPLOAD_FILE')
            raw=stream.read(14005)
        if len(raw)!=14004 or hashlib.sha256(raw).hexdigest()!=SHA:
            raise ValueError('UPLOAD_CHANGED')
        diagnostic={'__name__':'verified_combined_diagnostic'}
        exec(compile(raw,'verified-classifier-diagnostic','exec'),diagnostic)
        install(diagnostic)
        return diagnostic['main']()
    except Exception:
        print(json.dumps({'status':'COMBINED_DIAGNOSTIC_STOPPED','rolloutReady':False}))
        return 1


if __name__=='__main__':
    raise SystemExit(main())
