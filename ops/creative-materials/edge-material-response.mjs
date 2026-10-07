/** Stream only authorized material byte responses; ordinary routes retain their existing limits. */
import { Transform as MaterialTransform } from 'node:stream';
import { pipeline as materialPipeline } from 'node:stream/promises';
export function materialByteRead(route, method) {
  return route.service === 'api' && ['GET','HEAD'].includes(method)
    && /^\/api\/ai\/materials\/(?:[a-f0-9-]{36}\/public|preview)$/u.test(route.path.split('?',1)[0]);
}
export function materialRequestPolicy(route, method) {
  const transfer = route.service === 'api' && method === 'POST'
    && /^\/api\/ai\/materials\/(?:uploads|[a-f0-9-]{36}\/complete|works\/[a-f0-9-]{36})$/u.test(route.path);
  return materialByteRead(route,method) || transfer ? {maxBytes:1048576,timeoutMs:60000} : null;
}
export function materialResponseHeaders(upstream, method) {
  const headers={...upstream.headers};
  const size=Number(headers['content-length']);
  if (!/^[0-9]+$/u.test(String(headers['content-length']??'')) || !Number.isSafeInteger(size) || size<0 || size>52428800
    || !['image/jpeg','image/png','image/webp','video/mp4','video/quicktime'].includes(headers['content-type'])
    || headers['content-encoding'] && headers['content-encoding']!=='identity') throw Error('MATERIAL_EDGE_RESPONSE_INVALID');
  if(upstream.statusCode===206){
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/u.exec(String(headers['content-range']??''));
    if(!range || Number(range[2])-Number(range[1])+1!==size || Number(range[1])>Number(range[2])
      || Number(range[2])>=Number(range[3]) || Number(range[3])>52428800)throw Error('MATERIAL_EDGE_RANGE_INVALID');
  }else if(upstream.statusCode!==200 || headers['content-range']!==undefined)throw Error('MATERIAL_EDGE_STATUS_INVALID');
  const hop=String(headers.connection??'').toLowerCase().split(',').map(v=>v.trim());
  for(const name of [...hop,'connection','keep-alive','transfer-encoding','trailer','upgrade'])delete headers[name];
  headers['cache-control']='private, no-store';
  headers['content-length']=String(size);
  return {headers,bodyBytes:method==='HEAD'?0:size};
}
export async function streamMaterialResponse(upstream, downstream, method) {
  const {headers,bodyBytes}=materialResponseHeaders(upstream,method);
  let received=0;
  const counter=new MaterialTransform({transform(chunk,encoding,done){
    received+=chunk.length;
    if(received>bodyBytes)done(Error('MATERIAL_EDGE_RESPONSE_LIMIT'));else done(null,chunk);
  },flush(done){done(received===bodyBytes?undefined:Error('MATERIAL_EDGE_RESPONSE_TRUNCATED'));}});
  downstream.writeHead(upstream.statusCode,headers);
  await materialPipeline(upstream,counter,downstream);
}
