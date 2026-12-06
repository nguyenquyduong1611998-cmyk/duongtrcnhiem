import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixture,UID,OTHER,PROJECT} from './support/phase12b-password-recovery-fixture.mjs';
const OP='fixture-op-a';
const proof=(r,overrides={})=>({uid:r.uid,project:PROJECT,provider:'password',checkedByTrustedAdapter:true,notRevoked:true,epoch:r.epoch,authTime:103,issuedAt:104,expiresAt:200,...overrides});
function fixture(t){const f=openFixture();t.after(()=>f.close());f.seed();return f;}
test('account freeze and intent are atomic when interrupted',t=>{
 const f=fixture(t),before=f.read(UID),scores=f.scores();
 assert.throws(()=>f.freeze(UID,OP,0,100,{interrupt:true}),/INTERRUPT_BEFORE_INTENT/);
 assert.deepEqual(f.read(UID),before);assert.equal(f.intent(OP),null);assert.deepEqual(f.scores(),scores);
 assert.equal(f.freeze(UID,OP,0,100).mode,'frozen');assert.equal(f.intent(OP).state,'pending');
 assert.deepEqual(f.fkErrors(),[]);
});
test('duplicate operation, stale revision and cross-account operation ID are denied',t=>{
 const f=fixture(t);f.freeze(UID,OP,0,100);
 assert.equal(f.freeze(UID,OP,0,100),null);assert.equal(f.freeze(UID,'fixture-op-b',0,101),null);
 assert.throws(()=>f.freeze(OTHER,OP,0,101),/INTENT_ID_CONFLICT/);
 assert.equal(f.read(OTHER).mode,'legacy');assert.equal(f.read(UID).epoch,1);
 assert.equal(f.effects(),0);
});
test('provider commit followed by interruption survives actual close and reopen without duplicate effects',()=>{
 const dir=mkdtempSync(join(tmpdir(),'auth-fixture-')),local=join(dir,'local.db'),remote=join(dir,'provider.db');
 let f;
 try{
  f=openFixture(local,remote);f.seed();const scores=f.scores();f.freeze(UID,OP,0,100);
  assert.throws(()=>f.simulateProvider(OP,101,{interrupt:true}),/INTERRUPT_AFTER_PROVIDER_COMMIT/);
  assert.equal(f.effects(),1);assert.equal(f.read(UID).mode,'frozen');f.close();f=null;
  f=openFixture(local,remote);assert.equal(f.intent(OP).state,'pending');assert.equal(f.effects(),1);
  assert.equal(f.simulateProvider(OP,101),false);assert.equal(f.reconcile(OP,102).mode,'managed');
  assert.equal(f.reconcile(OP,103),null);assert.equal(f.effects(),1);assert.equal(f.intent(OP).state,'activated');
  assert.deepEqual(f.scores(),scores);assert.deepEqual(f.fkErrors(),[]);
 }finally{try{f?.close();}finally{rmSync(dir,{recursive:true,force:true});}}
});
test('activation update and ledger are atomic when interrupted',t=>{
 const f=fixture(t);f.freeze(UID,OP,0,100);f.simulateProvider(OP,101);
 assert.throws(()=>f.reconcile(OP,102,{interrupt:true}),/INTERRUPT_BEFORE_ACTIVATION_LEDGER/);
 assert.equal(f.read(UID).mode,'frozen');assert.equal(f.intent(OP).state,'pending');assert.equal(f.effects(),1);
 assert.equal(f.reconcile(OP,102).mode,'managed');assert.equal(f.intent(OP).state,'activated');
});
test('missing or incomplete provider evidence never activates a frozen account',t=>{
 const f=fixture(t);f.freeze(UID,OP,0,100);assert.equal(f.reconcile(OP,102),null);
 assert.equal(f.simulateProvider(OP,101,{revoked:false}),true);assert.equal(f.reconcile(OP,102),null);
 assert.equal(f.read(UID).mode,'frozen');assert.equal(f.quarantine(OP,103).mode,'quarantined');
 assert.equal(f.simulateProvider(OP,104),false);assert.equal(f.reconcile(OP,105),null);
 assert.equal(f.read(UID).active,false);assert.equal(f.intent(OP).state,'quarantined');
});
test('mismatched provider identity fails closed without touching the other account',t=>{
 const f=fixture(t);f.freeze(UID,OP,0,100);f.simulateProvider(OP,101);
 f.provider.prepare('UPDATE receipts SET uid=? WHERE id=?').run(OTHER,OP);
 assert.equal(f.reconcile(OP,102),null);assert.equal(f.read(OTHER).mode,'legacy');
 assert.equal(f.quarantine(OP,103).mode,'quarantined');assert.deepEqual(f.fkErrors(),[]);
});
test('stale account revision blocks receipt processing and duplicate provider operation',t=>{
 const f=fixture(t);f.freeze(UID,OP,0,100);f.simulateProvider(OP,101);
 f.db.prepare('UPDATE accounts SET revision=revision+1 WHERE uid=?').run(UID);
 assert.equal(f.reconcile(OP,102),null);assert.equal(f.simulateProvider(OP,103),false);
 assert.equal(f.quarantine(OP,104),null);assert.equal(f.read(UID).mode,'frozen');assert.equal(f.effects(),1);
});
test('managed score write requires current proof and stops after quarantine; existing scores survive',t=>{
 const f=fixture(t),original=f.scores();const frozen=f.freeze(UID,OP,0,100);
 assert.equal(f.writeScore(UID,proof(frozen),105,'fixture-new',10),false);
 f.simulateProvider(OP,101);const managed=f.reconcile(OP,102);
 for(const bad of [{epoch:0},{authTime:102},{uid:OTHER},{provider:'custom'},{notRevoked:false}]){
  assert.equal(f.writeScore(UID,proof(managed,bad),105,'fixture-new',10),false);
 }
 assert.equal(f.writeScore(OTHER,proof(managed),105,'fixture-new',10),false);
 assert.equal(f.writeScore(UID,proof(managed),105,'fixture-new',10),true);
 assert.equal(f.writeScore(UID,proof(managed),105,'fixture-new',0),false);
 const q=f.quarantine(OP,110);assert.equal(q.epoch,2);assert.equal(q.active,false);
 assert.equal(f.writeScore(UID,proof(managed),111,'fixture-after',0),false);
 assert.deepEqual(f.scores().filter(x=>x.id!=='fixture-new'),original);
 assert.equal(f.scores().find(x=>x.id==='fixture-new').score,10);
 assert.deepEqual(f.fkErrors(),[]);
});
