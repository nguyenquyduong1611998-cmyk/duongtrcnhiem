// Offline-only SQLite rehearsal. No Firebase SDK, network, actual credentials, or D1 binding.
// The provider DB simulates an independent system with an operation receipt; Firebase does
// not automatically provide this contract. Never use this helper in application runtime.
import {DatabaseSync} from 'node:sqlite';
import {transition,acceptsManagedProof} from './phase12b-managed-password-model.mjs';
export const UID='fixture_student_aaaaaaaaaaaa';
export const OTHER='fixture_student_bbbbbbbbbbbb';
export const PROJECT='fixture-staging';
const plain=r=>r?{...r}:null;
const tx=(db,fn)=>{
 db.exec('BEGIN IMMEDIATE');
 try{const value=fn();db.exec('COMMIT');return value;}
 catch(e){db.exec('ROLLBACK');throw e;}
};
export function openFixture(local=':memory:',remote=':memory:'){
 const db=new DatabaseSync(local),provider=new DatabaseSync(remote);
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS accounts(uid TEXT PRIMARY KEY,project TEXT NOT NULL,role TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('legacy','frozen','managed','quarantined')),
 active INTEGER NOT NULL CHECK(active IN (0,1)),epoch INTEGER NOT NULL,revision INTEGER NOT NULL,cutoff INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES accounts(uid),score INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS intents(id TEXT PRIMARY KEY,uid TEXT UNIQUE NOT NULL REFERENCES accounts(uid),
 frozen_revision INTEGER NOT NULL,epoch INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN ('pending','activated','quarantined')));
 `);
 provider.exec(`CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,uid TEXT NOT NULL,project TEXT NOT NULL,
 reset_at INTEGER NOT NULL,revoked INTEGER NOT NULL CHECK(revoked IN (0,1)));
 CREATE TABLE IF NOT EXISTS effects(id TEXT PRIMARY KEY REFERENCES receipts(id));`);
 provider.exec('PRAGMA foreign_keys=ON');
 const read=uid=>{const r=plain(db.prepare('SELECT * FROM accounts WHERE uid=?').get(uid));return r?{...r,active:r.active===1}:null;};
 const intent=id=>plain(db.prepare('SELECT * FROM intents WHERE id=?').get(id));
 const receipt=id=>plain(provider.prepare('SELECT * FROM receipts WHERE id=?').get(id));
 const persist=(before,after)=>{
  const r=db.prepare('UPDATE accounts SET mode=?,active=?,epoch=?,revision=?,cutoff=? WHERE uid=? AND revision=? AND epoch=? AND mode=? AND active=?')
    .run(after.mode,Number(after.active),after.epoch,after.revision,after.cutoff,before.uid,before.revision,before.epoch,before.mode,Number(before.active));
  if(r.changes!==1)throw Error('STALE_ACCOUNT');
 };
 const pending=id=>{
  const i=intent(id);if(!i||i.state!=='pending')return null;
  const r=read(i.uid);
  return r&&r.mode==='frozen'&&r.active&&r.revision===i.frozen_revision&&r.epoch===i.epoch?{i,r}:null;
 };
 function seed(){
  tx(db,()=>{
   for(const uid of [UID,OTHER])db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?)').run(uid,PROJECT,'student','legacy',1,0,0,0);
   db.prepare('INSERT INTO attempts VALUES (?,?,?)').run('fixture-result-a',UID,8);
   db.prepare('INSERT INTO attempts VALUES (?,?,?)').run('fixture-result-b',OTHER,9);
  });
 }
 function freeze(uid,id,expectedRevision,now,{interrupt=false}={}){
  if(!/^fixture-op-[a-z0-9]{1,32}$/.test(id))throw Error('INVALID_INTENT');
  return tx(db,()=>{
   const existing=intent(id);
   if(existing){if(existing.uid!==uid)throw Error('INTENT_ID_CONFLICT');return null;}
   const r=read(uid),n=transition(r,{action:'freeze',expectedRevision,now});
   if(!n)return null;
   persist(r,n);
   if(interrupt)throw Error('INTERRUPT_BEFORE_INTENT');
   db.prepare('INSERT INTO intents VALUES (?,?,?,?,?)').run(id,uid,n.revision,n.epoch,'pending');
   return n;
  });
 }
 // A simulated provider operation is deliberately separate from the local transaction.
 // No automatic retry after an uncertain external write; reconcile the mock receipt first.
 function simulateProvider(id,now,{interrupt=false,revoked=true}={}){
  const p=pending(id);
  if(!p||receipt(id)||!Number.isSafeInteger(now)||now<=p.r.cutoff||now>2147483647)return false;
  tx(provider,()=>{
   provider.prepare('INSERT INTO receipts VALUES (?,?,?,?,?)').run(id,p.r.uid,p.r.project,now,Number(revoked));
   provider.prepare('INSERT INTO effects VALUES (?)').run(id);
  });
  if(interrupt)throw Error('INTERRUPT_AFTER_PROVIDER_COMMIT');
  return true;
 }
 function reconcile(id,now,{interrupt=false}={}){
  return tx(db,()=>{
   const p=pending(id);if(!p)return null;
   const {i,r}=p,s=receipt(id);
   const evidence=s?{uid:s.uid,project:s.project,provider:'password',checkedByTrustedAdapter:true,
    disabled:false,passwordResetConfirmed:true,oldSessionsRevoked:s.revoked===1,resetAt:s.reset_at}:null;
   const n=transition(r,{action:'activate',expectedRevision:r.revision,now,providerEvidence:evidence});
   if(!n)return null; // Missing/invalid receipt: remain frozen, explicit quarantine available.
   persist(r,n);
   if(interrupt)throw Error('INTERRUPT_BEFORE_ACTIVATION_LEDGER');
   if(db.prepare("UPDATE intents SET state='activated' WHERE id=? AND state='pending' AND epoch=?").run(i.id,r.epoch).changes!==1)
    throw Error('STALE_INTENT');
   return n;
  });
 }
 function quarantine(id,now){
  return tx(db,()=>{
   const i=intent(id);if(!i||!['pending','activated'].includes(i.state))return null;
   const r=read(i.uid);
   if(!r||r.epoch!==i.epoch||r.revision!==i.frozen_revision+(i.state==='activated'?1:0)||
      r.mode!==(i.state==='activated'?'managed':'frozen'))return null;
   const n=transition(r,{action:'quarantine',expectedRevision:r.revision,now});if(!n)return null;
   persist(r,n);
   if(db.prepare("UPDATE intents SET state='quarantined' WHERE id=? AND state=? AND epoch=?").run(i.id,i.state,i.epoch).changes!==1)
    throw Error('STALE_INTENT');
   return n;
  });
 }
 function writeScore(uid,proof,now,id,score){
  return tx(db,()=>{
   const r=read(uid);if(!acceptsManagedProof(r,proof,now))return false;
   // Fence the write at the observed credential epoch/revision.
   return db.prepare("INSERT INTO attempts SELECT ?,uid,? FROM accounts WHERE uid=? AND mode='managed' AND active=1 AND revision=? AND epoch=? ON CONFLICT(id) DO NOTHING")
    .run(id,score,uid,r.revision,r.epoch).changes===1;
  });
 }
 return {db,provider,seed,read,intent,receipt,freeze,simulateProvider,reconcile,quarantine,writeScore,
  effects:()=>provider.prepare('SELECT COUNT(*) AS n FROM effects').get().n,
  scores:()=>db.prepare('SELECT * FROM attempts ORDER BY id').all().map(plain),
  fkErrors:()=>db.prepare('PRAGMA foreign_key_check').all(),
  close(){db.close();provider.close();}};
}
