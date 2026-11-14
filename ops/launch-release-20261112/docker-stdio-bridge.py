"""Local regression transport only: Unix socket to Docker's real dial-stdio.

No HTTP parsing, response rewriting, body logging, TCP listening or daemon setup.
The fixture pins desktop-linux before/after and mounts this private socket only
inside its own systemd root directory. Never a production runtime dependency.
"""
import os
from pathlib import Path
import signal
import socket
import stat
import subprocess
import threading


class Bridge:
    def __init__(self,path):
        self.path=Path(path)
        assert self.path.parent.name.startswith('ido-maintenance-local-') and self.path.parent.parent==Path('/run')
        assert not self.path.exists() and os.geteuid()==0
        self.cli='/mnt/c/Program Files/Docker/Docker/resources/bin/docker.exe'
        assert Path(self.cli).is_file() and stat.S_ISSOCK(Path('/run/WSL/1_interop').stat().st_mode)
        self.server=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        self.server.bind(str(self.path));os.chown(self.path,1000,1000);self.path.chmod(0o600)
        self.inode=self.path.lstat().st_ino
        self.server.listen(16);self.server.settimeout(.2)
        self.stop=threading.Event();self.lock=threading.Lock()
        self.clients={};self.workers=[];self.opened=0;self.closed=0;self.errors=[]
        self.thread=threading.Thread(target=self.accept,daemon=True);self.thread.start()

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
                self.opened+=1;key=self.opened;self.clients[key]=(client,None)
            thread=threading.Thread(target=self.forward,args=(key,client),daemon=True)
            self.workers.append(thread);thread.start()

    def forward(self,key,client):
        process=None
        try:
            env=dict(os.environ,WSL_INTEROP='/run/WSL/1_interop')
            for name in tuple(env):
                if name.upper().startswith('DOCKER_'):env.pop(name)
            process=subprocess.Popen([self.cli,'--context','desktop-linux','system','dial-stdio'],
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=env,start_new_session=True)
            with self.lock:self.clients[key]=(client,process)
            def input_copy():
                try:
                    while True:
                        raw=client.recv(65536)
                        if not raw:break
                        process.stdin.write(raw);process.stdin.flush()
                except (OSError,ValueError):pass  # Peer shutdown is ordinary transport closure.
                finally:
                    try:process.stdin.close()
                    except (OSError,ValueError):pass
            writer=threading.Thread(target=input_copy,daemon=True);writer.start()
            while True:
                raw=os.read(process.stdout.fileno(),65536)
                if not raw:break
                client.sendall(raw)
            try:client.shutdown(socket.SHUT_WR)
            except OSError:pass
            process.wait(timeout=3)
        except (OSError,ValueError,subprocess.SubprocessError):
            # No body or exception message is retained. Real client errors remain
            # visible at the unchanged Docker CLI/owner boundary.
            with self.lock:self.errors.append('BRIDGE_CONNECTION_CLOSED')
        finally:
            try:client.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            client.close()
            if process is not None:
                if process.poll() is None:
                    try:os.killpg(process.pid,signal.SIGKILL)
                    except ProcessLookupError:pass
                    process.wait(timeout=3)
                if process.stdout is not None:process.stdout.close()
            with self.lock:self.clients.pop(key,None);self.closed+=1

    def close(self):
        self.stop.set();self.server.close()
        with self.lock:clients=list(self.clients.values())
        for client,process in clients:
            try:client.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            if process is not None and process.poll() is None:
                try:os.killpg(process.pid,signal.SIGKILL)
                except ProcessLookupError:pass
        self.thread.join(timeout=3)
        for thread in self.workers:thread.join(timeout=5)
        assert not self.thread.is_alive() and not any(thread.is_alive() for thread in self.workers) and not self.clients
        meta=self.path.lstat();assert stat.S_ISSOCK(meta.st_mode) and meta.st_ino==self.inode
        self.path.unlink()
        return dict(connectionsOpened=self.opened,connectionsClosed=self.closed,activeConnections=0,
            fixedErrors=self.errors,bodyLogging=False,responseRewriting=False,tcpListener=False)


if __name__=='__main__':raise SystemExit('Local fixture library only')
