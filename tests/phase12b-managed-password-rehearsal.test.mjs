import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transition,acceptsManagedProof} from './support/phase12b-managed-password-model.mjs';
const initial=()=>({uid:'fixture_student_aaaaaaaaaaaa',project:'fixture-staging',role:'student',mode:'legacy',active:true,epoch:0,revision:0,cutoff:0});
const freeze=r=>transition(r,{action:'freeze',expectedRevision:r.revision,now:100});
const evidence=r=>({uid:r.uid,project:r.project,provider:'password',checkedByTrustedAdapter:true,disabled:false,passwordResetConfirmed:true,oldSessionsRevoked:true,resetAt:101});
const activate=(r,p=evidence(r))=>transition(r,{action:'activate',expectedRevision:r.revision,now:102,providerEvidence:p});
const proof=r=>({uid:r.uid,project:r.project,provider:'password',checkedByTrustedAdapter:true,notRevoked:true,epoch:r.epoch,authTime:103,issuedAt:104,expiresAt:200});
test('freeze advances credential epoch and preserves UID and original fixture',()=>{
 const r=initial(),f=freeze(r);assert.equal(f.uid,r.uid);assert.equal(f.epoch,1);assert.equal(f.revision,1);
 assert.equal(f.mode,'frozen');assert.equal(r.mode,'legacy');assert.equal(r.epoch,0);
 assert.equal(transition(f,{action:'freeze',expectedRevision:0,now:101}),null);
});
test('activation requires same provider identity, reset, revocation, and trusted evidence',()=>{
 const f=freeze(initial()),e=evidence(f);
 for(const bad of [{uid:'fixture_student_bbbbbbbbbbbb'},{project:'fixture-other'},{provider:'google.com'},{checkedByTrustedAdapter:false},{disabled:true},{passwordResetConfirmed:false},{oldSessionsRevoked:false},{resetAt:100},{resetAt:103}]){
  assert.equal(activate(f,{...e,...bad}),null,JSON.stringify(bad));
 }
 assert.equal(activate(f,null),null);
 const m=activate(f);assert.equal(m.mode,'managed');assert.equal(m.uid,f.uid);assert.equal(m.epoch,f.epoch);assert.equal(m.cutoff,102);
});
test('stale revision, non-student, inactive and invalid clock deny transitions',()=>{
 const r=initial(),f=freeze(r);
 assert.equal(transition(f,{action:'activate',expectedRevision:0,now:102,providerEvidence:evidence(f)}),null);
 assert.equal(freeze({...r,role:'admin'}),null);assert.equal(freeze({...r,active:false}),null);
 assert.equal(transition(f,{action:'quarantine',expectedRevision:f.revision,now:99}),null);
 assert.equal(freeze({...r,epoch:2147483647}),null);
});
test('managed authorization denies legacy, frozen, disabled, and quarantined states',()=>{
 const r=initial(),f=freeze(r),m=activate(f),p=proof(m);
 assert.equal(acceptsManagedProof(m,p,105),true);
 for(const row of [r,f,{...m,active:false},{...m,mode:'quarantined'},{...m,role:'admin'}])assert.equal(acceptsManagedProof(row,p,105),false);
});
test('reject mismatched provider, UID, project, epoch, stale or revoked session',()=>{
 const m=activate(freeze(initial())),p=proof(m);
 for(const bad of [{provider:'custom'},{provider:'google.com'},{uid:'fixture_student_bbbbbbbbbbbb'},{project:'fixture-other'},{epoch:0},{authTime:102},{authTime:106},{issuedAt:102},{issuedAt:106},{expiresAt:105},{notRevoked:false},{checkedByTrustedAdapter:false},{authTime:'103'}]){
  assert.equal(acceptsManagedProof(m,{...p,...bad},105),false,JSON.stringify(bad));
 }
 assert.equal(acceptsManagedProof(m,null,105),false);
});
test('ambiguous external outcome can quarantine but never reopen legacy auth',()=>{
 for(const r of [freeze(initial()),activate(freeze(initial()))]){
  const q=transition(r,{action:'quarantine',expectedRevision:r.revision,now:110});
  assert.equal(q.active,false);assert.equal(q.epoch,r.epoch+1);
  for(const action of ['activate','freeze','rollback','restore-legacy'])assert.equal(transition(q,{action,expectedRevision:q.revision,now:111,providerEvidence:evidence(q)}),null);
  assert.equal(acceptsManagedProof(q,proof(r),111),false);
 }
});
test('existing source remains DEMO-only and release AUTH-01 remains blocked',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(read('functions/_shared/auth.mjs'),/NOT standard PBKDF2/);
 assert.match(read('functions/_shared/synthetic-quiz.mjs'),/sign_in_provider==='custom'/);
 assert.match(read('src/utils/serverlessAuth.ts'),/signInWithCustomToken/);
 const register=JSON.parse(read('tests/fixtures/phase12a-release-readiness.json'));
 assert.equal(register.gates.find(g=>g.id==='AUTH-01').status,'BLOCKED');
 assert.equal(register.deployAuthorized,false);assert.equal(register.releaseDecision,'NO_GO');
});
