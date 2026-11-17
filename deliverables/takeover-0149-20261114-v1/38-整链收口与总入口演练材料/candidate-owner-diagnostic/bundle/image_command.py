"""Bounded foreground Docker client. Client failure never proves daemon rollback."""
import os,queue,subprocess,threading,time

class Command:
 def __init__(self,prefix,env):self.prefix=tuple(prefix);self.env=dict(env)
 def __call__(self,args,*,input_file=None,seconds=30,limit=1024*1024,log=None):
  output=bytearray();pending=queue.Queue(maxsize=8);cancel=threading.Event();process=None;thread=None
  source=open(input_file,'rb') if input_file else None
  target=open(log,'xb') if log else None
  try:
   process=subprocess.Popen([*self.prefix,*args],stdin=source or subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=self.env,shell=False)
   def read():
    try:
     while not cancel.is_set():
      part=process.stdout.read(65536)
      while not cancel.is_set():
       try:pending.put(part,timeout=.05);break
       except queue.Full:pass
      if not part:break
    except BaseException as e:
     while not cancel.is_set():
      try:pending.put(e,timeout=.05);break
      except queue.Full:pass
   thread=threading.Thread(target=read,daemon=True);thread.start();deadline=time.monotonic()+seconds
   while True:
    if time.monotonic()>deadline:raise ValueError('APIIMAGE_COMMAND_TIMEOUT')
    try:part=pending.get(timeout=min(.05,max(.001,deadline-time.monotonic())))
    except queue.Empty:continue
    if isinstance(part,BaseException):raise ValueError('APIIMAGE_COMMAND_READ') from part
    if not part:break
    if len(output)+len(part)>limit:raise ValueError('APIIMAGE_COMMAND_OUTPUT_LIMIT')
    output.extend(part)
    if target:target.write(part)
   code=process.wait(timeout=max(.001,deadline-time.monotonic()))
   if code!=0:raise ValueError('APIIMAGE_COMMAND_EXIT_'+str(code).replace('-','NEG'))
   return bytes(output)
  finally:
   cancel.set()
   if process:
    if process.poll() is None:process.kill()
    process.wait(timeout=10)
   if thread:thread.join(timeout=5)
   if process and (not thread or not thread.is_alive()):process.stdout.close()
   if source:source.close()
   if target:target.flush();os.fsync(target.fileno());target.close()
   if thread and thread.is_alive():raise ValueError('APIIMAGE_COMMAND_READER_ALIVE')
