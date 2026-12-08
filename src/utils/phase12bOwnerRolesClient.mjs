// PR136: strictly separate Owner operations from candidate consent.
import {ownerWorkspaceEnabled} from './phase12bOwnerWorkspace.mjs';
const paths={invite:'/api/auth/admin/preview-invite',nomination:'/api/auth/admin/preview-owner-nomination',observer:'/api/auth/admin/preview-observers'};
const modes={invite:'preview-owner-invite-tenure-pilot',nomination:'preview-owner-nomination-tenure-pilot',observer:'preview-google-observer-management'};
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
export const validRoleId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
export const validRoleUid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
export const validRoleEmail=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
export const validConsent=x=>typeof x==='string'&&x.length<=2048&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const epoch=x=>pos(x)&&x<=100;
const code=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const tenure=x=>exact(x,'changedAt,epoch,ownerUid')&&validRoleUid(x.ownerUid)&&epoch(x.epoch)&&pos(x.changedAt);
const fail=()=>{throw Error('BAD_RESPONSE');};
/** @typedef {'invite'|'nomination'} InviteKind */
/** @typedef {InviteKind|'observer'} RoleKind */
/** @typedef {{kind:InviteKind,id:string,code:string,tenure:{ownerUid:string,epoch:number,changedAt:number}}} CandidatePackage */
export const candidateConsentEnabled=(host,staging,paused,flag,rolesFlag)=>ownerWorkspaceEnabled(host,staging,paused,flag)&&rolesFlag==='true';
export function parseCandidatePackage(raw){
 if(typeof raw!=='string'||raw.length>1024)return fail();
 let d;try{d=JSON.parse(raw);}catch{return fail();}
 if(!exact(d,'code,id,kind,tenure')||!['invite','nomination'].includes(d.kind)||!validRoleId(d.id)||!code(d.code)||!tenure(d.tenure))return fail();
 return d;
}
/** @param {InviteKind} kind @param {any} d @param {number} expectedEpoch @param {string} ownerUid @returns {CandidatePackage} */
export function decodeRoleCreated(kind,d,expectedEpoch,ownerUid){
 const k=kind==='invite'?'inviteId':'nominationId';
 if(!exact(d,kind==='invite'?'authorityGranted,code,inviteId,mode,state,tenure,ttlSeconds':'authorityGranted,code,mode,nominationId,state,tenure,ttlSeconds')||d.mode!==modes[kind]||d.authorityGranted!==false||d.state!=='pending'||d.ttlSeconds!==1800||!validRoleId(d[k])||!code(d.code)||!tenure(d.tenure)||d.tenure.epoch!==expectedEpoch||d.tenure.ownerUid!==ownerUid)return fail();
 return {kind,id:d[k],code:d.code,tenure:d.tenure};
}
/** @param {InviteKind} kind @param {string} id @param {any} d */
export function decodeRoleStatus(kind,id,d){
 const isInvite=kind==='invite';
 if(!exact(d,isInvite?'candidateUid,expired,expiresAt,inviteId,mode,state':'acceptedAt,authorityGranted,candidateUid,expired,expiresAt,mode,nominationId,state')||
  d.mode!==(isInvite?'preview-google-observer-invite':modes.nomination)||(!isInvite&&d.authorityGranted!==false)||d[isInvite?'inviteId':'nominationId']!==id||
  !(isInvite?['pending','accepted','approved','cancelled']:['pending','accepted','cancelled']).includes(d.state)||typeof d.expired!=='boolean'||!pos(d.expiresAt)||
  !(d.candidateUid===null||validRoleUid(d.candidateUid))||(d.state==='pending'&&d.candidateUid!==null)||(['accepted','approved'].includes(d.state)&&d.candidateUid===null)||
  (!isInvite&&(!(d.acceptedAt===null||pos(d.acceptedAt)&&d.acceptedAt<d.expiresAt)||(d.candidateUid===null)!==(d.acceptedAt===null))))return fail();
 return {id,state:String(d.state),expired:d.expired,expiresAt:d.expiresAt};
}
/** @typedef {{uid:string,active:boolean,grantedAt:number}} ObserverRow */
export function decodeObserverList(d,afterUid=''){
 if(!exact(d,'mode,nextAfterUid,observers')||d.mode!==modes.observer||!Array.isArray(d.observers)||d.observers.length>25)return fail();
 let previous=afterUid;
 const rows=d.observers.map(x=>{
  if(!exact(x,'active,grantedAt,role,uid')||x.role!=='observer'||!validRoleUid(x.uid)||x.uid<=previous||typeof x.active!=='boolean'||!pos(x.grantedAt))return fail();
  previous=x.uid;return {uid:x.uid,active:x.active,grantedAt:x.grantedAt};
 });
 if(d.nextAfterUid!==null&&(rows.length!==25||d.nextAfterUid!==previous))return fail();
 return {rows,nextAfterUid:d.nextAfterUid};
}
export function decodeRoleMutation(kind,body,d){
 if(body.action==='revoke'){
  if(kind!=='observer'||!exact(d,'active,grantedAt,mode,role,uid')||d.mode!==modes.observer||d.role!=='observer'||d.active!==false||d.uid!==body.uid||d.grantedAt!==body.expectedGrantedAt)return fail();
 }else if(body.action==='approve'){
  if(kind!=='invite'||!exact(d,'authorityGranted,inviteId,mode,observerGrantRecorded,role,state')||d.mode!==modes.invite||d.authorityGranted!==false||d.inviteId!==body.inviteId||d.state!=='approved'||d.role!=='observer'||d.observerGrantRecorded!==true)return fail();
 }else if(body.action==='cancel'){
  const isInvite=kind==='invite',k=isInvite?'inviteId':'nominationId';
  if(!exact(d,isInvite?'inviteId,mode,state':'authorityGranted,mode,nominationId,state')||d.mode!==(isInvite?'preview-google-observer-invite':modes.nomination)||(!isInvite&&d.authorityGranted!==false)||d[k]!==body[k]||d.state!=='cancelled')return fail();
 }else return fail();
 return true;
}
/** @param {{kind:RoleKind,body:Record<string,unknown>,getToken:()=>Promise<string>,isCurrent:()=>boolean,signal:AbortSignal,send:typeof fetch}} options */
export async function requestOwnerRoles({kind,body,getToken,isCurrent,signal,send}){
 const check=()=>{if(!isCurrent()||signal.aborted)throw Error('SESSION_CHANGED');};check();
 if(!Object.hasOwn(paths,kind)||typeof send!=='function'||!body||!['create','status','cancel','approve','list','revoke'].includes(String(body.action))||Object.hasOwn(body,'proof'))throw Error('INVALID_REQUEST');
 const token=await getToken();check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 return readResponse(await send(paths[kind],{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal}),check);
}
async function readResponse(r,check){
 check();if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return fail();
 const raw=await r.text();check();if(new TextEncoder().encode(raw).length>65536)return fail();
 let d;try{d=JSON.parse(raw);}catch{return fail();}
 if(!r.ok)throw Error(r.status===409?'CONFLICT':'DENIED');return d;
}
/** Candidate-only dispatch, no Owner proof, no authority or automatic grant.
 * @param {{host:string,staging:boolean,paused:boolean,flag:string,rolesFlag:string,package:CandidatePackage,prepare:boolean,getToken:()=>Promise<string>,isCurrent:()=>boolean,signal:AbortSignal,send?:typeof fetch,clock?:()=>number}} options */
