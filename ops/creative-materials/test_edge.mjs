import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Readable,Writable} from 'node:stream';
import {materialByteRead,materialRequestPolicy,materialResponseHeaders,streamMaterialResponse} from './edge-material-response.mjs';
const reply=(size=2097152,statusCode=200,extra={})=>({statusCode,headers:{'content-length':String(size),'content-type':'video/mp4',...extra}});
function sink(){let count=0;const out=new Writable({write(b,_e,next){count+=b.length;next();}});out.writeHead=(status,headers)=>{out.status=status;out.headers=headers;};out.count=()=>count;return out;}
test('stream 8 MiB with backpressure instead of the generic 1 MiB buffer',async()=>{
 const upstream=Object.assign(Readable.from((function*(){for(let i=0;i<128;i++)yield Buffer.alloc(65536);})()),reply(8388608));
 const downstream=sink();await streamMaterialResponse(upstream,downstream,'GET');assert.equal(downstream.count(),8388608);assert.equal(downstream.headers['cache-control'],'private, no-store');
});
test('HEAD preserves original Content-Length and has no body',async()=>{
 const downstream=sink();await streamMaterialResponse(Object.assign(Readable.from([]),reply()),downstream,'HEAD');
 assert.equal(downstream.headers['content-length'],'2097152');assert.equal(downstream.count(),0);
});
test('range preserves partial length, total and status',async()=>{
 const downstream=sink();await streamMaterialResponse(Object.assign(Readable.from([Buffer.alloc(1024)]),reply(1024,206,{'content-range':'bytes 1024-2047/2097152'})),downstream,'GET');
 assert.equal(downstream.status,206);assert.equal(downstream.headers['content-range'],'bytes 1024-2047/2097152');
});
test('scope excludes writes, metadata, unrelated media and other upstreams',()=>{
 for(const path of ['/api/ai/materials/preview?token=abc','/api/ai/materials/00000000-0000-4000-8000-000000000000/public'])for(const method of ['GET','HEAD'])assert.equal(materialByteRead({service:'api',path},method),true);
 for(const path of ['/api/health','/api/ai/materials/ip','/api/ai/materials/uploads','/api/ai/materials/preview/extra'])assert.equal(materialByteRead({service:'api',path},'GET'),false);
 assert.equal(materialByteRead({service:'api',path:'/api/ai/materials/preview'},'POST'),false);
 assert.equal(materialByteRead({service:'identity',path:'/api/ai/materials/preview'},'GET'),false);
});
test('rejects invalid sizes, mime, encoding and inconsistent ranges before sending headers',()=>{
 for(const item of [reply(52428801),reply(-1),reply(3,200,{'content-type':'text/html'}),reply(3,200,{'content-encoding':'gzip'}),reply(3,206,{'content-range':'bytes 1-4/9'}),reply(3,206,{'content-range':'bytes 7-9/9'}),reply(3,200,{'content-range':'bytes 0-2/9'})])assert.throws(()=>materialResponseHeaders(item,'GET'));
});
test('truncated and overflowing bodies reject and destroy destination',async()=>{
 for(const size of [3,5]){const downstream=sink();await assert.rejects(streamMaterialResponse(Object.assign(Readable.from([Buffer.alloc(size)]),reply(4)),downstream,'GET'));assert.equal(downstream.destroyed,true);}
});
test('client disconnection aborts reading upstream',async()=>{
 const upstream=Object.assign(Readable.from((async function*(){for(let i=0;i<20;i++)yield Buffer.alloc(1024);})()),reply(20480));
 const downstream=sink();downstream._write=(_b,_e,done)=>done(Error('client disconnected'));
 await assert.rejects(streamMaterialResponse(upstream,downstream,'GET'));assert.equal(upstream.destroyed,true);
});

test('upload verification/import timeouts align with the 60 second mobile request',()=>{
 for(const path of ['/api/ai/materials/uploads','/api/ai/materials/00000000-0000-4000-8000-000000000000/complete','/api/ai/materials/works/00000000-0000-4000-8000-000000000000'])assert.deepEqual(materialRequestPolicy({service:'api',path},'POST'),{maxBytes:1048576,timeoutMs:60000});
 for(const path of ['/api/commerce/checkout','/api/ai/materials/uploads?extra=1','/api/ai/materials/works'])assert.equal(materialRequestPolicy({service:'api',path},'POST'),null);
});
