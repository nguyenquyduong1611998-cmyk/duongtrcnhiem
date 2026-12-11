// PR81: tenure-bound invitation creation/acceptance, NOT a role grant.
// Existing legacy hashes are intentionally incompatible with both new hashes.
import {ADMIN_UID,PROJECT_ID,json,encodeB64,decodeSegment,verifiedGoogleIdentity} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {verifyOwnerDirectoryRead,ownerReadDenied,readOwnerDirectoryRows} from './phase8b-owner-directory-results-read.mjs';
import {ownerObserverManagementPilot} from './phase8b-owner-observer-management.mjs';
import {readRuntimeOwnerAccount} from './phase8b-owner-runtime-account.mjs';
import {ownerCutoverConfigured,readCutoverAuthority} from './phase8b-owner-cutover-lock.mjs';
import {bindStagingDatabaseForRequest} from './staging-db-binding.mjs';
export const ownerInviteTenurePilot=env=>ownerObserverManagementPilot(env)&&env.PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED==='true';
const positive=n=>Number.isSafeInteger(n)&&n>0;
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const validId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const validCode=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const now=()=>Math.floor(Date.now()/1000);
const bytes=n=>crypto.getRandomValues(new Uint8Array(n));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const digest=async(kind,id,t,value)=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['preview-owner-invite-tenure-v1',PROJECT_ID,kind,id,t.ownerUid,t.epoch,t.changedAt,value])))));
const validTenure=t=>exact(t,['ownerUid','epoch','changedAt'])&&uidOK(t.ownerUid)&&positive(t.epoch)&&positive(t.changedAt)&&(t.epoch!==1||t.ownerUid===ADMIN_UID);
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const blocked=()=>json({error:'INVITE_UNAVAILABLE'},409);
const ok=x=>json({mode:'preview-owner-invite-tenure-pilot',authorityGranted:false,...x});
function changed(r){
 if(r?.success!==true||![0,1].includes(r.meta?.changes))throw Error('INVITE_WRITE_UNCONFIRMED');
 return r.meta.changes===1;
}
// Candidate verification does not grant Owner or Observer authority. The
// supplied tenure is only an expected SQL tuple, not an authenticated claim.
export async function candidateContext(request,env,tenure,requireCurrentEmail=false,purpose='observer'){
 try{
  const authorization=request.headers.get('authorization')||'';
  const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
  if(!m||m[1].length>8192||m[1].split('.').length!==3)return null;
  const snapshot=new Request(request.url,{headers:{authorization}});
  const identity=await verifiedGoogleIdentity(snapshot);
  // PR132: original Owner may accept only a new Owner nomination under a
  // verified locked successor tenure. Observer invite/consent remains strict.
  const originalNominee=purpose==='owner-nomination'&&requireCurrentEmail===true&&
    positive(tenure.epoch)&&tenure.epoch>1&&env?.PHASE8B_OWNER_CUTOVER_LOCK==='locked'&&ownerCutoverConfigured(env);
  if(!identity||identity.emailVerified!==true||!uidOK(identity.uid)||
    (identity.uid===ADMIN_UID&&!originalNominee)||identity.uid===tenure.ownerUid||!email(identity.email))return null;
  const c=decodeSegment(m[1].split('.')[1]),start=now();
  const fresh=t=>[c.auth_time,c.iat,c.exp,t].every(positive)&&c.auth_time<=c.iat&&c.iat<=t&&t<c.exp&&t-c.auth_time<300&&c.auth_time>tenure.changedAt&&
    (c.nbf===undefined||(positive(c.nbf)&&c.nbf<=t));
  if(c.sub!==identity.uid||!c.firebase||Object.hasOwn(c.firebase,'tenant')||!fresh(start))return null;
  const account=await readRuntimeOwnerAccount(snapshot,env,identity.uid,requireCurrentEmail),finished=now();
  if(!account||account.projectId!==PROJECT_ID||account.uid!==identity.uid||account.disabled!==false||
    (requireCurrentEmail&&(account.emailVerified!==true||email(account.email)!==email(identity.email)))||
    !positive(account.validSince)||c.auth_time<=account.validSince||!positive(account.checkedAt)||account.checkedAt<start||account.checkedAt>finished||
    finished<start||finished-start>5||!fresh(finished))return null;
  if(ownerCutoverConfigured(env)){
   const verified=await readCutoverAuthority(snapshot,env,bindStagingDatabaseForRequest(env,snapshot).AUTH_DB),row=verified?.results?.[0];
   if(!row||row.owner_uid!==tenure.ownerUid||row.authority_epoch!==tenure.epoch||row.changed_at!==tenure.changedAt)return null;
  }
  const deadline=Math.min(start+5,c.exp-1,c.auth_time+299);
  if(now()<finished||now()>deadline)return null;
  const args=ownerDraftFenceBindings({uid:tenure.ownerUid,epoch:tenure.epoch,changedAt:tenure.changedAt,notBefore:finished,deadline});
  return args?{uid:identity.uid,address:email(identity.email),args,authTime:c.auth_time,tokenExp:c.exp,fence:{uid:tenure.ownerUid,epoch:tenure.epoch,changedAt:tenure.changedAt,notBefore:finished,deadline}}:null;
 }catch{return null;}
}
export async function handleOwnerTenureInvitation(request,env,db,data){
 if(!ownerInviteTenurePilot(env)||!db?.prepare)return ownerReadDenied();
 if(data?.action==='create'){
  const verified=await verifyOwnerDirectoryRead(request,env,data,{create:['action','email']});
  if(!verified)return ownerReadDenied();
  const address=email(verified.payload.email),fence=verified.fence,args=ownerDraftFenceBindings(fence);
  if(!address||!args)return invalid();
  const tenure={ownerUid:fence.uid,epoch:fence.epoch,changedAt:fence.changedAt};
  const inviteId=hex(bytes(16)),code=encodeB64(bytes(32));
  const locked=env.PHASE8B_OWNER_CUTOVER_LOCK==='locked';
  const r=await db.prepare(`INSERT INTO preview_google_admin_invites
    (invite_id,code_hash,email_hash,created_by,created_at,expires_at)
    SELECT ?,?,?,?,unixepoch(),unixepoch()+1800
    WHERE (SELECT COUNT(*) FROM preview_google_admin_invites WHERE created_by=? AND state IN ('pending','accepted') AND expires_at>unixepoch()${locked?' AND created_at>?':''})<10 AND ${OWNER_FENCE}${locked?' AND unixepoch()>?':''}`)
    .bind(inviteId,await digest('code',inviteId,tenure,code),await digest('email',inviteId,tenure,address),fence.uid,fence.uid,...(locked?[fence.changedAt]:[]),...args,...(locked?[fence.changedAt]:[])).run();
  return changed(r)?ok({inviteId,code,tenure,state:'pending',ttlSeconds:1800}):blocked();
 }
 if(data?.action==='accept'){
  if(!exact(data,['action','inviteId','code','tenure'])||!validId(data.inviteId)||!validCode(data.code)||!validTenure(data.tenure))return invalid();
  const t=data.tenure,a=await candidateContext(request,env,t);
  if(!a)return ownerReadDenied();
  const r=await db.prepare(`UPDATE preview_google_admin_invites SET state='accepted',candidate_uid=?
    WHERE invite_id=? AND code_hash=? AND email_hash=? AND created_by=? AND state='pending'
    AND created_at>? AND expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM preview_google_admin_roles WHERE firebase_uid=?)
    AND ${OWNER_FENCE}`)
    .bind(a.uid,data.inviteId,await digest('code',data.inviteId,t,data.code),await digest('email',data.inviteId,t,a.address),t.ownerUid,t.changedAt,a.uid,...a.args).run();
  return changed(r)?ok({inviteId:data.inviteId,state:'accepted'}):blocked();
 }
 if(ownerObserverApprovalPilot(env)&&data?.action==='prepare-approval')return prepareApproval(request,env,db,data);
 if(ownerObserverApprovalPilot(env)&&data?.action==='approve')return approveInvitation(request,env,db,data);
 return ownerReadDenied();
}

