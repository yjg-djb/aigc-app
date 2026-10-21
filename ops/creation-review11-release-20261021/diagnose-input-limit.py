"""Retain original checks; expose only fixed input-limit locations and counters."""
import hashlib
import json
import os
import stat
import sys

PATH='/home/ecs-user/creation-review11-classifier-diagnostic-v1.py'
SHA='cbeb5ea3790767325284622a1d83741ecd07a0f52bb9fd0eeaa57bad9d7b7a2c'
AGGREGATE_SHA='3f5a557be430ecdf1da1e13e8635e62af91bef2c9e0b7f5532d6563ec12f0625'
SITES={53:'NODE_COUNT_OR_DEPTH',56:'NON_FINITE_NUMBER',57:'INTEGER_BITS',
       58:'SCALAR_ENCODING',60:'PENDING_NODE_COUNT',62:'KEY_TYPE',
       63:'KEY_LENGTH',64:'KEY_ENCODING',69:'VALUE_TYPE',
       70:'SCALAR_BYTE_ESTIMATE',72:'JSON_ENCODING',73:'UTF8_ENCODING',
       75:'JSON_ENCODING',76:'SERIALIZED_BYTES',77:'JSON_DECODING'}


def number(value):
    return value if type(value) is int and 0<=value<2**63 else None


def detail(error,original):
    result={'check':'OTHER','sourceLine':None,'code':'OTHER','counts':{},
            'rawValuesEmitted':False}
    if len(error.args)==1 and type(error.args[0]) is str and error.args[0] in (
        'REVIEW11_PROCESS_SCAN_INPUT_LIMIT','REVIEW11_PROCESS_SCAN_NON_JSON'):
        result['code']=error.args[0]
    trace=error.__traceback__
    while trace is not None:
        if trace.tb_frame.f_code is original.__code__:
            line=trace.tb_lineno
            values=trace.tb_frame.f_locals
            counts={name:number(values.get(key)) for name,key in (
                ('visitedNodes','count'),('depth','depth'),('scalarByteEstimate','scalar_bytes'))}
            current,stack=values.get('current'),values.get('stack')
            counts['pendingNodes']=len(stack) if type(stack) is list else None
            counts['currentContainerItems']=len(current) if type(current) in (dict,list) else None
            if line==57 and type(current) is int:
                counts['integerBits']=number(current.bit_length())
            if line==63 and type(current) is dict:
                counts['maxKeyCharacters']=max((len(k) for k in current if type(k) is str),default=0)
            if line==76 and type(values.get('encoded')) is bytes:
                counts['serializedBytes']=len(values['encoded'])
            result.update(check=SITES.get(line,'OTHER'),sourceLine=line,counts=counts)
        trace=trace.tb_next
    result['limits']={name:number(original.__globals__.get(key)) for name,key in (
        ('nodes','MAX_NODES'),('depth','MAX_DEPTH'),('bytes','MAX_BYTES'))}
    return result


def install(diagnostic):
    instrument=diagnostic['instrument']

    def observe(entry,report):
        instrument(entry,report)
        configure=entry['configure']

        def configure_limits(pack):
            ns=configure(pack)
            transport=sys.modules['review11_transport']
            initialize=transport.WorkerTransport.__init__

            def initialized(self,*args,**kwargs):
                initialize(self,*args,**kwargs)
                raw=self.sources[transport.AGGREGATOR]
                if hashlib.sha256(raw).hexdigest()!=AGGREGATE_SHA:
                    raise ValueError('INPUT_DIAGNOSTIC_SOURCE_CHANGED')
                original=self.aggregate['copy_json']

                def checked(value):
                    try:
                        return original(value)
                    except Exception as error:
                        report['inputFailure']=detail(error,original)
                        raise

                self.aggregate['copy_json']=checked

            transport.WorkerTransport.__init__=initialized
            return ns

        entry['configure']=configure_limits

    diagnostic['instrument']=observe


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
        diagnostic={'__name__':'verified_input_diagnostic'}
        exec(compile(raw,'verified-classifier-diagnostic','exec'),diagnostic)
        install(diagnostic)
        return diagnostic['main']()
    except Exception:
        print(json.dumps({'status':'INPUT_DIAGNOSTIC_STOPPED','rolloutReady':False}))
        return 1


if __name__=='__main__':
    raise SystemExit(main())
