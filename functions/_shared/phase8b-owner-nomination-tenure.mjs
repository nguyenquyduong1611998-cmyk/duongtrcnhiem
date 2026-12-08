// PR84 nomination and consent; PR130 separately gated locked transfer commit.
import {ADMIN_UID,PROJECT_ID,json,encodeB64,verifiedGoogleIdentity} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {ownerDirectoryResultsPilot,verifyOwnerDirectoryRead,ownerReadDenied,readOwnerDirectoryRows} from './phase8b-owner-directory-results-read.mjs';
import {candidateContext} from './phase8b-owner-invite-tenure.mjs';
import {readRuntimeOwnerAccount} from './phase8b-owner-runtime-account.mjs';
export const ownerNominationTenurePilot=env=>ownerDirectoryResultsPilot(env)&&env.PHASE8B_OWNER_NOMINATION_TENURE_PILOT_ENABLED==='true';
const positive=n=>Number.isSafeInteger(n)&&n>0;
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const validId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const validCode=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const validTenure=t=>exact(t,['ownerUid','epoch','changedAt'])&&uidOK(t.ownerUid)&&positive(t.epoch)&&positive(t.changedAt)&&(t.epoch!==1||t.ownerUid===ADMIN_UID);
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const digest=async(kind,id,t,value)=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['preview-owner-nomination-tenure-v1',PROJECT_ID,kind,id,t.ownerUid,t.epoch,t.changedAt,value])))));
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const blocked=()=>json({error:'NOMINATION_UNAVAILABLE'},409);
const ok=x=>json({mode:'preview-owner-nomination-tenure-pilot',authorityGranted:false,...x});
function changed(r){
 if(r?.success!==true||![0,1].includes(r.meta?.changes))throw Error('NOMINATION_WRITE_UNCONFIRMED');
 return r.meta.changes===1;
}
// Only the current Owner can commit an accepted, current-tenure nomination.
// A committed receipt intentionally invalidates the old independent checkpoint.
// Never change environment/checkpoint or claim that the new Owner can log in here.
async function commitOwnerTransfer(request,env,db,data){
 if(env.PHASE8B_OWNER_TRANSFER_PILOT_ENABLED!=='true'||
    env.PHASE8B_OWNER_CUTOVER_LOCK!=='locked'||
    typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT!=='string'||
    !env.PHASE8B_OWNER_CUTOVER_CHECKPOINT||db!==env.AUTH_DB_PREVIEW)
  return ownerReadDenied(); // Preserve pre-PR130 denial contract, no SQL or auth.
 const fields=['action','nominationId','candidateUid','acceptedAt','operationId','confirmation'];
 if(!exact(data,[...fields,'proof'])||!validId(data.nominationId)||!validId(data.operationId)||
    !uidOK(data.candidateUid)||!positive(data.acceptedAt)||
    data.confirmation!=='TRANSFER_OWNER')return invalid();
 // Independently retained operator reservation, never supplied by the browser
 // or inferred from D1. The exact prior checkpoint and consent are bound.
 const reservation=JSON.stringify(['preview-owner-transfer-reservation-v1',
   env.PHASE8B_OWNER_CUTOVER_CHECKPOINT,data.operationId,data.nominationId,data.candidateUid,data.acceptedAt]);
 if(env.PHASE8B_OWNER_TRANSFER_RESERVATION!==reservation)return ownerReadDenied();
 const v=await verifyOwnerDirectoryRead(request,env,data,{transfer:fields});
 if(!v)return ownerReadDenied();
 const {payload:p,fence}=v,args=ownerDraftFenceBindings(fence);
 if(!args||fence.epoch>=100||p.candidateUid===fence.uid||(p.candidateUid===ADMIN_UID&&fence.epoch<2))return blocked();
 const rows=await readOwnerDirectoryRows(db,
   `SELECT nomination_id,candidate_uid,state,created_at,accepted_at,expires_at,code_hash,email_hash
    FROM preview_owner_nominations WHERE nomination_id=? AND nominated_by=?
    AND candidate_uid=? AND accepted_at=? AND state='accepted'
    AND created_at>? AND expires_at=created_at+1800
    AND accepted_at>=created_at AND accepted_at<=unixepoch() AND expires_at>unixepoch()
    AND NOT EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r
      WHERE r.nomination_id=preview_owner_nominations.nomination_id OR r.operation_id=?)`,
   [p.nominationId,fence.uid,p.candidateUid,p.acceptedAt,fence.changedAt,p.operationId],'',fence);
 if(!rows)return ownerReadDenied();
 if(rows.length!==1)return blocked();
 const row=rows[0],hex64=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 if(row.nomination_id!==p.nominationId||row.candidate_uid!==p.candidateUid||row.state!=='accepted'||
    row.accepted_at!==p.acceptedAt||!positive(row.created_at)||!positive(row.expires_at)||
    !hex64(row.code_hash)||!hex64(row.email_hash))return blocked();
 // Consent is not a perpetual grant. Re-read the candidate from Firebase
 // using the existing separately scoped lookup credential; no candidate JWT
 // is transmitted to the Owner. Require current verified email and no reset
 // or revocation at/after the recorded consent.
 const account=await readRuntimeOwnerAccount(request,env,p.candidateUid,true);
 const t=Math.floor(Date.now()/1000),address=email(account?.email);
 const tenure={ownerUid:fence.uid,epoch:fence.epoch,changedAt:fence.changedAt};
 if(!account||account.projectId!==PROJECT_ID||account.uid!==p.candidateUid||
    account.disabled!==false||account.emailVerified!==true||!address||
    !positive(account.validSince)||account.validSince>=row.accepted_at||
    !positive(account.checkedAt)||account.checkedAt<fence.notBefore||
    account.checkedAt>t||t>fence.deadline||t<fence.notBefore||
    await digest('email',p.nominationId,tenure,address)!==row.email_hash)return ownerReadDenied();
 // One conditional INSERT, PR124 triggers perform CAS and protect history.
 // Recheck the exact accepted nomination snapshot and Owner fence in SQL.
 // No replay success: zero changes, ambiguity or trigger errors fail closed.
 const r=await db.prepare(`INSERT INTO preview_owner_transfer_receipts
    (operation_id,nomination_id,old_uid,new_uid,old_epoch,new_epoch,old_changed_at,transferred_at,allowed)
    SELECT ?,n.nomination_id,?,n.candidate_uid,?,?,?,unixepoch(),1
    FROM preview_owner_nominations n WHERE n.nomination_id=? AND n.nominated_by=?
    AND n.candidate_uid=? AND n.state='accepted' AND n.created_at=? AND n.accepted_at=?
    AND n.expires_at=? AND n.code_hash=? AND n.email_hash=?
    AND n.expires_at= n.created_at+1800 AND n.expires_at>unixepoch()
    AND n.accepted_at<=unixepoch() AND unixepoch()>?
    AND NOT EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r
     WHERE r.nomination_id=n.nomination_id OR r.operation_id=?)
    AND ${OWNER_FENCE}`)
   .bind(p.operationId,fence.uid,fence.epoch,fence.epoch+1,fence.changedAt,
     p.nominationId,fence.uid,p.candidateUid,row.created_at,row.accepted_at,row.expires_at,row.code_hash,row.email_hash,
     fence.changedAt,p.operationId,...args).run();
 if(!changed(r))return blocked();
 return ok({operationId:p.operationId,nominationId:p.nominationId,receiptRecorded:true,
   authorityEpoch:fence.epoch+1,checkpointUpdateRequired:true});
}
export async function handleOwnerTenureNomination(request,env,db,data){
 if(!ownerNominationTenurePilot(env)||!db?.prepare)return ownerReadDenied();
 if(data?.action==='transfer')return commitOwnerTransfer(request,env,db,data);
 if(data?.action==='accept'){
  if(!exact(data,['action','nominationId','code','tenure'])||!validId(data.nominationId)||!validCode(data.code)||!validTenure(data.tenure))return invalid();
  const t=data.tenure,a=await candidateContext(request,env,t,true,'owner-nomination');
  if(!a)return ownerReadDenied();
  const r=await db.prepare(`UPDATE preview_owner_nominations SET state='accepted',candidate_uid=?,accepted_at=unixepoch()
    WHERE nomination_id=? AND nominated_by=? AND state='pending' AND created_at>? AND expires_at>unixepoch()
    AND code_hash=? AND email_hash=? AND ${OWNER_FENCE}`)
    .bind(a.uid,data.nominationId,t.ownerUid,t.changedAt,await digest('code',data.nominationId,t,data.code),await digest('email',data.nominationId,t,a.address),...a.args).run();
  return changed(r)?ok({nominationId:data.nominationId,state:'accepted'}):blocked();
 }
 const v=await verifyOwnerDirectoryRead(request,env,data,{create:['action','email'],status:['action','nominationId'],cancel:['action','nominationId']});
 if(!v)return ownerReadDenied();
 const {payload,fence}=v,args=ownerDraftFenceBindings(fence);
 if(!args)return ownerReadDenied();
 if(payload.action==='create'){
  const identity=await verifiedGoogleIdentity(request),address=email(payload.email);
  if(!identity||identity.uid!==fence.uid||!identity.emailVerified||!email(identity.email))return ownerReadDenied();
  if(!address||address===email(identity.email))return invalid();
  const tenure={ownerUid:fence.uid,epoch:fence.epoch,changedAt:fence.changedAt},nominationId=hex(random(16)),code=encodeB64(random(32));
  const r=await db.prepare(`INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at)
    SELECT ?,?,?,?,unixepoch(),unixepoch()+1800
    WHERE NOT EXISTS(SELECT 1 FROM preview_owner_nominations WHERE nominated_by=? AND created_at>? AND state IN ('pending','accepted') AND expires_at>unixepoch())
    AND ${OWNER_FENCE} AND unixepoch()>?`)
    .bind(nominationId,await digest('code',nominationId,tenure,code),await digest('email',nominationId,tenure,address),fence.uid,fence.uid,fence.changedAt,...args,fence.changedAt).run();
  return changed(r)?ok({nominationId,code,tenure,state:'pending',ttlSeconds:1800}):blocked();
 }
 if(!validId(payload.nominationId))return invalid();
 if(payload.action==='status'){
  // Status/cancel cover the current grantor's rows created after tenure start;
  // these are history management, not proof of nomination eligibility.
  const rows=await readOwnerDirectoryRows(db,`SELECT state,candidate_uid,expires_at,accepted_at,
    CASE WHEN expires_at<=unixepoch() THEN 1 ELSE 0 END expired FROM preview_owner_nominations
    WHERE nomination_id=? AND nominated_by=? AND created_at>?`,[payload.nominationId,fence.uid,fence.changedAt],'',fence);
  if(!rows)return ownerReadDenied();
  if(!rows.length)return blocked();
  const row=rows[0];
  if(rows.length!==1||!['pending','accepted','cancelled'].includes(row.state)||!positive(row.expires_at)||![0,1].includes(row.expired)||
     (row.candidate_uid!==null&&(!uidOK(row.candidate_uid)||row.candidate_uid===fence.uid))||
     (row.accepted_at!==null&&(!positive(row.accepted_at)||row.accepted_at>=row.expires_at))||
     (row.candidate_uid===null)!==(row.accepted_at===null))throw Error('NOMINATION_ROW_INVALID');
  return ok({nominationId:payload.nominationId,state:row.state,candidateUid:row.candidate_uid,expiresAt:row.expires_at,acceptedAt:row.accepted_at,expired:row.expired===1});
 }
 const r=await db.prepare(`UPDATE preview_owner_nominations SET state='cancelled'
   WHERE nomination_id=? AND nominated_by=? AND created_at>? AND state IN ('pending','accepted') AND ${OWNER_FENCE}`)
   .bind(payload.nominationId,fence.uid,fence.changedAt,...args).run();
 return changed(r)?ok({nominationId:payload.nominationId,state:'cancelled'}):blocked();
}