// PR82: separate signed consent artifact; never forward a candidate ID token.
export const ownerObserverApprovalPilot=env=>ownerInviteTenurePilot(env)&&env.PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED==='true';
const consentPurpose='preview-observer-approval-consent-v1';
const hex64=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function decodeCanonical(s){
 if(typeof s!=='string'||! /^[A-Za-z0-9_-]+$/.test(s))throw Error('CONSENT_INVALID');
 const b=Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/').padEnd(Math.ceil(s.length/4)*4,'=')),v=>v.charCodeAt(0));
 if(encodeB64(b)!==s)throw Error('CONSENT_INVALID');
 return b;
}
async function consentKey(env){
 try{
  const s=env.PHASE8B_OWNER_OBSERVER_CONSENT_KEY;
  if(!ownerObserverApprovalPilot(env)||typeof s!=='string'||s.length!==43||s===env.PHASE8B_OWNER_PROOF_KEY)return null;
  const b=decodeCanonical(s);
  if(b.length!==32||new Set(b).size<8)return null;
  return await crypto.subtle.importKey('raw',b,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
 }catch{return null;}
}
async function prepareApproval(request,env,db,data){
 const key=await consentKey(env);
 if(!key)return ownerReadDenied();
 if(!exact(data,['action','inviteId','code','tenure'])||!validId(data.inviteId)||!validCode(data.code)||!validTenure(data.tenure))return invalid();
 const t=data.tenure,a=await candidateContext(request,env,t);
 if(!a)return ownerReadDenied();
 const codeHash=await digest('code',data.inviteId,t,data.code),emailHash=await digest('email',data.inviteId,t,a.address);
 const rows=await readOwnerDirectoryRows(db,`SELECT invite_id,expires_at FROM preview_google_admin_invites
   WHERE invite_id=? AND created_by=? AND code_hash=? AND email_hash=? AND candidate_uid=?
    AND state='accepted' AND created_at>? AND expires_at>unixepoch()
    AND NOT EXISTS(SELECT 1 FROM preview_google_admin_roles WHERE firebase_uid=?)`,
    [data.inviteId,t.ownerUid,codeHash,emailHash,a.uid,t.changedAt,a.uid],'',a.fence);
 if(!rows)return ownerReadDenied();
 if(rows.length!==1||rows[0].invite_id!==data.inviteId||!positive(rows[0].expires_at))return blocked();
 const issued=now(),expires=Math.min(issued+90,a.authTime+300,a.tokenExp,rows[0].expires_at);
 if(issued>a.fence.deadline||issued<a.fence.notBefore||expires<=issued)return ownerReadDenied();
 const payload=encodeB64(new TextEncoder().encode(JSON.stringify([consentPurpose,PROJECT_ID,data.inviteId,t.ownerUid,t.epoch,t.changedAt,a.uid,codeHash,emailHash,a.authTime,issued,expires])));
 const mac=encodeB64(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))));
 return ok({inviteId:data.inviteId,consent:payload+'.'+mac,expiresAt:expires});
}
async function readConsent(env,consent){
 try{
  const key=await consentKey(env);
  if(!key||typeof consent!=='string'||consent.length>2048)return null;
  const parts=consent.split('.');if(parts.length!==2)return null;
  const [payload,mac]=parts,sig=decodeCanonical(mac);
  if(sig.length!==32||!await crypto.subtle.verify('HMAC',key,sig,new TextEncoder().encode(payload)))return null;
  const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decodeCanonical(payload)));
  if(!Array.isArray(v)||v.length!==12)return null;
  const [purpose,project,inviteId,ownerUid,epoch,changedAt,uid,codeHash,emailHash,authTime,issued,expires]=v;
  const tenure={ownerUid,epoch,changedAt},t=now();
  if(purpose!==consentPurpose||project!==PROJECT_ID||!validId(inviteId)||!validTenure(tenure)||!uidOK(uid)||uid===ADMIN_UID||uid===ownerUid||
    !hex64(codeHash)||!hex64(emailHash)||![authTime,issued,expires,t].every(positive)||authTime<=changedAt||
    authTime>issued||issued>t||t>=expires||expires-issued>90||expires>authTime+300)return null;
  return {inviteId,tenure,uid,codeHash,emailHash,authTime,expires};
 }catch{return null;}
}
async function approveInvitation(request,env,db,data){
 const v=await verifyOwnerDirectoryRead(request,env,data,{approve:['action','inviteId','consent']});
 if(!v)return ownerReadDenied();
 const {payload,fence}=v,a=await readConsent(env,payload.consent);
 if(!a||payload.inviteId!==a.inviteId||a.tenure.ownerUid!==fence.uid||a.tenure.epoch!==fence.epoch||a.tenure.changedAt!==fence.changedAt)return ownerReadDenied();
 const account=await readRuntimeOwnerAccount(request,env,a.uid,true),finished=now();
 if(!account||account.projectId!==PROJECT_ID||account.uid!==a.uid||account.disabled!==false||account.emailVerified!==true||
   !email(account.email)||!positive(account.validSince)||a.authTime<=account.validSince||
   !positive(account.checkedAt)||account.checkedAt<fence.notBefore||account.checkedAt>finished||
   finished<fence.notBefore||finished>fence.deadline||finished>=a.expires||
   await digest('email',a.inviteId,a.tenure,email(account.email))!==a.emailHash)return ownerReadDenied();
 const deadline=Math.min(fence.deadline,a.expires-1);
 const args=ownerDraftFenceBindings({...fence,deadline});
 if(!args||now()>deadline||typeof db.batch!=='function')return ownerReadDenied();
 const nonce='t82_'+hex(bytes(16));
 // A fresh nonce joins the exact accepted invitation to its one role row.
 // A mandatory final assertion causes D1 to roll back both writes if either
 // write failed to match, the authority rotated, or the deadline expired.
 const result=await db.batch([
  db.prepare(`/* PR82 */ UPDATE preview_google_admin_invites SET state='approved',approval_nonce=?,approved_at=unixepoch()
    WHERE invite_id=? AND created_by=? AND state='accepted' AND candidate_uid=? AND code_hash=? AND email_hash=?
    AND created_at>? AND expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM preview_google_admin_roles WHERE firebase_uid=?)
    AND ${OWNER_FENCE}`).bind(nonce,a.inviteId,fence.uid,a.uid,a.codeHash,a.emailHash,fence.changedAt,a.uid,...args),
  db.prepare(`/* PR82 */ INSERT INTO preview_google_admin_roles(firebase_uid,role,active,granted_by,granted_at)
    SELECT candidate_uid,'observer',1,created_by,approved_at FROM preview_google_admin_invites
    WHERE invite_id=? AND created_by=? AND candidate_uid=? AND state='approved' AND approval_nonce=? AND expires_at>unixepoch()
    AND ${OWNER_FENCE}`).bind(a.inviteId,fence.uid,a.uid,nonce,...args),
  db.prepare(`SELECT CASE WHEN changes()=1 AND ${OWNER_FENCE}
    AND EXISTS(SELECT 1 FROM preview_google_admin_invites i JOIN preview_google_admin_roles r ON r.firebase_uid=i.candidate_uid
      WHERE i.invite_id=? AND i.approval_nonce=? AND i.state='approved' AND i.expires_at>unixepoch() AND r.role='observer' AND r.active=1 AND r.granted_by=i.created_by AND r.granted_at=i.approved_at)
    THEN 1 ELSE json('') END AS granted`).bind(...args,a.inviteId,nonce)
 ]);
 if(!Array.isArray(result)||result.length!==3||result.some(r=>r?.success!==true)||result[0].meta?.changes!==1||result[1].meta?.changes!==1||
   result[2].results?.length!==1||result[2].results[0].granted!==1)throw Error('OBSERVER_APPROVAL_UNCONFIRMED');
 return ok({inviteId:a.inviteId,state:'approved',role:'observer',observerGrantRecorded:true});
}
