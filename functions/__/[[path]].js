// Fixed-origin Firebase auth helper proxy. No application authorization here.
// Only the exact opted-in Preview alias; no canonical or other branch access.
import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost} from '../_shared/phase4-host-guard.mjs';
const UPSTREAM='https://duongtrcnhiem-staging.firebaseapp.com';
const PATHS=new Set(['/__/auth/handler','/__/auth/handler.js','/__/auth/iframe','/__/auth/iframe.js','/__/auth/experiments.js','/__/auth/links','/__/auth/links.js','/__/firebase/init.json']);
const noStore={'cache-control':'no-store, max-age=0','x-content-type-options':'nosniff'};
const deny=(status=404)=>new Response(null,{status,headers:noStore});
// Fixed diagnostic categories only: never expose URL, query, credentials,
// upstream body or raw exception messages. No new logging or configuration.
const proxyError=(category,status)=>new Response('Firebase authentication helper unavailable.',{
 status:502,headers:{...noStore,'content-type':'text/plain; charset=utf-8',
 'x-pwa-auth-proxy-error':category,...(status===undefined?{}:{'x-pwa-auth-upstream-status':String(status)})}
});
export async function onRequest({request,env}){
 const url=new URL(request.url);
 if(env?.PHASE4_STAGING_HOSTNAME!==PHASE4_PILOT_PREVIEW_HOST||!isApprovedPhase4StagingHost(request,env))return deny();
 if(!PATHS.has(url.pathname)||url.search.length>16384)return deny();
 const method=request.method;
 if(method!=='GET'&&!(method==='POST'&&url.pathname==='/__/auth/handler'))return deny(405);
 const headers=new Headers();
 const accept=request.headers.get('accept');if(accept)headers.set('accept',accept);
 let body;
 if(method==='POST'){
  const ct=request.headers.get('content-type')||'';
  if(ct.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded')return deny(415);
  const length=request.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>65536))return deny(413);
  if(!request.body)return deny(400);
  const reader=request.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){void reader.cancel().catch(()=>{});return deny(413);}chunks.push(value);}}
  catch{return deny(400);}finally{reader.releaseLock();}
  body=new Uint8Array(size);let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.byteLength;}headers.set('content-type',ct);
 }
 try{
  // Do not forward browser cookies, authorization, Access headers or referrers.
  const target=new URL(url.pathname+url.search,UPSTREAM);
  // Use only the documented no-store cache mode, not a second cf cache override.
  let upstream;
  try{upstream=await fetch(target.toString(),{method,headers,...(method==='POST'?{body}:{}),redirect:'manual',cache:'no-store'});}
  catch{return proxyError('transport');}
  if(upstream.redirected||(upstream.status>=300&&upstream.status<400))return proxyError('upstream-redirect',upstream.status);
  if(!upstream.ok)return proxyError('upstream-status',upstream.status);
  if(upstream.url&&upstream.url!==target.toString())return proxyError('upstream-url');
  if(!upstream.body)return proxyError('empty-body');
  const type=(upstream.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  const expected=url.pathname.endsWith('.js')?['application/javascript','text/javascript','application/x-javascript']:url.pathname.endsWith('.json')?['application/json']:['text/html'];
  if(!expected.includes(type))return proxyError('upstream-content-type');

  const out=new Headers(upstream.headers);
  for(const key of ['set-cookie','set-cookie2','location','content-length','content-encoding','etag','last-modified','expires','surrogate-control','cdn-cache-control','cloudflare-cdn-cache-control'])out.delete(key);
  for(const [key,value] of Object.entries(noStore))out.set(key,value);
  return new Response(upstream.body,{status:upstream.status,headers:out});
 }catch{return proxyError('response');}
}
