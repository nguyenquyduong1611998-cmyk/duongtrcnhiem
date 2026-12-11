// PR86: opt-in fail-closed cutover admission. Never writes D1 or config.
// Operator checkpoint must be retained independently of D1 backups and code rollbacks.
import {ADMIN_UID,PROJECT_ID} from './auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,approvedOwnerRuntimeHost} from './phase4-host-guard.mjs';
export const ownerCutoverConfigured=env=>env?.PHASE8B_OWNER_CUTOVER_LOCK!==undefined||env?.PHASE8B_OWNER_CUTOVER_CHECKPOINT!==undefined||env?.PHASE12B_OWNER_CHECKPOINT_FLOOR!==undefined;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const digestOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const now=()=>Math.floor(Date.now()/1000);
// Deliberate bounded history; a longer chain needs a separately reviewed policy.
const MAX_EPOCH=100;
const sql=`SELECT a.singleton_id,a.owner_uid,a.authority_epoch,a.changed_at,
 r.operation_id,r.nomination_id,r.old_uid,r.new_uid,r.old_epoch,r.new_epoch,r.old_changed_at,r.transferred_at,r.allowed,
 n.nominated_by,n.candidate_uid,n.state AS nomination_state,n.created_at,n.accepted_at,n.expires_at,n.code_hash,n.email_hash
 FROM preview_owner_authority a LEFT JOIN preview_owner_transfer_receipts r ON 1=1
 LEFT JOIN preview_owner_nominations n ON n.nomination_id=r.nomination_id
 ORDER BY r.new_epoch LIMIT 101`;
export async function readCutoverAuthority(request,env,db){
 try{
  const runtimeHost=approvedOwnerRuntimeHost(request,env);
  if(env?.PHASE8B_OWNER_CUTOVER_LOCK!=='locked'||env.PHASE8B_OWNER_AUTHORITY_MODE!=='draft-write-pilot'||
     !runtimeHost||!db?.prepare||db!==(runtimeHost===HOST?env.AUTH_DB_PREVIEW:env.AUTH_DB))return null;
  const raw=env.PHASE8B_OWNER_CUTOVER_CHECKPOINT;
  // Optional independently supplied floor: presence alone permanently fences
  // legacy paths while retained. Empty/mismatched values deny, never fallback.
  // This cannot protect rollback to older binaries or rollback of both values.
  if(env.PHASE12B_OWNER_CHECKPOINT_FLOOR!==undefined&&env.PHASE12B_OWNER_CHECKPOINT_FLOOR!==raw)return null;
  if(typeof raw!=='string'||raw.length>256)return null;
  const parts=raw.split(':');if(parts.length!==4)return null;
  const [epochText,owner,changedText,expectedHash]=parts,epoch=Number(epochText),changedAt=Number(changedText);
  if(!positive(epoch)||epoch>MAX_EPOCH||String(epoch)!==epochText||!uid(owner)||!positive(changedAt)||String(changedAt)!==changedText||!digestOK(expectedHash))return null;
  const start=now(),r=await db.prepare(sql).all(),end=now(),rows=r?.results;
  if(!positive(start)||end<start||end-start>5||changedAt>=start||r?.success!==true||!Array.isArray(rows)||rows.length!==Math.max(1,epoch-1)||
    rows.some(x=>!x||x.singleton_id!==1||x.owner_uid!==owner||x.authority_epoch!==epoch||x.changed_at!==changedAt))return null;
  const history=[],operations=new Set(),nominations=new Set();
  let prevUid=ADMIN_UID,prevTime=null;
  if(epoch===1){
   if(owner!==ADMIN_UID||rows[0].operation_id!==null||rows[0].nomination_id!==null)return null;
  }else{
   for(let i=0;i<rows.length;i++){
    const x=rows[i];
    if(!id(x.operation_id)||!id(x.nomination_id)||operations.has(x.operation_id)||nominations.has(x.nomination_id)||
       x.old_uid!==prevUid||!uid(x.new_uid)||x.new_uid===x.old_uid||x.old_epoch!==i+1||x.new_epoch!==i+2||x.allowed!==1||
       !positive(x.old_changed_at)||(prevTime!==null&&x.old_changed_at!==prevTime)||!positive(x.transferred_at)||x.transferred_at<=x.old_changed_at||
       x.nominated_by!==x.old_uid||x.candidate_uid!==x.new_uid||x.nomination_state!=='accepted'||
       !positive(x.created_at)||x.created_at<=x.old_changed_at||!positive(x.accepted_at)||x.accepted_at<x.created_at||x.accepted_at>x.transferred_at||
       !positive(x.expires_at)||x.expires_at!==x.created_at+1800||x.expires_at<=x.transferred_at||!digestOK(x.code_hash)||!digestOK(x.email_hash))return null;
    history.push([x.operation_id,x.nomination_id,x.old_uid,x.new_uid,x.old_epoch,x.new_epoch,x.old_changed_at,x.transferred_at,x.created_at,x.accepted_at,x.expires_at,x.code_hash,x.email_hash]);
    operations.add(x.operation_id);nominations.add(x.nomination_id);prevUid=x.new_uid;prevTime=x.transferred_at;
   }
   if(prevUid!==owner||prevTime!==changedAt)return null;
  }
  const bytes=new TextEncoder().encode(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,runtimeHost,owner,epoch,changedAt,history]));
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==expectedHash||now()<end||now()-start>5)return null;
  return {success:true,results:[{singleton_id:1,owner_uid:owner,authority_epoch:epoch,changed_at:changedAt}]};
 }catch{return null;}
}