export async function requestCandidateConsent({host,staging,paused,flag,rolesFlag,package:p,prepare,getToken,isCurrent,signal,send=globalThis.fetch,clock=()=>Math.floor(Date.now()/1000)}){
 const check=()=>{if(!candidateConsentEnabled(host,staging,paused,flag,rolesFlag)||!isCurrent()||signal.aborted)throw Error('SESSION_CHANGED');};
 check();const x=parseCandidatePackage(JSON.stringify(p));if(prepare&&x.kind!=='invite')throw Error('INVALID_REQUEST');
 const key=x.kind==='invite'?'inviteId':'nominationId',body={action:prepare?'prepare-locked-approval':'accept-locked',[key]:x.id,code:x.code,tenure:x.tenure};
 const token=await getToken();check();if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const d=await readResponse(await send(paths[x.kind],{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal}),check);
 if(d?.mode!==modes[x.kind]||d.authorityGranted!==false||d[key]!==x.id)return fail();
 if(prepare){const t=clock();if(!exact(d,'authorityGranted,consent,expiresAt,inviteId,mode')||!validConsent(d.consent)||!pos(d.expiresAt)||d.expiresAt<=t||d.expiresAt>t+90)return fail();return {state:'prepared',consent:d.consent,expiresAt:d.expiresAt};}
 if(!exact(d,x.kind==='invite'?'authorityGranted,inviteId,mode,state':'authorityGranted,mode,nominationId,state')||d.state!=='accepted')return fail();
 return {state:'accepted',consent:null,expiresAt:null};
}
