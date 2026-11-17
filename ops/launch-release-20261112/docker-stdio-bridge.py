"""Local-only byte relay to Docker Desktop's fixed Windows named pipe.

One Windows helper serves all connections. No HTTP parsing, response rewriting,
body logging, TCP listener or Docker configuration changes. Not a host dependency.
"""
import os
from pathlib import Path
import socket
import stat
import struct
import subprocess
import threading

HEADER=struct.Struct('!cII')
LIMIT=65536
WINDOWS=r'''
import ctypes,os,struct,sys,threading,msvcrt
from ctypes import wintypes as W
assert sys.platform=='win32'
msvcrt.setmode(0,os.O_BINARY);msvcrt.setmode(1,os.O_BINARY)
H=struct.Struct('!cII');limit=65536;lock=threading.Lock();state_lock=threading.Lock();clients={};threads=[]
k=ctypes.WinDLL('kernel32',use_last_error=True)
k.CreateFileW.argtypes=[W.LPCWSTR,W.DWORD,W.DWORD,W.LPVOID,W.DWORD,W.DWORD,W.HANDLE];k.CreateFileW.restype=W.HANDLE
k.ReadFile.argtypes=[W.HANDLE,W.LPVOID,W.DWORD,ctypes.POINTER(W.DWORD),W.LPVOID];k.ReadFile.restype=W.BOOL
k.WriteFile.argtypes=k.ReadFile.argtypes;k.WriteFile.restype=W.BOOL
k.CloseHandle.argtypes=[W.HANDLE];k.CloseHandle.restype=W.BOOL
k.CancelIoEx.argtypes=[W.HANDLE,W.LPVOID];k.CancelIoEx.restype=W.BOOL
k.FlushFileBuffers.argtypes=[W.HANDLE];k.FlushFileBuffers.restype=W.BOOL
k.GetNamedPipeInfo.argtypes=[W.HANDLE,ctypes.POINTER(W.DWORD),W.LPVOID,W.LPVOID,W.LPVOID];k.GetNamedPipeInfo.restype=W.BOOL
k.CreateEventW.argtypes=[W.LPVOID,W.BOOL,W.BOOL,W.LPCWSTR];k.CreateEventW.restype=W.HANDLE
k.GetOverlappedResult.argtypes=[W.HANDLE,W.LPVOID,ctypes.POINTER(W.DWORD),W.BOOL];k.GetOverlappedResult.restype=W.BOOL
class Overlapped(ctypes.Structure):
 _fields_=[('Internal',ctypes.c_size_t),('InternalHigh',ctypes.c_size_t),('Offset',W.DWORD),('OffsetHigh',W.DWORD),('hEvent',W.HANDLE)]
def transfer(function,h,buf,size):
 event=k.CreateEventW(None,True,False,None);assert event
 operation=Overlapped();operation.hEvent=event;count=W.DWORD()
 try:
  ok=function(h,buf,size,ctypes.byref(count),ctypes.byref(operation))
  if not ok:
   if ctypes.get_last_error()!=997:return None
   if not k.GetOverlappedResult(h,ctypes.byref(operation),ctypes.byref(count),True):return None
  return count.value
 finally:k.CloseHandle(event)
def exact(n):
 out=bytearray()
 while len(out)<n:
  b=os.read(0,n-len(out))
  if not b:raise EOFError()
  out.extend(b)
 return bytes(out)
def send(kind,key,data=b''):
 with lock:
  b=H.pack(kind,key,len(data))+data
  while b:b=b[os.write(1,b):]
def close(key):
 with state_lock:h=clients.pop(key,None)
 if h is not None:k.CancelIoEx(h,None);k.CloseHandle(h)
def read(key,h):
 try:
  while True:
   buf=ctypes.create_string_buffer(limit);n=transfer(k.ReadFile,h,buf,limit)
   if not n:break
   send(b'D',key,buf.raw[:n])
 finally:
  close(key);send(b'X',key)
send(b'R',0)
try:
 while True:
  kind,key,n=H.unpack(exact(H.size));assert n<=limit and key>0
  data=exact(n)
  if kind==b'O':
   assert not data and key not in clients and len(clients)<16
   h=k.CreateFileW(r'\\.\pipe\dockerDesktopLinuxEngine',0xc0000000,0,None,3,0x40000000,None)
   if h==W.HANDLE(-1).value:send(b'E',key);continue
   flags=W.DWORD()
   if not k.GetNamedPipeInfo(h,ctypes.byref(flags),None,None,None) or not flags.value&4:
    k.CloseHandle(h);send(b'E',key);continue
   with state_lock:clients[key]=h
   t=threading.Thread(target=read,args=(key,h),daemon=True);threads.append(t);t.start()
  elif kind==b'D':
   with state_lock:h=clients.get(key)
   if h is None:continue
   buf=ctypes.create_string_buffer(data)
   if transfer(k.WriteFile,h,buf,len(data))!=len(data):close(key);send(b'E',key)
  elif kind==b'X':
   assert not data;close(key)
  elif kind==b'F':
   assert not data
   with state_lock:h=clients.get(key)
   # go-winio message-byte pipes use a zero-byte message for CloseWrite.
   # https://github.com/microsoft/go-winio/blob/main/pipe.go
   if h is not None and (not k.FlushFileBuffers(h) or transfer(k.WriteFile,h,ctypes.create_string_buffer(1),0) is None):
    close(key);send(b'E',key)
  else:raise ValueError('FRAME')
except EOFError:pass
finally:
 for key in tuple(clients):close(key)
 for t in threads:t.join(timeout=.2)
'''


