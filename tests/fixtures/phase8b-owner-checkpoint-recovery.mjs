// PR87 OFFLINE ONLY. Separate local SQLite file models a trusted checkpoint
// service with atomic compare-and-append, not a deployed control plane.
import {DatabaseSync} from 'node:sqlite';
import {ADMIN_UID,PROJECT_ID} from '../../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../../functions/_shared/phase4-host-guard.mjs';
import {inspectTransferHistory86} from './phase8b-owner-rollback-checkpoint.mjs';
const pos=n=>Number.isSafeInteger(n)&&n>0;
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(o,ks)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===ks.slice().sort().join(',');
const same=(a,b)=>!!a&&!!b&&a.uid===b.uid&&a.epoch===b.epoch&&a.changedAt===b.changedAt&&a.historyDigest===b.historyDigest;
const validTuple=t=>!!t&&uid(t.uid)&&pos(t.epoch)&&pos(t.changedAt)&&hash(t.historyDigest)&&(t.epoch!==1||t.uid===ADMIN_UID);
const tuple=t=>({uid:t.uid,epoch:t.epoch,changedAt:t.changedAt,historyDigest:t.historyDigest});
const validIntent=(i,t)=>exact(i,['operationId','nominationId','candidateUid'])&&id(i.operationId)&&id(i.nominationId)&&uid(i.candidateUid)&&i.candidateUid!==t.uid&&i.candidateUid!==ADMIN_UID;
function validState(s){
 return exact(s,['revision','project','host','phase','uid','epoch','changedAt','historyDigest','intent'])&&pos(s.revision)&&s.project===PROJECT_ID&&s.host===HOST&&validTuple(s)&&
   ((s.phase==='ready'&&s.intent===null)||(['transition','dispatched'].includes(s.phase)&&validIntent(s.intent,s)));
}
function open(path,create){
 // Test fixture callers supply an isolated temporary file, never remote D1.
 if(typeof path!=='string'||path===':memory:')throw Error('SEPARATE_FILE_REQUIRED');
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  if(create)db.exec(`CREATE TABLE checkpoint_journal(revision INTEGER PRIMARY KEY CHECK(revision>0), state TEXT NOT NULL CHECK(json_valid(state)));
   CREATE TRIGGER checkpoint_no_update BEFORE UPDATE ON checkpoint_journal BEGIN SELECT RAISE(ABORT,'append only'); END;
   CREATE TRIGGER checkpoint_no_delete BEFORE DELETE ON checkpoint_journal BEGIN SELECT RAISE(ABORT,'append only'); END;`);
  const read=()=>{
   const row=db.prepare('SELECT revision,state FROM checkpoint_journal ORDER BY revision DESC LIMIT 1').get();
   if(!row)return null;
   const s=JSON.parse(row.state);
   if(!validState(s)||s.revision!==row.revision)throw Error('CHECKPOINT_INVALID');
   return Object.freeze({...s,intent:s.intent?Object.freeze({...s.intent}):null});
  };
  const append=(expected,next)=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const current=read();
    if((current?.revision??0)!==expected||!validState(next)||next.revision!==expected+1)throw Error('CHECKPOINT_CONFLICT');
    if(!current){
     if(expected!==0||next.phase!=='ready'||next.epoch!==1)throw Error('CHECKPOINT_BOOTSTRAP_INVALID');
    }else if(current.phase==='ready'){
     if(next.phase!=='transition'||!same(current,next))throw Error('CHECKPOINT_TRANSITION_INVALID');
    }else if(current.phase==='transition'&&next.phase==='dispatched'){
     if(!same(current,next)||JSON.stringify(current.intent)!==JSON.stringify(next.intent))throw Error('CHECKPOINT_DISPATCH_INVALID');
    }else{
     if(next.phase!=='ready'||next.epoch!==current.epoch+1||next.uid!==current.intent.candidateUid||next.changedAt<=current.changedAt)throw Error('CHECKPOINT_FINALIZE_INVALID');
    }
    db.prepare('INSERT INTO checkpoint_journal(revision,state) VALUES(?,?)').run(next.revision,JSON.stringify(next));
    db.exec('COMMIT');return read();
   }catch(e){db.exec('ROLLBACK');throw e;}
  };
  return {read,append,close:()=>db.close()};
 }catch(e){db.close();throw e;}
}
// Creation is strict one-time; reopen does not create missing schema or enroll
// from a target snapshot. A missing/empty store is never an OFF fallback.
export const createCheckpointStore87=path=>open(path,true);
export const reopenCheckpointStore87=path=>open(path,false);
export async function enroll87(store,target){
 const h=await inspectTransferHistory86(target);
 if(!h||h.epoch!==1||h.uid!==ADMIN_UID||store.read()!==null)throw Error('ENROLL_DENIED');
 return store.append(0,{revision:1,project:PROJECT_ID,host:HOST,phase:'ready',...tuple(h),intent:null});
}
export async function reserve87(store,target,expectedRevision,intent){
 const cp=store.read();
 if(!cp||cp.phase!=='ready'||cp.revision!==expectedRevision||!validIntent(intent,cp))throw Error('RESERVE_DENIED');
 const h=await inspectTransferHistory86(target);
 if(!same(cp,h))throw Error('RESERVE_HISTORY_MISMATCH');
 return store.append(expectedRevision,{...cp,revision:expectedRevision+1,phase:'transition',intent:{...intent}});
}
// Never retry a transfer or reset to the old ready checkpoint automatically.
// Only exact successor evidence permits recovery. Otherwise remain locked.
export async function reconcile87(store,target,expectedRevision){
 try{
  const cp=store.read();
  if(!cp||!['transition','dispatched'].includes(cp.phase)||cp.revision!==expectedRevision)return null;
  const h=await inspectTransferHistory86(target,{includeRecoveryEvidence:true});
  if(!h||h.epoch!==cp.epoch+1||h.uid!==cp.intent.candidateUid||h.changedAt<=cp.changedAt||h.previousHistoryDigest!==cp.historyDigest||
    h.lastOperationId!==cp.intent.operationId||h.lastNominationId!==cp.intent.nominationId)return null;
  return store.append(expectedRevision,{...cp,...tuple(h),revision:expectedRevision+1,phase:'ready',intent:null});
 }catch{return null;}
}
export async function decide87(store,target,mode){
 const deny=()=>Object.freeze({allowLegacy:false,allowPilot:false,authorityGranted:false});
 try{
  if(mode!=='draft-write-pilot')return deny();
  const a=store.read();
  if(!a||a.phase!=='ready')return deny();
  const h=await inspectTransferHistory86(target),b=store.read();
  if(!b||b.phase!=='ready'||a.revision!==b.revision||!same(a,b)||!same(a,h))return deny();
  return Object.freeze({allowLegacy:false,allowPilot:true,authorityGranted:false});
 }catch{return deny();}
}

// PR89: consume a single durable dispatch right before attempting target D1.
// The caller is the trusted offline coordinator, after identity/consent checks.
// No expiry-based reset: an ambiguous or failed target write stays locked.
export async function claimDispatch89(store,target,expectedRevision,expected){
 try{
  const cp=store.read();
  if(!cp||cp.phase!=='transition'||cp.revision!==expectedRevision||cp.epoch>=100||
    !exact(expected,['operationId','nominationId','candidateUid','ownerUid','epoch','changedAt'])||
    cp.intent.operationId!==expected.operationId||cp.intent.nominationId!==expected.nominationId||
    cp.intent.candidateUid!==expected.candidateUid||cp.uid!==expected.ownerUid||cp.epoch!==expected.epoch||cp.changedAt!==expected.changedAt)return null;
  const h=await inspectTransferHistory86(target);
  if(!same(cp,h))return null;
  return store.append(expectedRevision,{...cp,revision:expectedRevision+1,phase:'dispatched'});
 }catch{return null;}
}
