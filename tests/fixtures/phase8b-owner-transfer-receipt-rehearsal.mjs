// PR85 OFFLINE ONLY. Imported only by local Miniflare tests, never an API.
// Exercise the real runtime identity/fence helpers against a proposed receipt schema.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,json,checkRequest,smallJson,requireStaging} from '../../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,isApprovedPhase4StagingHost} from '../../functions/_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../functions/_shared/staging-db-binding.mjs';
import {candidateContext} from '../../functions/_shared/phase8b-owner-invite-tenure.mjs';
import {ownerNominationTenurePilot} from '../../functions/_shared/phase8b-owner-nomination-tenure.mjs';
import {verifyOwnerDirectoryRead,readOwnerDirectoryRows,ownerReadDenied} from '../../functions/_shared/phase8b-owner-directory-results-read.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from '../../functions/_shared/phase6-synthetic-admin-drafts.mjs';
import {readRuntimeOwnerAccount} from '../../functions/_shared/phase8b-owner-runtime-account.mjs';
const purpose='offline-owner-transfer-consent-v1';
const pos=n=>Number.isSafeInteger(n)&&n>0;
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const tenure=t=>exact(t,['ownerUid','epoch','changedAt'])&&uid(t.ownerUid)&&pos(t.epoch)&&t.epoch<Number.MAX_SAFE_INTEGER&&pos(t.changedAt)&&(t.epoch!==1||t.ownerUid===ADMIN_UID);
const hash=(kind,i,t,v)=>createHash('sha256').update(JSON.stringify(['preview-owner-nomination-tenure-v1',PROJECT_ID,kind,i,t.ownerUid,t.epoch,t.changedAt,v])).digest('hex');
const now=()=>Math.floor(Date.now()/1000);
const denied=ownerReadDenied;
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const conflict=()=>json({error:'NOMINATION_UNAVAILABLE'},409);
const safe=x=>json({mode:'offline-owner-transfer-rehearsal',authorityGranted:false,...x});
const decode=s=>{if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('INVALID_ENCODING');const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)throw Error('INVALID_ENCODING');return b;};
function keyFor(env){
 const k=env.TEST_ONLY_OWNER_TRANSFER_CONSENT_KEY;
 if(typeof k!=='string'||k.length!==43||k===env.PHASE8B_OWNER_PROOF_KEY||k===env.PHASE8B_OWNER_OBSERVER_CONSENT_KEY)return null;
 const b=decode(k);return b.length===32&&new Set(b).size>=8?b:null;
}
function readConsent(key,s){
 try{
  if(typeof s!=='string'||s.length>2048)return null;
  const parts=s.split('.');if(parts.length!==2)return null;
  const [body,signature]=parts,mac=decode(signature),expected=createHmac('sha256',key).update(body).digest();
  if(mac.length!==expected.length||!timingSafeEqual(mac,expected))return null;
  const v=JSON.parse(decode(body).toString('utf8'));
  if(!Array.isArray(v)||v.length!==13)return null;
  const [p,project,host,nominationId,ownerUid,epoch,changedAt,candidateUid,codeHash,emailHash,authTime,issued,expires]=v;
  const t={ownerUid,epoch,changedAt},n=now();
  if(p!==purpose||project!==PROJECT_ID||host!==HOST||!id(nominationId)||!tenure(t)||!uid(candidateUid)||candidateUid===ownerUid||candidateUid===ADMIN_UID||
    ![codeHash,emailHash].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x))||![authTime,issued,expires,n].every(pos)||
    authTime<=changedAt||authTime>issued||issued>n||n>=expires||expires-issued>90||expires>authTime+300)return null;
  return {nominationId,t,candidateUid,codeHash,emailHash,authTime,expires};
 }catch{return null;}
}
async function prepare(request,env,db,key,d){
 if(!exact(d,['action','nominationId','code','tenure'])||!id(d.nominationId)||typeof d.code!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(d.code)||!tenure(d.tenure))return invalid();
 const t=d.tenure,a=await candidateContext(request,env,t,true);
 if(!a)return denied();
 const codeHash=hash('code',d.nominationId,t,d.code),emailHash=hash('email',d.nominationId,t,a.address);
 const rows=await readOwnerDirectoryRows(db,`SELECT nomination_id,expires_at FROM preview_owner_nominations n
   WHERE nomination_id=? AND nominated_by=? AND candidate_uid=? AND code_hash=? AND email_hash=? AND state='accepted'
    AND created_at>? AND accepted_at>=created_at AND accepted_at<expires_at AND expires_at>unixepoch()
    AND NOT EXISTS(SELECT 1 FROM preview_owner_transfer_receipts r WHERE r.nomination_id=n.nomination_id)`,
    [d.nominationId,t.ownerUid,a.uid,codeHash,emailHash,t.changedAt],'',a.fence);
 if(!rows)return denied();
 if(rows.length!==1||rows[0].nomination_id!==d.nominationId||!pos(rows[0].expires_at))return conflict();
 const issued=now(),expires=Math.min(issued+90,a.authTime+300,a.tokenExp,rows[0].expires_at);
 if(issued<a.fence.notBefore||issued>a.fence.deadline||expires<=issued)return denied();
 const body=Buffer.from(JSON.stringify([purpose,PROJECT_ID,HOST,d.nominationId,t.ownerUid,t.epoch,t.changedAt,a.uid,codeHash,emailHash,a.authTime,issued,expires])).toString('base64url');
 return safe({nominationId:d.nominationId,consent:body+'.'+createHmac('sha256',key).update(body).digest('base64url'),expiresAt:expires});
}
async function commit(request,env,db,key,d,reservationGuard){
 const v=await verifyOwnerDirectoryRead(request,env,d,{commit:['action','operationId','nominationId','consent']});
 if(!v)return denied();
 const {payload,fence}=v,a=readConsent(key,payload.consent);
 if(!a||!id(payload.operationId)||payload.nominationId!==a.nominationId||a.t.ownerUid!==fence.uid||a.t.epoch!==fence.epoch||a.t.changedAt!==fence.changedAt||fence.epoch>=Number.MAX_SAFE_INTEGER)return denied();
 const account=await readRuntimeOwnerAccount(request,env,a.candidateUid,true),finished=now();
 if(!account||account.projectId!==PROJECT_ID||account.uid!==a.candidateUid||account.disabled!==false||account.emailVerified!==true||!email(account.email)||
   !pos(account.validSince)||a.authTime<=account.validSince||!pos(account.checkedAt)||account.checkedAt<fence.notBefore||account.checkedAt>finished||
   finished<fence.notBefore||finished>fence.deadline||finished>=a.expires||hash('email',a.nominationId,a.t,email(account.email))!==a.emailHash)return denied();
 const deadline=Math.min(fence.deadline,a.expires-1),args=ownerDraftFenceBindings({...fence,deadline});
 if(!args||now()>deadline||typeof db.batch!=='function')return denied();
 const op=payload.operationId,nextEpoch=fence.epoch+1;
 // Optional trusted offline coordinator, never parsed from client JSON or env.
 if(reservationGuard!==undefined){
  if(typeof reservationGuard!=='function'||!await reservationGuard({operationId:op,nominationId:a.nominationId,candidateUid:a.candidateUid,ownerUid:fence.uid,epoch:fence.epoch,changedAt:fence.changedAt})||now()>deadline)return denied();
 }
 // CHECK(allowed=1) aborts the batch on any mismatch, including a restored
 // authority row with retained receipts. No UPDATE can run without its receipt.
 const results=await db.batch([
  db.prepare(`INSERT INTO preview_owner_transfer_receipts(operation_id,nomination_id,old_uid,new_uid,old_epoch,new_epoch,old_changed_at,transferred_at,allowed)
   SELECT ?,?,?,?,?,?,?,unixepoch(),CASE WHEN ${OWNER_FENCE}
    AND unixepoch()>? AND (SELECT COUNT(*) FROM preview_owner_transfer_receipts)=?
    AND (?=1 OR EXISTS(SELECT 1 FROM preview_owner_transfer_receipts WHERE new_epoch=? AND new_uid=? AND transferred_at=?))
    AND EXISTS(SELECT 1 FROM preview_owner_nominations WHERE nomination_id=? AND nominated_by=? AND candidate_uid=? AND code_hash=? AND email_hash=?
      AND state='accepted' AND created_at>? AND accepted_at>=created_at AND accepted_at<expires_at AND expires_at>unixepoch())
    THEN 1 ELSE 0 END`).bind(op,a.nominationId,fence.uid,a.candidateUid,fence.epoch,nextEpoch,fence.changedAt,...args,
      fence.changedAt,fence.epoch-1,fence.epoch,fence.epoch,fence.uid,fence.changedAt,a.nominationId,fence.uid,a.candidateUid,a.codeHash,a.emailHash,fence.changedAt),
  db.prepare(`UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=?,changed_at=(SELECT transferred_at FROM preview_owner_transfer_receipts WHERE operation_id=?)
    WHERE singleton_id=1 AND ${OWNER_FENCE}
    AND EXISTS(SELECT 1 FROM preview_owner_transfer_receipts WHERE operation_id=? AND nomination_id=? AND old_uid=? AND old_epoch=? AND old_changed_at=? AND new_uid=? AND new_epoch=?)`)
    .bind(a.candidateUid,nextEpoch,op,...args,op,a.nominationId,fence.uid,fence.epoch,fence.changedAt,a.candidateUid,nextEpoch),
  db.prepare(`SELECT CASE WHEN changes()=1 AND unixepoch() BETWEEN ? AND ? AND (SELECT COUNT(*) FROM preview_owner_authority)=1
    AND EXISTS(SELECT 1 FROM preview_owner_authority a JOIN preview_owner_transfer_receipts r
     ON a.owner_uid=r.new_uid AND a.authority_epoch=r.new_epoch AND a.changed_at=r.transferred_at
     WHERE a.singleton_id=1 AND r.operation_id=? AND r.nomination_id=? AND r.old_uid=? AND r.old_epoch=? AND r.new_uid=? AND r.new_epoch=?)
    THEN 1 ELSE json('') END AS transferred`).bind(fence.notBefore,deadline,op,a.nominationId,fence.uid,fence.epoch,a.candidateUid,nextEpoch)
 ]);
 if(!Array.isArray(results)||results.length!==3||results.some(r=>r?.success!==true)||results[0].meta?.changes!==1||results[1].meta?.changes!==1||
    results[2].results?.length!==1||results[2].results[0].transferred!==1)throw Error('TRANSFER_UNCONFIRMED');
 return safe({operationId:op,nominationId:a.nominationId,newEpoch:nextEpoch,transferRecorded:true,nominationConsumed:true});
}
export async function rehearseRuntimeTransfer85({request,env},reservationGuard){
 try{
  if(env?.TEST_ONLY_OWNER_TRANSFER_REHEARSAL!=='true'||!ownerNominationTenurePilot(env)||env.PHASE8B_OWNER_NOMINATION_ENABLED!=='true'||env.PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED!=='true'||
     env.PHASE4_STAGING_HOSTNAME!==HOST||!isApprovedPhase4StagingHost(request,env))return denied();
  const key=keyFor(env);if(!key)return denied();
  const bad=checkRequest(request);if(bad)return bad;
  if(new URL(request.url).search)return invalid();
  const bound=bindStagingDatabaseForRequest(env,request);requireStaging(bound);
  let d;try{d=await smallJson(request);}catch{return invalid();}
  if(d.action==='prepare-transfer')return await prepare(request,env,bound.AUTH_DB,key,d);
  if(d.action==='commit')return await commit(request,env,bound.AUTH_DB,key,d,reservationGuard);
  return invalid();
 }catch{return json({error:'TRANSFER_UNCONFIRMED'},503);}
}
