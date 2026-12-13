// PR134: a bounded, per-action proof transport for the modern Owner panels.
// No global fetch override, token cache, automatic retry or legacy fallback.
import {ownerWorkspaceEnabled,readLockedRole,issueLockedOwnerProof} from './phase12bOwnerWorkspace.mjs';
import {validCustomStudentPassword,validCustomStudentLoginName} from './phase12bOwnerAccountsClient.mjs';
import {validTransferBody,decodeTransferReceipt} from './phase12bOwnerTransferClient.mjs';
const transferPath='/api/auth/admin/preview-owner-nomination';
const bank='/api/phase9/admin/question-bank',exam='/api/phase9/admin/exam-drafts';
const actions=new Map([[bank,new Set(['load','save'])],[exam,new Set(['list','get','create','manage-get','edit','copy','delete','publication-list','publish','publish-configured','withdraw','results-list'])]]);
const demo='/api/auth/admin/demo',unit='/api/auth/admin/unit-accounts';
const roleRoutes=new Map([['/api/auth/admin/preview-invite',new Set(['create','status','cancel','approve'])],['/api/auth/admin/preview-owner-nomination',new Set(['create','status','cancel'])],['/api/auth/admin/preview-observers',new Set(['list','revoke'])]]);
const accountRoutes=new Set([demo,unit]);
const accountActions=new Set(['list','create','create-custom','create-named','rename','reset-managed-password','lock','unlock','reset-password','delete']);
export const ownerAdminEnabled=(host,staging,paused,flag,adminFlag)=>ownerWorkspaceEnabled(host,staging,paused,flag)&&adminFlag==='true';
export const ownerAccountsEnabled=(host,staging,paused,flag,adminFlag,accountsFlag)=>ownerAdminEnabled(host,staging,paused,flag,adminFlag)&&accountsFlag==='true';
export const ownerRolesEnabled=(host,staging,paused,flag,adminFlag,rolesFlag)=>ownerAdminEnabled(host,staging,paused,flag,adminFlag)&&rolesFlag==='true';
export const ownerTransferEnabled=(host,staging,paused,flag,adminFlag,rolesFlag,transferFlag)=>ownerRolesEnabled(host,staging,paused,flag,adminFlag,rolesFlag)&&transferFlag==='true';
/**
 * @param {{enabled:()=>boolean,accountsEnabled?:()=>boolean,rolesEnabled?:()=>boolean,transferEnabled?:()=>boolean,releaseReadsEnabled?:()=>boolean,onTransferOutcome?:(outcome:{status:'recorded'|'unconfirmed',operationId:string,nominationId:string,authorityEpoch?:number})=>void,isCurrent:()=>boolean,getToken:()=>Promise<string>,epoch:number,sessionSignal:AbortSignal,onInvalidate:(reason?:string)=>void,send?:typeof fetch,clock?:()=>number}} options
 * @returns {typeof fetch}
 */
