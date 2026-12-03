// PR81: tenure-bound invitation creation/acceptance, NOT a role grant.
// Existing legacy hashes are intentionally incompatible with both new hashes.
import {ADMIN_UID,PROJECT_ID,json,encodeB64,decodeSegment,verifiedGoogleIdentity} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {verifyOwnerDirectoryRead,ownerReadDenied} from './phase8b-owner-directory-results-read.mjs';
import {ownerObserverManagementPilot} from './phase8b-owner-observer-management.mjs';
import {readRuntimeOwnerAccount} from './phase8b-owner-runtime-account.mjs';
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
async function candidateContext(request,env,tenure){
 try{
  const authorization=request.headers.get('authorization')||'';
  const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
  if(!m||m[1].length>8192||m[1].split('.').length!==3)return null;
  const snapshot=new Request(request.url,{headers:{authorization}});
  const identity=await verifiedGoogleIdentity(snapshot);
  if(!identity||identity.emailVerified!==true||!uidOK(identity.uid)||identity.uid===ADMIN_UID||identity.uid===tenure.ownerUid||!email(identity.email))return null;
  const c=decodeSegment(m[1].split('.')[1]),start=now();
  const fresh=t=>[c.auth_time,c.iat,c.exp,t].every(positive)&&c.auth_time<=c.iat&&c.iat<=t&&t<c.exp&&t-c.auth_time<300&&c.auth_time>tenure.changedAt&&
    (c.nbf===undefined||(positive(c.nbf)&&c.nbf<=t));
  if(c.sub!==identity.uid||!c.firebase||Object.hasOwn(c.firebase,'tenant')||!fresh(start))return null;
  const account=await readRuntimeOwnerAccount(snapshot,env,identity.uid),finished=now();
  if(!account||account.projectId!==PROJECT_ID||account.uid!==identity.uid||account.disabled!==false||
    !positive(account.validSince)||c.auth_time<=account.validSince||!positive(account.checkedAt)||account.checkedAt<start||account.checkedAt>finished||
    finished<start||finished-start>5||!fresh(finished))return null;
  const deadline=Math.min(start+5,c.exp-1,c.auth_time+299);
  if(finished>deadline)return null;
  const args=ownerDraftFenceBindings({uid:tenure.ownerUid,epoch:tenure.epoch,changedAt:tenure.changedAt,notBefore:finished,deadline});
  return args?{uid:identity.uid,address:email(identity.email),args}:null;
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
  const r=await db.prepare(`INSERT INTO preview_google_admin_invites
    (invite_id,code_hash,email_hash,created_by,created_at,expires_at)
    SELECT ?,?,?,?,unixepoch(),unixepoch()+1800
    WHERE (SELECT COUNT(*) FROM preview_google_admin_invites WHERE created_by=? AND state IN ('pending','accepted') AND expires_at>unixepoch())<10 AND ${OWNER_FENCE}`)
    .bind(inviteId,await digest('code',inviteId,tenure,code),await digest('email',inviteId,tenure,address),fence.uid,fence.uid,...args).run();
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
 // Approval stays disabled until candidate identity is reverified at grant.
 return ownerReadDenied();
}
