"""Test-only aggregate timings. No argument, result or exception text is saved."""
import threading,time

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
