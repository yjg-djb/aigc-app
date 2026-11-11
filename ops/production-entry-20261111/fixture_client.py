"""Transport assertions through real TLS nginx; no business success is fabricated."""
import hashlib,http.client,json,socket,ssl,time,sys
from pathlib import Path
BOOTSTRAP='--bootstrap' in sys.argv
context=None if BOOTSTRAP else ssl.create_default_context(cafile='/fixture/ca.pem')
class Connection(http.client.HTTPSConnection):
    def connect(self):
        self.sock=context.wrap_socket(socket.create_connection(('127.0.0.1',443),timeout=70),server_hostname='api.fcztcx.com')
def request(path,method='GET',body=None,headers=None,chunked=False):
    c=Connection('api.fcztcx.com',timeout=70,context=context)
    c.request(method,path,body,headers or {},encode_chunked=chunked)
    r=c.getresponse();data=r.read();h=dict(r.getheaders());status=r.status;c.close();return status,h,data
passed=[]
def check(name,action):
    action();passed.append(name);print('PASS '+name,flush=True)
def probe():
    for _ in range(40):
        try:
            if request('/api/health')[0]==200:return
        except (OSError,ssl.SSLError):pass
        time.sleep(.15)
    raise AssertionError('NGINX_NOT_READY')
def route():
    s,h,b=request('/api/catalog?q=%E6%88%92%E6%8C%87%2B%2F&x=1&x=2')
    v=json.loads(b);assert s==200 and v['path']=='/mobile-candidate/app-api/api/catalog?q=%E6%88%92%E6%8C%87%2B%2F&x=1&x=2'
    assert v['headers']['Host']=='staging.fcztcx.com'
def post():
    body=b'charset=utf-8&sign=a%2Bb%2Fc%3D&trade_status=TRADE_SUCCESS&body=%E7%8E%AF'
    s,h,b=request('/api/payments/provider-events/alipay','POST',body,{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'synthetic-once','Authorization':'Bearer synthetic','X-Real-IP':'203.0.113.88','X-Forwarded-For':'203.0.113.88','Forwarded':'for=203.0.113.88','X-IDO-Agent-Billing':'1'})
    v=json.loads(b);assert s==200 and v['method']=='POST' and v['bodySha256']==hashlib.sha256(body).hexdigest() and v['calls']==1
    assert v['headers']['Authorization']=='Bearer synthetic' and v['headers']['Idempotency-Key']=='synthetic-once'
    assert v['headers']['X-Real-IP']=='127.0.0.1' and 'X-Forwarded-For' not in v['headers'] and 'Forwarded' not in v['headers']
    assert v['headers']['X-IDO-Agent-Billing']=='1' and 'Location' not in h
    s,h,b=request('/api/payments/provider-events/alipay?transport=chunked','POST',iter([body[:11],body[11:]]),{'Content-Type':'application/x-www-form-urlencoded'},chunked=True)
    v=json.loads(b);assert s==200 and v['bodySha256']==hashlib.sha256(body).hexdigest() and v['calls']==1
def methods():
    for method in ('PUT','PATCH','DELETE','OPTIONS'):
        s,_,b=request('/api/transport',method,b'synthetic')
        v=json.loads(b);assert s==200 and v['method']==method and v['bodyBytes']==9
def paths():
    for p in ('/','/manage/','/mobile-candidate/auth/realms/master/','/mobile-candidate/static/a.png','/api/agent-runtime','/api/agent-runtime/api/v1/tasks','/api/a//b','/api//health','/api///health','/api//agent-runtime/api/v1/tasks','/api/a/../b','/api/a/./b','/api/%2e%2e/b','/api/%61','/api/a;b','/api/a%2fb','/api/a\\b'):
        result=request(p);assert result[0] in (400,404),p
        assert result[1].get('Cache-Control')=='no-store',p
    result=request('/api/health',headers={'Host':'other.invalid'});assert result[0]==421 and result[1].get('Cache-Control')=='no-store'
    assert request('/api/health',headers={'Host':'api.fcztcx.com:443'})[0]==200
def private():
    path='/api/ai/private-results/11111111-1111-4111-8111-111111111111/content'
    assert request(path)[0]==403
    s,h,b=request(path,headers={'Authorization':'Bearer synthetic-owner'})
    assert s==200 and len(b)==2*1024*1024 and h['Cache-Control']=='private, no-store' and h['X-AI-Result-Expires-At']=='2099-01-01T00:00:00Z'
    # A previous authorized read must not populate a public cache.
    assert request(path)[0]==403
    assert request(path+'?expired=1',headers={'Authorization':'Bearer synthetic-owner'})[0]==410
def material():
    p='/api/ai/materials/preview'
    s,h,b=request(p,headers={'Range':'bytes=10-19','Authorization':'Bearer synthetic-owner'})
    assert s==206 and b==b'0123456789' and h['Content-Range']=='bytes 10-19/10485760' and h['Cache-Control']=='private, no-store'
    s,h,b=request(p,'HEAD');assert s==200 and b==b'' and h['Content-Length']=='10485760'
    s,h,b=request(p);assert s==200 and len(b)==10485760
    s,h,b=request(p+'?slow=1');assert s==200 and len(b)==10485760