export function createOwnerAdminTransport({enabled,accountsEnabled=()=>false,rolesEnabled=()=>false,transferEnabled=()=>false,releaseReadsEnabled=()=>false,onTransferOutcome=()=>{},isCurrent,getToken,epoch,sessionSignal,onInvalidate,send=globalThis.fetch,clock=()=>Math.floor(Date.now()/1000)}){
 let busy=false,closed=false;
 const invalidate=(reason)=>{if(!closed){closed=true;onInvalidate(reason);}};
 return async (input,init)=>{
  if(closed||!enabled()||!isCurrent()||sessionSignal.aborted||!Number.isSafeInteger(epoch)||epoch<1||epoch>100)throw Error('SESSION_CHANGED');
  const account=typeof input==='string'&&accountRoutes.has(input);
  const roles=typeof input==='string'&&roleRoutes.has(input);
  if(typeof input!=='string'||!(actions.has(input)||account&&accountsEnabled()||roles&&rolesEnabled())||!init||init.method!=='POST'||init.cache!=='no-store'||init.credentials!=='same-origin'||init.redirect!=='error'||typeof init.body!=='string')throw Error('OWNER_ROUTE_DENIED');
  if(new TextEncoder().encode(init.body).length>1048576)throw Error('OWNER_ROUTE_DENIED');
  let body;try{body=JSON.parse(init.body);}catch{throw Error('OWNER_ROUTE_DENIED');}
  const releaseRead=input===exam&&['results-page','results-range','publication-page','publication-get'].includes(body?.action);
  if(releaseRead&&!releaseReadsEnabled())throw Error('OWNER_ROUTE_DENIED');
  const transfer=input===transferPath&&['prepare-transfer','transfer'].includes(body?.action);
  if(transfer&&(!transferEnabled()||!rolesEnabled()||!validTransferBody(body)))throw Error('OWNER_ROUTE_DENIED');
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.hasOwn(body,'proof')||(!transfer&&!releaseRead&&!(account?accountActions:roles?roleRoutes.get(input):actions.get(input)).has(body.action)))throw Error('OWNER_ROUTE_DENIED');
  if(account){
   const keys=Object.keys(body).sort().join(',');
   const validName=input===demo?/^test_hv_[a-f0-9]{12}$/:/^test_unit_[a-f0-9]{12}$/;
   const validVersion=Number.isSafeInteger(body.expectedVersion)&&body.expectedVersion>=(input===demo?0:1)&&body.expectedVersion<2147483647;
   if(body.action==='create-named'){if(input!==demo||!releaseReadsEnabled()||keys!=='action,loginName,password'||!validCustomStudentLoginName(body.loginName)||!validCustomStudentPassword(body.password))throw Error('OWNER_ROUTE_DENIED');}
   else if(body.action==='reset-managed-password'){if(input!==demo||!releaseReadsEnabled()||keys!=='action,expectedVersion,password,username'||typeof body.username!=='string'||!validName.test(body.username)||!validVersion||!validCustomStudentPassword(body.password))throw Error('OWNER_ROUTE_DENIED');}
   else if(body.action==='rename'){if(input!==demo||!releaseReadsEnabled()||keys!=='action,expectedVersion,loginName,username'||!validName.test(body.username)||!validVersion||!validCustomStudentLoginName(body.loginName))throw Error('OWNER_ROUTE_DENIED');}
   else if(body.action==='create-custom'){if(input!==demo||!releaseReadsEnabled()||keys!=='action,password'||!validCustomStudentPassword(body.password))throw Error('OWNER_ROUTE_DENIED');}
   else if(['list','create'].includes(body.action)?keys!=='action':keys!=='action,expectedVersion,username'||typeof body.username!=='string'||!validName.test(body.username)||!validVersion)throw Error('OWNER_ROUTE_DENIED');
  }
  if(roles&&!transfer){
   const keys=Object.keys(body).sort().join(',');
   const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
   const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
   const signed=x=>typeof x==='string'&&x.length<=2048&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(x);
   const valid=body.action==='create'?keys==='action,email'&&typeof body.email==='string'&&body.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email):
    body.action==='list'?keys==='action,afterUid'&&(body.afterUid===''||uid(body.afterUid)):
    body.action==='revoke'?keys==='action,expectedGrantedAt,uid'&&uid(body.uid)&&Number.isSafeInteger(body.expectedGrantedAt)&&body.expectedGrantedAt>0:
    body.action==='approve'?keys==='action,consent,inviteId'&&id(body.inviteId)&&signed(body.consent):
    input.endsWith('/preview-invite')?keys==='action,inviteId'&&id(body.inviteId):keys==='action,nominationId'&&id(body.nominationId);
   if(!valid)throw Error('OWNER_ROUTE_DENIED');
  }
  const headers=new Headers(init.headers);
  if(headers.get('content-type')!=='application/json'||[...headers.keys()].some(k=>!['content-type','authorization'].includes(k)))throw Error('OWNER_ROUTE_DENIED');
  if(busy)throw Error('OWNER_OPERATION_BUSY');
  if(init.signal?.aborted)throw Error('SESSION_CHANGED');
  busy=true;
  const ac=new AbortController(),abort=()=>ac.abort();
  sessionSignal.addEventListener('abort',abort,{once:true});init.signal?.addEventListener('abort',abort,{once:true});
  const check=()=>{if(closed||!enabled()||account&&!accountsEnabled()||roles&&!rolesEnabled()||transfer&&!transferEnabled()||releaseRead&&!releaseReadsEnabled()||!isCurrent()||sessionSignal.aborted||init.signal?.aborted||ac.signal.aborted)throw Error('SESSION_CHANGED');};
  let dispatched=false,stage='TOKEN';
  const recoverList=releaseReadsEnabled()&&input===demo&&body.action==='list';
  // The canonical directory read may fail transiently. Never return its data
  // after a failed verification. Retain the shell only after a NEW verified role
  // confirms the same epoch; a subsequent click must obtain a fresh proof.
  let recheckRole;
  const isCommit=transfer&&body.action==='transfer';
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
   recheckRole=role;
   stage='ROLE';await role();
   stage='PROOF';const proof=await issueLockedOwnerProof(call,epoch,clock);
   check();if(clock()>=proof.expiresAt)throw Error('SESSION_CHANGED');
   // Exactly one business dispatch. Do not retry even if the response is lost.
   if(isCommit)dispatched=true;
   stage='DIRECTORY';let response=await post(input,{...body,proof:proof.proof});
   if(isCommit){
    // Success necessarily invalidates the old checkpoint; no final old-role
    // probe, no retry, no grant, no automatic checkpoint update.
    if(response.status!==200)throw Error('TRANSFER_UNCONFIRMED');
    const raw=await response.text();check();
    if(raw.length>4096)throw Error('TRANSFER_UNCONFIRMED');
    const receipt=decodeTransferReceipt(JSON.parse(raw),body,epoch);
    dispatched=false;
    invalidate();
    onTransferOutcome({status:'recorded',...receipt});
    return new Response(JSON.stringify({receiptRecorded:true,authorityGranted:false,checkpointUpdateRequired:true}),{status:200,headers:{'content-type':'application/json'}});
   }
   if(response.status===401||response.status===403||response.status>=500)throw Error('ADMIN_AUTH_REQUIRED');
   if(account||roles){
    // Credential replies are bounded and consumed before the final role check.
    // Never deliver a partially read receipt or one received after session expiry.
    const raw=await response.text();check();
    if(new TextEncoder().encode(raw).length>65536)throw Error('BAD_RESPONSE');
    response=new Response(raw,{status:response.status,headers:{'content-type':'application/json'}});
   }
   stage='FINAL_ROLE';await role();check();
   if(clock()>=proof.expiresAt)throw Error('SESSION_CHANGED');
   return response;
  }catch(error){
   if(recoverList&&recheckRole&&['PROOF','DIRECTORY'].includes(stage)){
    let confirmed=false;
    try{check();await recheckRole();check();confirmed=true;}catch{/* Fail closed when role cannot be confirmed. */}
    if(confirmed)throw Error('OWNER_LIST_RETRY_'+stage);
   }
   invalidate(recoverList?'OWNER_LIST_'+stage:undefined);
   if(dispatched)onTransferOutcome({status:'unconfirmed',operationId:body.operationId,nominationId:body.nominationId});throw error;
  }
  finally{busy=false;sessionSignal.removeEventListener('abort',abort);init.signal?.removeEventListener('abort',abort);}
 };
}
