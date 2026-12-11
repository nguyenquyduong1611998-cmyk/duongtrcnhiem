// PR86 OFFLINE ONLY: model an independent, operator-controlled checkpoint.
// No live binding, secret, migration or runtime authorization is introduced.
import {createHash} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,PHASE4_PINNED_STAGING_HOST} from '../../functions/_shared/phase4-host-guard.mjs';
const pos=n=>Number.isSafeInteger(n)&&n>0;
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const MAX_RECEIPTS=99;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const validTuple=x=>exact(x,['uid','epoch','changedAt'])&&uid(x.uid)&&pos(x.epoch)&&pos(x.changedAt)&&(x.epoch!==1||x.uid===ADMIN_UID);
const validCheckpoint=x=>exact(x,['project','host','phase','uid','epoch','changedAt','historyDigest'])&&x.project===PROJECT_ID&&x.host===HOST&&['ready','transition'].includes(x.phase)&&validTuple({uid:x.uid,epoch:x.epoch,changedAt:x.changedAt})&&typeof x.historyDigest==='string'&&/^[a-f0-9]{64}$/.test(x.historyDigest);
const same=(a,b)=>a.uid===b.uid&&a.epoch===b.epoch&&a.changedAt===b.changedAt&&a.historyDigest===b.historyDigest;
const denied=reason=>Object.freeze({allowLegacy:false,allowPilot:false,authorityGranted:false,reason});
// Read singleton, entire bounded receipt chain and nomination linkage in one
// statement. Never use a count or latest row as the sole history evidence.
export async function inspectTransferHistory86(db,{includeRecoveryEvidence=false,host=HOST}={}){
 try{
  if(host!==HOST&&host!==PHASE4_PINNED_STAGING_HOST)return null;
  const result=await db.prepare(`SELECT a.singleton_id,a.owner_uid,a.authority_epoch,a.changed_at,
   r.operation_id,r.nomination_id,r.old_uid,r.new_uid,r.old_epoch,r.new_epoch,r.old_changed_at,r.transferred_at,r.allowed,
   n.nominated_by,n.candidate_uid,n.created_at,n.accepted_at,n.expires_at,n.state,n.code_hash,n.email_hash
   FROM preview_owner_authority a LEFT JOIN preview_owner_transfer_receipts r ON 1=1
   LEFT JOIN preview_owner_nominations n ON n.nomination_id=r.nomination_id
   ORDER BY r.new_epoch LIMIT 101`).all();
  const rows=result?.results;
  if(result?.success!==true||!Array.isArray(rows)||rows.length===0||rows.length>MAX_RECEIPTS)return null;
  const first=rows[0],tuple={uid:first.owner_uid,epoch:first.authority_epoch,changedAt:first.changed_at};
  if(!validTuple(tuple)||tuple.epoch>MAX_RECEIPTS+1||rows.some(r=>r.singleton_id!==1||r.owner_uid!==tuple.uid||r.authority_epoch!==tuple.epoch||r.changed_at!==tuple.changedAt))return null;
  const chain=[];
  if(tuple.epoch===1){
   if(rows.length!==1||first.operation_id!==null||first.nomination_id!==null)return null;
  }else{
   if(rows.length!==tuple.epoch-1)return null;
   let previous={uid:ADMIN_UID,epoch:1,changedAt:first.old_changed_at};
   const ops=new Set(),noms=new Set();
   for(const r of rows){
    if(!id(r.operation_id)||!id(r.nomination_id)||ops.has(r.operation_id)||noms.has(r.nomination_id)||
      !uid(r.new_uid)||r.new_uid===r.old_uid||r.old_uid!==previous.uid||r.old_epoch!==previous.epoch||r.old_changed_at!==previous.changedAt||
      r.new_epoch!==r.old_epoch+1||!pos(r.old_changed_at)||!pos(r.transferred_at)||r.transferred_at<=r.old_changed_at||r.allowed!==1||
      r.nominated_by!==r.old_uid||r.candidate_uid!==r.new_uid||r.state!=='accepted'||
      ![r.created_at,r.accepted_at,r.expires_at].every(pos)||r.created_at<=r.old_changed_at||r.accepted_at<r.created_at||
      r.transferred_at<r.accepted_at||r.transferred_at>=r.expires_at||r.expires_at!==r.created_at+1800||
      ![r.code_hash,r.email_hash].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))return null;
    ops.add(r.operation_id);noms.add(r.nomination_id);
    chain.push([r.operation_id,r.nomination_id,r.old_uid,r.new_uid,r.old_epoch,r.new_epoch,r.old_changed_at,r.transferred_at,r.created_at,r.accepted_at,r.expires_at,r.code_hash,r.email_hash]);
    previous={uid:r.new_uid,epoch:r.new_epoch,changedAt:r.transferred_at};
   }
   if(previous.uid!==tuple.uid||previous.epoch!==tuple.epoch||previous.changedAt!==tuple.changedAt)return null;
  }
  const resultTuple={...tuple,historyDigest:digest(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,host,tuple.uid,tuple.epoch,tuple.changedAt,chain])};
  if(!includeRecoveryEvidence)return Object.freeze(resultTuple);
  const last=chain.at(-1);
  return Object.freeze({...resultTuple,lastOperationId:last?.[0]??null,lastNominationId:last?.[1]??null,
   previousHistoryDigest:last?digest(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,host,last[2],last[4],last[6],chain.slice(0,-1)]):null});
 }catch{return null;}
}
// Checkpoint comes from an independent trusted control plane, NOT D1 or the
// caller. A transition reservation denies both modes until reconciled.
// This is a decision model, not a real control-plane implementation.
export async function decideRollback86(db,mode,readCheckpoint){
 try{
  if(typeof readCheckpoint!=='function')return denied('checkpoint-unavailable');
  const a=await readCheckpoint();
  if(!validCheckpoint(a)||a.phase!=='ready')return denied('checkpoint-unavailable-or-transition');
  const snapshot=Object.freeze({...a});
  const history=await inspectTransferHistory86(db);
  const b=await readCheckpoint();
  if(!validCheckpoint(b)||b.phase!=='ready'||!same(snapshot,b))return denied('checkpoint-changed');
  if(!history||!same(snapshot,history))return denied('history-mismatch');
  // Once the external checkpoint is installed, OFF is never a recovery path,
  // including epoch 1; recovery must use a separately reviewed procedure.
  if(mode!=='draft-write-pilot')return denied('legacy-or-unknown-mode');
  return Object.freeze({allowLegacy:false,allowPilot:true,authorityGranted:false,reason:'consistent-checkpoint'});
 }catch{return denied('checkpoint-unavailable');}
}
