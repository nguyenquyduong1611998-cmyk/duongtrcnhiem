import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const legacy={accounts:'tinhoc490_accounts_v1',topics:'tinhoc490_topics_v1',attempts:'tinhoc490_attempts_v1',session:'tinhoc490_session_user_id_v1'};
const hints='td3:preview:account-hints:v1',session='td3:preview:session-hint:v1';
const student={id:'student_'+'a'.repeat(32),username:'test_hv_'+'b'.repeat(12),role:'student',active:true,password:'synthetic-secret',passwordHash:'synthetic-hash',fullName:'private-legacy-name',defaultUnit:'private-unit',createdAt:'old',updatedAt:'old',extra:'private-extra'};
const oldValues={[legacy.accounts]:JSON.stringify([student]),[legacy.topics]:'[{"correctIndex":1}]',[legacy.attempts]:'[{"score10":10}]',[legacy.session]:student.id};
async function fixture(hostname=host,flag='true',env=undefined){
 const {outputFiles}=await build({entryPoints:['src/utils/storage.ts'],bundle:true,write:false,format:'cjs',platform:'browser',define:{'import.meta.env.VITE_FIREBASE_ENV':env===undefined?'undefined':JSON.stringify(env),'import.meta.env.VITE_PHASE8B_PAUSE_LEGACY_FIRESTORE':JSON.stringify(flag)}});
 const data=new Map(Object.entries(oldValues)),access=[];
 const localStorage={getItem:k=>{access.push(['get',k]);return data.get(k)??null;},setItem:(k,v)=>{access.push(['set',k]);data.set(k,v);},removeItem:k=>{access.push(['remove',k]);data.delete(k);}};
 const module={exports:{}};
 runInNewContext(outputFiles[0].text,{module,exports:module.exports,window:{location:{hostname}},localStorage});
 return {api:module.exports,data,access};
}
const plain=v=>JSON.parse(JSON.stringify(v));
function legacyUnchanged(f){for(const [key,value] of Object.entries(oldValues))assert.equal(f.data.get(key),value);assert.equal(f.access.some(([,key])=>Object.values(legacy).includes(key)),false);}
test('paused exact Preview starts without touching old credentials, answers, results or session',async()=>{
 const f=await fixture();const list=f.api.loadAccounts();
 assert.equal(list.length,1);assert.equal(list[0].id,'acc-admin-01');assert.equal(list[0].password,'');assert.equal(Object.hasOwn(list[0],'passwordHash'),false);
 assert.deepEqual(plain(f.api.loadTopics()),[]);assert.deepEqual(plain(f.api.loadAttempts()),[]);assert.equal(f.api.loadSessionUserId(),null);
 legacyUnchanged(f);
});
test('real cache writer projects only DEMO hints and canonical passwordless Admin',async()=>{
 const f=await fixture();
 f.api.saveAccounts([student,{...student,id:'student_'+'c'.repeat(32),username:'test_hv_'+'d'.repeat(12),active:false},{...student,role:'admin'},{...student,id:'legacy-id',username:'legacy-user'},student]);
 const raw=f.data.get(hints),list=JSON.parse(raw);
 assert.equal(list.length,2);assert.equal(list[1].id,student.id);assert.equal(list[1].username,student.username);
 for(const forbidden of ['synthetic-secret','synthetic-hash','passwordHash','private-legacy-name','private-unit','private-extra','legacy-user'])assert.equal(raw.includes(forbidden),false);
 assert.equal(list.every(x=>x.password===''),true);
 assert.deepEqual(plain(f.api.loadAccounts()),list);legacyUnchanged(f);
});
test('malformed or poisoned cache is projected on read without local authority',async()=>{
 const f=await fixture();f.data.set(hints,'{broken');assert.equal(f.api.loadAccounts().length,1);
 f.data.set(hints,JSON.stringify([{...student,role:'admin'},student,null,{...student,id:7}]));
 const list=f.api.loadAccounts();assert.equal(list.length,2);assert.equal(list[0].id,'acc-admin-01');assert.equal(list[1].role,'student');assert.equal(list[1].password,'');
 legacyUnchanged(f);
});
test('session hints use separate key, reject legacy IDs and logout preserves old data',async()=>{
 const f=await fixture();
 for(const id of ['legacy-id','acc-hv-01','student_bad']){f.api.saveSessionUserId(id);assert.equal(f.api.loadSessionUserId(),null);}
 for(const id of [student.id,'acc-admin-01']){f.api.saveSessionUserId(id);assert.equal(f.data.get(session),id);assert.equal(f.api.loadSessionUserId(),id);}
 f.api.saveSessionUserId(null);assert.equal(f.data.has(session),false);
 f.data.set(session,'legacy-id');assert.equal(f.api.loadSessionUserId(),null);legacyUnchanged(f);
});
test('old topic and attempt writes are suppressed only while paused',async()=>{
 const f=await fixture();f.api.saveTopics([{id:'fixture'}]);f.api.saveAttempts([{id:'fixture'}]);legacyUnchanged(f);
 assert.equal(f.access.length,0);
});
test('OFF and other hosts keep existing cache path unchanged',async()=>{
 for(const [h,flag,env] of [[host,'false','staging'],[host,'TRUE','staging'],['duongtrcnhiem-test.pages.dev','true','staging'],['example.invalid','true','production']]){
  const f=await fixture(h,flag,env);
  assert.equal(f.api.loadSessionUserId(),student.id);assert.equal(f.api.loadTopics()[0].correctIndex,1);assert.equal(f.api.loadAttempts()[0].score10,10);
  f.api.saveAccounts([student]);assert.equal(f.data.get(legacy.accounts),JSON.stringify([student]));assert.equal(f.data.has(hints),false);
 }
});
test('actual App cross-tab listener ignores legacy cache while paused and existing proof guards remain',()=>{
 const app=readFileSync('src/App.tsx','utf8');
 assert.match(app,/if\(legacyFirestorePaused\)\{\s*if\(e.key===PREVIEW_ACCOUNTS_CACHE_KEY\|\|e.key===null\)setAccounts\(loadAccounts\(\)\);\s*return;/);
 assert.ok(app.includes('hasPreviewStudentProof(verifiedDemoProof,firebaseUser,auth.currentUser'));
 assert.ok(app.includes('await verifyDirectGoogleAdmin(user, BOOTSTRAPPED_ADMIN_UID'));
 assert.ok(app.includes('await readPreviewStudentProof(user,username,requestController.signal)'));
 assert.ok(app.includes('legacyPasswordBlocked(directGoogleAdminEnabled)'));
});
