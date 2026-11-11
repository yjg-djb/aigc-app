"""Synthetic transport target. Not the business API, Agent or payment provider."""
import hashlib,json,ssl,time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from collections import Counter
counts=Counter()
class Handler(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def log_message(self,*args):pass
    def do_GET(self):self.respond()
    def do_POST(self):self.respond()
    def do_PUT(self):self.respond()
    def do_DELETE(self):self.respond()
    def do_PATCH(self):self.respond()
    def do_OPTIONS(self):self.respond()
    def do_HEAD(self):self.respond()
    def respond(self):
        counts[(self.command,self.path)]+=1
        if self.headers.get('Transfer-Encoding')=='chunked':
            parts=[]
            while True:
                size=int(self.rfile.readline().strip().split(b';')[0],16)
                if not size:self.rfile.readline();break
                parts.append(self.rfile.read(size));self.rfile.read(2)
            body=b''.join(parts)
        else:body=self.rfile.read(int(self.headers.get('Content-Length',0)))
        status=200;headers={"Cache-Control":"no-store"}
        if 'private-results/' in self.path:
            if self.headers.get('Authorization')!='Bearer synthetic-owner':status=403;data=b'forbidden'
            elif '?expired=1' in self.path:status=410;data=b'expired'
            else:
                data=b'p'*(2*1024*1024);headers.update({'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-AI-Result-Expires-At':'2099-01-01T00:00:00Z'})
        elif '/materials/preview' in self.path:
            if '?slow=1' in self.path:time.sleep(36)
            data=b'0123456789'*1024*1024
            headers.update({'Content-Type':'video/mp4','Cache-Control':'private, no-store','Accept-Ranges':'bytes'})
            if self.headers.get('Range')=='bytes=10-19':
                headers['Content-Range']='bytes 10-19/'+str(len(data));data=data[10:20];status=206
        elif self.path.endswith('/transport-error'):
            status=503;data=json.dumps({'calls':counts[(self.command,self.path)]}).encode();headers['Retry-After']='30'
        elif self.path.endswith('/cors') and self.headers.get('Origin') not in (None,'https://staging.fcztcx.com'):
            status=403;data=b'CORS_ORIGIN_DENIED'
        else:
            data=json.dumps({'path':self.path,'method':self.command,'headers':dict(self.headers),'bodySha256':hashlib.sha256(body).hexdigest(),'bodyBytes':len(body),'calls':counts[(self.command,self.path)]}).encode()
        self.send_response(status)
        for k,v in headers.items():self.send_header(k,v)
        self.send_header('Content-Length',str(len(data)));self.end_headers()
        if self.command!='HEAD':self.wfile.write(data)
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain('/fixture/upstream.pem','/fixture/upstream-key.pem')
wrong_host=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);wrong_host.load_cert_chain('/fixture/public.pem','/fixture/public-key.pem')
wrong_ca=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);wrong_ca.load_cert_chain('/fixture/untrusted.pem','/fixture/untrusted-key.pem')
def sni(connection,name,ctx):
    if name!='staging.fcztcx.com':raise ssl.SSLError('SNI_INVALID')
    if Path('/fixture/wrong-host').exists():connection.context=wrong_host
    if Path('/fixture/wrong-ca').exists():connection.context=wrong_ca
context.sni_callback=sni
server=ThreadingHTTPServer(('127.0.0.1',18443),Handler)
server.socket=context.wrap_socket(server.socket,server_side=True)
server.serve_forever()