class Bridge:
    def __init__(self,path):
        self.path=Path(path)
        assert self.path.parent.name.startswith('ido-maintenance-local-') and self.path.parent.parent==Path('/run')
        assert not self.path.exists() and os.geteuid()==0
        python='/mnt/c/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
        assert Path(python).is_file() and stat.S_ISSOCK(Path('/run/WSL/1_interop').stat().st_mode)
        env={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')}
        env['WSL_INTEROP']='/run/WSL/1_interop'
        self.process=subprocess.Popen([python,'-I','-B','-c',WINDOWS],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,env=env,start_new_session=True)
        self.stop=threading.Event();self.lock=threading.Lock();self.write_lock=threading.Lock()
        self.clients={};self.workers=[];self.opened=0;self.closed=0;self.errors=[]
        self.ready=threading.Event();self.reader=threading.Thread(target=self.read,daemon=True);self.reader.start()
        if not self.ready.wait(10) or self.process.poll() is not None:
            self.process.kill();self.process.wait(timeout=5);raise ValueError('BRIDGE_HELPER_START')
        self.server=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        self.server.bind(str(self.path));os.chown(self.path,1000,1000);self.path.chmod(0o600)
        self.inode=self.path.lstat().st_ino
        self.server.listen(16);self.server.settimeout(.2)
        self.thread=threading.Thread(target=self.accept,daemon=True);self.thread.start()

    def send(self,kind,key,data=b''):
        assert len(data)<=LIMIT
        with self.write_lock:
            self.process.stdin.write(HEADER.pack(kind,key,len(data))+data);self.process.stdin.flush()

    def read(self):
        def exact(n):
            data=bytearray()
            while len(data)<n:
                raw=os.read(self.process.stdout.fileno(),n-len(data))
                if not raw:raise EOFError()
                data.extend(raw)
            return bytes(data)
        try:
            while True:
                kind,key,n=HEADER.unpack(exact(HEADER.size));assert n<=LIMIT
                raw=exact(n)
                if kind==b'R':
                    assert key==n==0 and not self.ready.is_set();self.ready.set();continue
                assert kind in (b'D',b'X',b'E') and key>0
                with self.lock:client=self.clients.get(key)
                if client is None:continue
                if kind==b'D':
                    try:client.sendall(raw)
                    except OSError:
                        self.send(b'X',key);self.disconnect(key)
                else:
                    assert n==0
                    if kind==b'E':self.errors.append('BRIDGE_PIPE_FAILED')
                    self.disconnect(key)
        except (EOFError,OSError,ValueError,AssertionError):
            if not self.stop.is_set():self.errors.append('BRIDGE_HELPER_CLOSED')
        finally:
            with self.lock:keys=list(self.clients)
            for key in keys:self.disconnect(key)

    def disconnect(self,key):
        with self.lock:
            client=self.clients.pop(key,None)
            if client is not None:self.closed+=1
        if client is not None:
            try:client.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            client.close()

    def accept(self):
        while not self.stop.is_set():
            try:client,_=self.server.accept()
            except socket.timeout:continue
            except OSError:
                if not self.stop.is_set():self.errors.append('BRIDGE_ACCEPT_FAILED')
                return
            with self.lock:
                if len(self.clients)>=16:
                    client.close();self.errors.append('BRIDGE_CONNECTION_LIMIT');continue
                self.opened+=1;key=self.opened;self.clients[key]=client
            t=threading.Thread(target=self.forward,args=(key,client),daemon=True);self.workers.append(t);t.start()

    def forward(self,key,client):
        half_closed=False
        try:
            self.send(b'O',key)
            while True:
                raw=client.recv(LIMIT)
                if not raw:
                    self.send(b'F',key);half_closed=True;break
                self.send(b'D',key,raw)
        except (OSError,ValueError):
            if self.process.poll() is not None and not self.stop.is_set():self.errors.append('BRIDGE_HELPER_CLOSED')
        finally:
            if not half_closed:
                try:self.send(b'X',key)
                except (OSError,ValueError):pass
                self.disconnect(key)

    def close(self):
        self.stop.set();self.server.close()
        with self.lock:keys=list(self.clients)
        for key in keys:self.disconnect(key)
        self.thread.join(timeout=3)
        for t in self.workers:t.join(timeout=3)
        with self.write_lock:self.process.stdin.close()
        try:self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:self.process.kill();self.process.wait(timeout=5);self.errors.append('BRIDGE_HELPER_STOP_TIMEOUT')
        self.reader.join(timeout=3);self.process.stdout.close()
        assert not self.thread.is_alive() and not self.reader.is_alive() and not any(t.is_alive() for t in self.workers) and not self.clients
        meta=self.path.lstat();assert stat.S_ISSOCK(meta.st_mode) and meta.st_ino==self.inode
        self.path.unlink()
        return dict(connectionsOpened=self.opened,connectionsClosed=self.closed,activeConnections=0,
            fixedErrors=self.errors,helperExitCode=self.process.returncode,helperProcesses=1,
            bodyLogging=False,responseRewriting=False,tcpListener=False)


if __name__=='__main__':raise SystemExit('Local fixture library only')
