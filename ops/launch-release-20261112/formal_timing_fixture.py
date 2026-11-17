"""Test-only aggregate timings. No argument, result or exception text is saved."""
import threading,time
from contextlib import contextmanager

class Timings:
    def __init__(self):
        self.rows={};self.local=threading.local();self.lock=threading.Lock()
    def wrap(self,label,call):
        def measured(*args,**kwargs):
            stack=getattr(self.local,'stack',None)
            if stack is None:stack=[];self.local.stack=stack
            frame=[0.0];stack.append(frame);start=time.monotonic();failed=False
            try:return call(*args,**kwargs)
            except BaseException:failed=True;raise
            finally:
                elapsed=time.monotonic()-start;assert stack.pop() is frame
                if stack:stack[-1][0]+=elapsed
                with self.lock:
                    row=self.rows.setdefault(label,dict(calls=0,failed=0,totalSeconds=0.0,selfSeconds=0.0,maxSeconds=0.0))
                    row['calls']+=1;row['failed']+=int(failed);row['totalSeconds']+=elapsed
                    row['selfSeconds']+=max(0.0,elapsed-frame[0]);row['maxSeconds']=max(row['maxSeconds'],elapsed)
        return measured
    def snapshot(self):
        with self.lock:return {n:dict(v) for n,v in self.rows.items()}

    @contextmanager
    def channel_spans(self,server,channel):
        """Measure existing calls; no arguments, results, keys or error text."""
        targets=[(channel,'manager','channel.manager'),(channel,'process','channel.process'),
            (channel,'receive','channel.receive'),(server,'read_state','channel.read_state'),
            (server,'verify_ready','channel.verify_ready')]
        if server.verify_completed is not None:
            targets.append((server,'verify_completed','channel.verify_completed'))
        if server.custody is not None:
            targets.append((server.custody,'handle','channel.custody'))
        selected=[(obj,name,label,getattr(obj,name)) for obj,name,label in targets]
        assert all(callable(original) for obj,name,label,original in selected)
        installed=[]
        try:
            for obj,name,label,original in selected:
                setattr(obj,name,self.wrap(label,original));installed.append((obj,name,original))
            yield
        finally:
            for obj,name,original in reversed(installed):setattr(obj,name,original)
