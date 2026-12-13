// PR83: diagnostic discovery, never a grant or an authorization for another route.
import {ADMIN_UID,PROJECT_ID,decodeSegment,verifiedGoogleIdentity,json} from './auth.mjs';
import {PHASE4_PINNED_STAGING_HOST,ownerSessionMaxAge} from './phase4-host-guard.mjs';
import {ownerInviteTenurePilot} from './phase8b-owner-invite-tenure.mjs';
import {readRuntimeOwnerAccount} from './phase8b-owner-runtime-account.mjs';
import {readOwnerDirectoryRows,ownerReadDenied} from './phase8b-owner-directory-results-read.mjs';
const positive=n=>Number.isSafeInteger(n)&&n>0;
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const address=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const now=()=>Math.floor(Date.now()/1000);
const hash=async(id,t,value)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['preview-owner-invite-tenure-v1',PROJECT_ID,'email',id,t.uid,t.epoch,t.changedAt,value])))),x=>x.toString(16).padStart(2,'0')).join('');
import {ownerCutoverConfigured,readCutoverAuthority} from './phase8b-owner-cutover-lock.mjs';
export const ownerRoleDiscoveryPilot=env=>ownerInviteTenurePilot(env)&&env.PHASE8B_OWNER_ROLE_DISCOVERY_PILOT_ENABLED==='true';
export async function discoverOwnerRole(request,env,db,data){
 // Canonical release troubleshooting only. Static stage labels, never request data.
 let stage='pilot';
 const deny=()=>{
  try{if(env?.PHASE4_RELEASE_HOST_OPT_IN==='true'&&new URL(request.url).hostname===PHASE4_PINNED_STAGING_HOST)console.warn('OWNER_ROLE_DENIED',stage);}catch{}
  return ownerReadDenied();
 };
 if(!ownerRoleDiscoveryPilot(env)||!db?.prepare)return deny();
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||!['inspect-role','inspect-locked-role'].includes(data.action))return json({error:'INVALID_REQUEST'},400);
 stage='lock-config';
 const locked=data.action==='inspect-locked-role';
 if(locked&&(env.PHASE8B_OWNER_CUTOVER_LOCK!=='locked'||typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT!=='string'||!env.PHASE8B_OWNER_CUTOVER_CHECKPOINT))return deny();
 try{
  stage='bearer';
  const authorization=request.headers.get('authorization')||'';
  const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
  if(!m||m[1].length>8192||m[1].split('.').length!==3)return deny();
  const snapshot=new Request(request.url,{headers:{authorization}});
  stage='google-identity';
  const identity=await verifiedGoogleIdentity(snapshot);
  if(!identity||!uidOK(identity.uid)||identity.emailVerified!==true||!address(identity.email))return deny();
  stage='fresh-token';
  const c=decodeSegment(m[1].split('.')[1]),start=now();
  const maxAge=ownerSessionMaxAge(request,env);
  const fresh=t=>[t,c.auth_time,c.iat,c.exp].every(positive)&&c.auth_time<=c.iat&&c.iat<=t&&t<c.exp&&t-c.auth_time<maxAge&&(c.nbf===undefined||(positive(c.nbf)&&c.nbf<=t));
  if(c.sub!==identity.uid||!c.firebase||Object.hasOwn(c.firebase,'tenant')||!fresh(start))return deny();
  stage='checkpoint-read';
  const read=ownerCutoverConfigured(env)?await readCutoverAuthority(request,env,db):await db.prepare('SELECT singleton_id,owner_uid,authority_epoch,changed_at FROM preview_owner_authority LIMIT 2').all();
  if(read?.success!==true||!Array.isArray(read.results)||read.results.length!==1)return deny();
  stage='authority-tuple';
  const r=read.results[0];
  if(!r||r.singleton_id!==1||!uidOK(r.owner_uid)||!positive(r.authority_epoch)||!positive(r.changed_at)||r.changed_at>=c.auth_time||(r.authority_epoch===1&&r.owner_uid!==ADMIN_UID))return deny();
  stage='authority-read-deadline';
  const afterRead=now();
  if(afterRead<start||afterRead-start>5||!fresh(afterRead))return deny();
  stage='firebase-reader';
  const account=await readRuntimeOwnerAccount(snapshot,env,identity.uid,true),finished=now();
  if(!account)return deny();
  stage='firebase-account-freshness';
  if(!account||account.projectId!==PROJECT_ID||account.uid!==identity.uid||account.disabled!==false||account.emailVerified!==true||address(account.email)!==address(identity.email)||
    !positive(account.validSince)||c.auth_time<=account.validSince||!positive(account.checkedAt)||account.checkedAt<afterRead||account.checkedAt>finished||finished<afterRead||finished-start>5||!fresh(finished))return deny();
  stage='checkpoint-recheck';
  if(ownerCutoverConfigured(env)){
   const recheck=await readCutoverAuthority(request,env,db),row=recheck?.results?.[0];
   if(!row||row.owner_uid!==r.owner_uid||row.authority_epoch!==r.authority_epoch||row.changed_at!==r.changed_at)return deny();
  }
  stage='fence-deadline';
  const fence={uid:r.owner_uid,epoch:r.authority_epoch,changedAt:r.changed_at,notBefore:finished,deadline:Math.min(start+5,c.exp-1,c.auth_time+maxAge-1)};
  if(fence.deadline<finished)return deny();
  const ok=role=>json({mode:'preview-owner-role-diagnostic',role,authorityEpoch:fence.epoch,authorityGranted:false,...(locked?{cutoverLocked:true}:{})});
  if(identity.uid===fence.uid){
   stage='owner-sql-fence';
   const rows=await readOwnerDirectoryRows(db,'SELECT 1 AS matched',[],'',fence);
   return rows?.length===1&&rows[0].matched===1?ok('owner'):deny();
  }
  stage='observer-role';
  if(identity.uid===ADMIN_UID)return deny();
  // Only a single PR82 grant with exact provenance can be discovered. Old
  // grants do not inherit; a reappearing owner UID in a later epoch is not enough.
  const query=`SELECT i.invite_id,i.email_hash,i.approval_nonce,r.granted_at
    FROM preview_google_admin_roles r JOIN preview_google_admin_invites i
    ON i.candidate_uid=r.firebase_uid AND i.created_by=r.granted_by AND i.approved_at=r.granted_at
    WHERE r.firebase_uid=? AND r.granted_by=? AND r.role='observer' AND r.active=1
    AND i.state='approved' AND i.created_at>? AND i.approved_at>=i.created_at AND i.approved_at<i.expires_at
    AND r.granted_at<=unixepoch() LIMIT 2`;
  const rows=await readOwnerDirectoryRows(db,query,[identity.uid,fence.uid,fence.changedAt],'',fence);
  if(!rows||rows.length!==1)return deny();
  const x=rows[0];
  if(!/^[a-f0-9]{32}$/.test(x.invite_id)||!/^t82_[a-f0-9]{32}$/.test(x.approval_nonce)||!positive(x.granted_at)||x.granted_at<=fence.changedAt||
    await hash(x.invite_id,fence,address(identity.email))!==x.email_hash||now()>fence.deadline||now()<fence.notBefore)return deny();
  return ok('observer');
 }catch{return deny();}
}
