// PR134: a bounded, per-action proof transport for the modern Owner panels.
// No global fetch override, token cache, automatic retry or legacy fallback.
import {ownerWorkspaceEnabled,readLockedRole,issueLockedOwnerProof} from './phase12bOwnerWorkspace.mjs';
const bank='/api/phase9/admin/question-bank',exam='/api/phase9/admin/exam-drafts';
const actions=new Map([[bank,new Set(['load','save'])],[exam,new Set(['list','get','create','manage-get','edit','copy','delete','publication-list','publish','publish-configured','withdraw','results-list'])]]);
export const ownerAdminEnabled=(host,staging,paused,flag,adminFlag)=>ownerWorkspaceEnabled(host,staging,paused,flag)&&adminFlag==='true';
/**
 * @param {{enabled:()=>boolean,isCurrent:()=>boolean,getToken:()=>Promise<string>,epoch:number,sessionSignal:AbortSignal,onInvalidate:()=>void,send?:typeof fetch,clock?:()=>number}} options
 * @returns {typeof fetch}
 */
export function createOwnerAdminTransport({enabled,isCurrent,getToken,epoch,sessionSignal,onInvalidate,send=globalThis.fetch,clock=()=>Math.floor(Date.now()/1000)}){
 let busy=false,closed=false;
 const invalidate=()=>{if(!closed){closed=true;onInvalidate();}};
 return async (input,init)=>{
  if(closed||!enabled()||!isCurrent()||sessionSignal.aborted||!Number.isSafeInteger(epoch)||epoch<1||epoch>100)throw Error('SESSION_CHANGED');
  if(typeof input!=='string'||!actions.has(input)||!init||init.method!=='POST'||init.cache!=='no-store'||init.credentials!=='same-origin'||init.redirect!=='error'||typeof init.body!=='string')throw Error('OWNER_ROUTE_DENIED');
  if(new TextEncoder().encode(init.body).length>1048576)throw Error('OWNER_ROUTE_DENIED');
  let body;try{body=JSON.parse(init.body);}catch{throw Error('OWNER_ROUTE_DENIED');}
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.hasOwn(body,'proof')||!actions.get(input).has(body.action))throw Error('OWNER_ROUTE_DENIED');
  const headers=new Headers(init.headers);
  if(headers.get('content-type')!=='application/json'||[...headers.keys()].some(k=>!['content-type','authorization'].includes(k)))throw Error('OWNER_ROUTE_DENIED');
  if(busy)throw Error('OWNER_OPERATION_BUSY');
  if(init.signal?.aborted)throw Error('SESSION_CHANGED');
  busy=true;
  const ac=new AbortController(),abort=()=>ac.abort();
  sessionSignal.addEventListener('abort',abort,{once:true});init.signal?.addEventListener('abort',abort,{once:true});
  const check=()=>{if(closed||!enabled()||!isCurrent()||sessionSignal.aborted||init.signal?.aborted||ac.signal.aborted)throw Error('SESSION_CHANGED');};
  try{
   check();const token=await getToken();check();
   if(typeof token!=='string'||!token||token.length>8192||headers.get('authorization')!=='Bearer '+token)throw Error('SESSION_CHANGED');
   const post=async(path,payload)=>{
    check();const r=await send(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(payload),cache:'no-store',credentials:'same-origin',redirect:'error',signal:ac.signal});
    check();
    if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('BAD_RESPONSE');
    return r;
   };
   const call=async(path,payload)=>{
    const r=await post(path,payload);if(!r.ok)throw Error('ADMIN_AUTH_REQUIRED');
    const raw=await r.text();check();if(raw.length>4096)throw Error('BAD_RESPONSE');return JSON.parse(raw);
   };
   const role=async()=>{
    const r=await readLockedRole(call);if(r.role!=='owner'||r.authorityEpoch!==epoch)throw Error('SESSION_CHANGED');
   };
   await role();
   const proof=await issueLockedOwnerProof(call,epoch,clock);
   check();if(clock()>=proof.expiresAt)throw Error('SESSION_CHANGED');
   // Exactly one business dispatch. Do not retry even if the response is lost.
   const response=await post(input,{...body,proof:proof.proof});
   if(response.status===401||response.status===403||response.status>=500)throw Error('ADMIN_AUTH_REQUIRED');
   await role();check();
   if(clock()>=proof.expiresAt)throw Error('SESSION_CHANGED');
   return response;
  }catch(error){invalidate();throw error;}
  finally{busy=false;sessionSignal.removeEventListener('abort',abort);init.signal?.removeEventListener('abort',abort);}
 };
}
