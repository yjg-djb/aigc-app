"""Original reviewed route assertions over the selected owner's real TLS edge."""
import ast
import http.client
import json
import re
import socket
import time
import types

import maintenance_backup as B

ROUTES=('checkout_health','account_deletion_health','unified_route_health','material_edge_health',
    'recommendation_health','management_domain_health','mainline_route_health','customization_health',
    'photo_route_health','viewing_history_health','crowdfunding_health','model_card_edge_health')
HOST='staging.fcztcx.com'


def require(ok,code):B.require(ok,'RELEASE_HTTP_'+code)


class Acceptance:
    def __init__(self,owner,source,pin):
        require(type(source) is bytes and B.sha(source)==pin,'SOURCE_PIN')
        self.owner=owner;self.observations=[];self.used=False
        self.last_health_check=None
        tree=ast.parse(source)
        factories=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='host_class']
        require(len(factories)==1,'FACTORY')
        classes=[n for n in factories[0].body if isinstance(n,ast.ClassDef)]
        require(len(classes)==1,'CLASS')
        selected=[n for n in classes[0].body if isinstance(n,ast.FunctionDef) and n.name in ROUTES]
        require(len(selected)==len(ROUTES) and {n.name for n in selected}==set(ROUTES),'METHOD_SET')
        namespace=dict(require=B.require,json=json,re=re,D=types.SimpleNamespace(canonical=B.canonical),
            CAPABILITIES=dict(contract='commerce-checkout-v2',direct=True,cart=True,submissionIntents=True))
        # Execute only the twelve reviewed methods, never the old deployment CLI.
        exec(compile(ast.Module(body=selected,type_ignores=[]),'sealed-release-route-methods','exec'),namespace)
        self.methods={name:namespace[name] for name in ROUTES}

    def request(self,method,path,headers=None,limit=65536):
        require(method in ('GET','POST') and type(path) is str and path.startswith('/api/')
            and '\r' not in path and '\n' not in path and type(limit) is int and 0<limit<=65536,'REQUEST')
        require(headers is None or type(headers) is dict,'HEADERS')
        headers={} if headers is None else headers
        require(all(type(k) is str and re.fullmatch('[A-Za-z0-9-]+',k) and type(v) is str
            and '\r' not in v and '\n' not in v and k.lower() not in
            ('host','connection','content-length','transfer-encoding','accept-encoding') for k,v in headers.items()),'HEADERS')
        self.owner.external_guard('run');self.owner.inputs.recheck()
        deadline=time.monotonic()+5;raw=connection=response=None
        try:
            raw=socket.create_connection(('127.0.0.1',18443),timeout=5)
            raw.settimeout(max(.001,deadline-time.monotonic()))
            connection=self.owner.health.context.wrap_socket(raw,server_hostname=HOST)
            require(B.sha(connection.getpeercert(binary_form=True))==self.owner.health.leaf,'TLS_LEAF')
            connection.settimeout(max(.001,deadline-time.monotonic()))
            entries={'Host':HOST,'Connection':'close','Accept-Encoding':'identity',**headers}
            if method=='POST':entries['Content-Length']='0'
            connection.sendall((method+' /mobile-candidate/app-api'+path+' HTTP/1.1\r\n'
                +''.join(k+': '+v+'\r\n' for k,v in entries.items())+'\r\n').encode('ascii'))
            health=self.owner._promotion_modules()['linux-health']
            wrapped=health.ResponseSocket(connection,deadline)
            response=http.client.HTTPResponse(wrapped,method=method);response.begin();wrapped.reader.headers=False
            require(not response.headers.defects,'HEADER_PARSE')
            for name in ('content-length','transfer-encoding','cache-control'):
                require(len(response.headers.get_all(name,[]))<=1,'DUPLICATE_HEADER')
            require(not (response.getheader('content-length') is not None and response.getheader('transfer-encoding') is not None),'AMBIGUOUS_BODY')
            require(response.getheader('transfer-encoding','chunked').lower()=='chunked','TRANSFER_ENCODING')
            length=response.getheader('content-length')
            require(length is None or re.fullmatch('0|[1-9][0-9]{0,5}',length) and int(length)<=limit,'BODY_LIMIT')
            body=response.read(limit+1);require(len(body)<=limit,'BODY_LIMIT')
            self.observations.append(dict(method=method,path=path,headers=headers,status=response.status,bodySha256=B.sha(body)))
            self.owner.external_guard('run')
            return response.status,body,response.getheader('cache-control')
        except (OSError,http.client.HTTPException) as error:
            self.observations.append(dict(method=method,path=path,transportFailure=type(error).__name__))
            raise ValueError('RELEASE_HTTP_TRANSPORT_FAILED') from None
        finally:
            if response is not None:response.close()
            if connection is not None:connection.close()
            elif raw is not None:raw.close()

    def verified_progress(self):
        # A route group has passed its business assertions. Only a fresh,
        # successful owner health check may notify the existing watchdog.
        if time.monotonic() - self.last_health_check >= 45:
            self.owner.check()
            self.last_health_check = time.monotonic()

    def run(self):
        require(not self.used,'ALREADY_ATTEMPTED');self.used=True
        require(self.owner.gate.verify() is True,'ADMISSION_CLOSED')
        release=self.owner.plan['compose']['services']['api']['environment']['APP_RELEASE_SHA']
        host=types.SimpleNamespace(runtimes={'after':{'manifest':{'apiSourceCommit':release}}})
        host.https=lambda *a,**k:self.request(*a,**k)[:2]
        host.https_cache=lambda *a,**k:(lambda v:(v[0],v[2]))(self.request(*a,**k))
        done=[]
        self.last_health_check=time.monotonic()
        for name in ROUTES:
            types.MethodType(self.methods[name],host)()
            done.append(name)
            self.verified_progress()
        for family in ('wearable','vehicle-product'):
            paths=[(f'/api/ai/{family}/sources/{kind}/00000000-0000-4000-8000-000000000000/content',401)
                for kind in ('work','favorite','cart')]
            paths += [(f'/api/ai/{family}/source-media/content',401),
                (f'/api/ai/{family}/source-media/content?access_token='+('A'*43),404)]
            for path,expected in paths:
                status,_,cache=self.request('GET',path)
                require(status==expected and cache=='private, no-store','PRIVATE_IMAGE_ACCEPTANCE_FAILED')
                self.verified_progress()
        status,body,_=self.request('GET','/api/agent-runtime/api/v1/mobile-contract/manifest');v=json.loads(body)
        require(status==200 and v['managed_service_admission']=={'mode':'internal-test'}
            and v['real_user_traffic_allowed'] is False,'INTERNAL_ADMISSION_CHANGED')
        for route,version in (('wearable-display','wearable_display_v1'),('vehicle-catalog-film','vehicle_catalog_film_v1')):
            status,body,_=self.request('GET','/api/agent-runtime/api/v1/mobile-contract/'+route)
            require(status==200 and json.loads(body)==dict(version=version,available=True),'AGENT_CAPABILITY_CHANGED')
            self.verified_progress()
        self.owner.external_guard('run')
        return dict(status='all-required-routes-verified',originalGroups=done,http=self.observations,
            privateImagesChecked=10,internalTestAdmissionRetained=True)