def errors():
    s,h,b=request('/api/transport-error','POST',b'unchanged')
    assert s==503 and json.loads(b)['calls']==1 and h['Retry-After']=='30' and 'Location' not in h
    assert request('/api/cors',headers={'Origin':'https://evil.invalid'})[0]==403
    assert request('/api/cors')[0]==200
    assert request('/api/cors',headers={'Origin':'https://staging.fcztcx.com'})[0]==200
    assert request('/api/transport','POST',b'a'*1048577)[0]==413
    c=http.client.HTTPConnection('127.0.0.1',80,timeout=5);c.request('POST','/api/payments/provider-events/alipay',b'synthetic',{'Host':'api.fcztcx.com'});r=c.getresponse();assert r.status==426 and r.getheader('Location') is None;r.read();c.close()
def plain(path,method='GET',headers=None,body=None):
    c=http.client.HTTPConnection('127.0.0.1',80,timeout=5)
    c.request(method,path,body,headers or {'Host':'api.fcztcx.com'})
    r=c.getresponse();data=r.read();h=dict(r.getheaders());status=r.status;c.close();return status,h,data

def acme(https_available=True):
    token='Synthetic_ChallengeToken_0123456789012345678901'
    path='/.well-known/acme-challenge/'+token
    expected=b'Synthetic-key-authorization.not-a-real-account-key'
    s,h,b=plain(path);assert s==200 and b==expected and h['Content-Type'].startswith('text/plain') and h['Cache-Control']=='no-store'
    s,h,b=plain(path,'HEAD',{'Host':'api.fcztcx.com:80'});assert s==200 and b==b'' and h['Content-Length']==str(len(expected))
    for method in ('POST','PUT','PATCH','DELETE','OPTIONS'):
        s,h,b=plain(path,method,body=b'overwrite-denied');assert s==405 and h.get('Cache-Control')=='no-store',(method,s)
    assert plain(path)[2]==expected
    s,h,b=plain(path,headers={'Host':'other.invalid'});assert s==421 and h.get('Cache-Control')=='no-store'
    assert plain(path,headers={'Host':'api.fcztcx.com:443'})[0]==421
    # Exactly one public file namespace; no listing, arbitrary filenames, symlinks,
    # decoded/normalized path admission or query-string ambiguity.
    for invalid in ('/.well-known/acme-challenge/','/.well-known/acme-challenge/private.pem',
        '/.well-known/acme-challenge/'+token+'?x=1','/.well-known/acme-challenge/%53'+token[1:],
        '/.well-known//acme-challenge/'+token,'/x/../.well-known/acme-challenge/'+token,
        '/.well-known/acme-challenge/../'+token,'/.well-known/acme-challenge/'+token+'%2fsecret',
        '/.well-known/acme-challenge/'+token+'%00','/.well-known/acme-challenge/'+'a'*257,
        '/.well-known/acme-challenge/Linked_ChallengeToken_012345678901234567890123',
        '/.well-known/acme-challenge/Missing_ChallengeToken_01234567890123456789012',
        '/private.pem'):
        s,h,b=plain(invalid);assert s in (400,403,404,426), (invalid,s,b[:100])
        assert b!=expected and b'BEGIN CERTIFICATE' not in b and h.get('Cache-Control')=='no-store',invalid
    if https_available:assert request(path)[0]==404
    s,h,b=plain('/api/health');assert s==426 and 'Location' not in h

if BOOTSTRAP:
    # The first gateway start must not depend on even synthetic TLS material.
    assert not any(Path('/fixture').glob('*.pem'))
    for _ in range(40):
        try:
            if plain('/api/health')[0]==426:break
        except OSError:pass
        time.sleep(.15)
    else:raise AssertionError('BOOTSTRAP_NOT_READY')
    try:
        connection=socket.create_connection(('127.0.0.1',443),timeout=1)
    except ConnectionRefusedError:pass
    else:
        connection.close();raise AssertionError('BOOTSTRAP_EXPOSED_TLS')
    check('bootstrap-no-certificate-no-tls-listener',lambda:None)
    check('http-acme-token-host-method-traversal-symlink',lambda:acme(False))
    print(json.dumps({'checks':passed,'status':'bootstrap-passed','certificateFilesPresent':False,
                      'tls443Listening':False,'businessAcceptance':False}))
    sys.exit(0)

if '--unavailable' in sys.argv:
    for _ in range(20):
        s,h,b=request('/api/health')
        if s==503:break
        time.sleep(.1)
    assert s==503 and json.loads(b)['error']=='API_ENTRY_UNAVAILABLE' and h.get('Cache-Control')=='no-store',(s,h,b[:300])
    print('TLS failure rejected without fallback');sys.exit(0)
probe()
for name,action in [('raw-path-and-query',route),('post-bytes-and-authority',post),('write-methods',methods),('rejected-paths-and-hosts',paths),('private-images-no-cache',private),('materials-range-head-10MiB-36s',material),('errors-cors-size-no-retry-no-redirect',errors),('http-acme-token-host-method-traversal-symlink',acme)]:check(name,action)
print(json.dumps({'checks':passed,'status':'transport-passed','realNginx':True,'realTls':True,'upstream':'synthetic-transport-only','businessAcceptance':False,'paidCalls':0}))
