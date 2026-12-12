import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as preflight} from '../functions/api/phase7/preflight.js';
import {onRequestPost as draftHandler} from '../functions/api/phase6/admin/drafts.js';
import {onRequestPost as publishHandler} from '../functions/api/phase6/admin/publish.js';
import {onRequestPost as demoDirectory} from '../functions/api/auth/admin/demo.js';
import {onRequestPost as unitDirectory} from '../functions/api/auth/admin/unit-accounts.js';
import {onRequestPost as inviteHandler} from '../functions/api/auth/admin/preview-invite.js';
import {onRequestPost as observerHandler} from '../functions/api/auth/admin/preview-observers.js';
import {onRequestPost as roleHandler} from '../functions/api/auth/admin/preview-role.js';
import {onRequestPost as nominationHandler} from '../functions/api/auth/admin/preview-owner-nomination.js';
import {rehearseRuntimeTransfer85} from './fixtures/phase8b-owner-transfer-receipt-rehearsal.mjs';
import {rehearseReservedTransfer89} from './fixtures/phase8b-owner-reserved-transfer.mjs';
import {inspectTransferHistory86,decideRollback86} from './fixtures/phase8b-owner-rollback-checkpoint.mjs';
import {createCheckpointStore87,reopenCheckpointStore87,enroll87,reserve87,reconcile87,decide87} from './fixtures/phase8b-owner-checkpoint-recovery.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {onRequestPost as phase4Results} from '../functions/api/demo-quiz/admin.js';
import {onRequestPost as phase5Results} from '../functions/api/phase5/attempts/admin.js';
import {onRequestPost as phase6Results} from '../functions/api/phase6/results/admin.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'runtime-diagnostic-test'};
const now=Math.floor(Date.now()/1000);
const next='syntheticFutureOwner',observer='syntheticObserver',student='student_'+'a'.repeat(32);
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,changes={}){
 const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:now-20,iat:now-1,exp:now+600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
 return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const root=await token(ADMIN_UID),future=await token(next),obs=await token(observer),stu=await token(student);
const oldFetch=globalThis.fetch;
let jwksReads=0,lookupCalls=[],lookupMock=null;
const readerKey='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
const tokenUrl='https://oauth2.googleapis.com/token',lookupUrl='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:lookup';
const lookupEnv={PHASE8B_OWNER_AUTHORITY_MODE:'diagnostic-lookup',PHASE8B_OWNER_LOOKUP_PROJECT_ID:PROJECT_ID,PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL:'owner-reader@duongtrcnhiem-staging.iam.gserviceaccount.com',PHASE8B_OWNER_LOOKUP_PRIVATE_KEY:readerKey};
const jsonResponse=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
globalThis.fetch=async (input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url??input.href).href;
 if(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname))return oldFetch(input,init);
 if(url==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'){
   jwksReads++;return jsonResponse({keys:[jwk]});
 }
 assert.ok(url===tokenUrl||url===lookupUrl,'Unexpected network');
 lookupCalls.push({url,init});
 assert.ok(lookupMock,'Unexpected lookup');
 return lookupMock(url,init);
};
function mockAccount(uid,overrides={}){
 lookupCalls=[];
 lookupMock=async(url,init)=>{
   assert.equal(init.method,'POST');assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store');
   if(url===tokenUrl){
     const params=new URLSearchParams(init.body);
     assert.equal(params.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');
     const [head,body,sig]=params.get('assertion').split('.');
     const claims=JSON.parse(Buffer.from(body,'base64url'));
     assert.equal(claims.iss,lookupEnv.PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL);
     assert.equal(claims.aud,tokenUrl);assert.equal(claims.scope,'https://www.googleapis.com/auth/identitytoolkit');assert.equal(claims.exp-claims.iat,300);
     assert.equal(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',pair.publicKey,Buffer.from(sig,'base64url'),new TextEncoder().encode(head+'.'+body)),true);
     return jsonResponse({access_token:'mock-access',token_type:'Bearer',expires_in:300});
   }
   assert.equal(init.headers.authorization,'Bearer mock-access');
   assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
   return jsonResponse({users:[{localId:uid,validSince:String(now-100),...overrides}]});
 };
}
test.after(()=>{globalThis.fetch=oldFetch;});
const request=(jwt,body={action:'inspect-owner'},url='https://'+HOST+'/api/phase7/preflight',headers={})=>new Request(url,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:JSON.stringify(body)});

const pilotEnv={...lookupEnv,PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE6_ADMIN_DRAFTS_ENABLED:'true',PHASE8B_OWNER_PROOF_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')};
const draftUrl='https://'+HOST+'/api/phase6/admin/drafts';
const id=n=>'p6_demo_'+n.toString(16).padStart(32,'0');
const create=(proof,draftId=id(1))=>({action:'create',draftId,titleCode:'basic',minutes:10,proof});
const save=(proof,draftId=id(1),version=1)=>({action:'save',draftId,version,titleCode:'practice',minutes:20,templates:['sum_2_2'],proof});
const remove=(proof,draftId=id(1),version=2)=>({action:'delete',draftId,version,proof});
const authoritySQL=readFileSync('tests/fixtures/phase8b-owner-bootstrap-once.sql','utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);
// Preserve complete CREATE TRIGGER statements, including internal semicolons.
function schemaStatements(path){
 const schema=readFileSync(path,'utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n');
 const triggers=schema.split(/(?=CREATE TRIGGER IF NOT EXISTS )/);
 return [...triggers.shift().split(';').map(s=>s.trim()).filter(Boolean),...triggers.map(s=>s.trim().replace(/;$/,''))];
}
const draftSQL=schemaStatements('serverless/d1-phase6b-synthetic-admin-drafts-draft.sql');
const publicationSQL=[...schemaStatements('serverless/d1-phase5-preview-additive-schema.sql'),...schemaStatements('serverless/d1-phase6c-publication-metadata-draft.sql')];
async function withD1(fn){
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000075'}});
 try{
  const db=await mf.getD1Database('TARGET');
  await db.batch([...authoritySQL,...draftSQL,...publicationSQL,
   ...['d1-staging-schema.sql','d1-phase2-staging-accounts.sql','d1-phase4-synthetic-graded-quiz.sql','d1-phase6-timed-sessions-draft.sql','d1-phase6d-timed-submissions-draft.sql','d1-phase8b-preview-google-admin-invites.sql','d1-phase8b-preview-google-admin-roles.sql','d1-phase8b-preview-owner-nominations.sql','d1-phase8b-preview-owner-transfer-receipts-draft.sql'].flatMap(p=>schemaStatements('serverless/'+p))].map(s=>db.prepare(s)));
  await db.prepare('UPDATE preview_owner_authority SET changed_at=?').bind(now-100).run();
  let wrong=0,hook=null,batchHook=null,readHook=null,writes=0;
  const wrapped={prepare(q){
   const st=db.prepare(q);
   if(q.startsWith('SELECT d.* FROM (SELECT 1 AS allowed WHERE ')||q.startsWith('SELECT r.*, a.allowed AS owner_read_allowed FROM (SELECT 1 AS allowed WHERE '))return {bind(...args){const bound=st.bind(...args);return {async all(){if(readHook)await readHook();return bound.all();}};}};
   if(!(/^(INSERT INTO|UPDATE) (?:preview_google_admin_(invites|roles)|preview_owner_nominations)/.test(q)&&q.includes('preview_owner_authority'))&&!/^(INSERT INTO|UPDATE|DELETE FROM) unit_accounts/.test(q)&&!/^(INSERT INTO|UPDATE) demo_students/.test(q)&&!/^(INSERT INTO|UPDATE|DELETE FROM) phase6_admin_drafts/.test(q))return st;
   return {bind(...args){const bound=st.bind(...args);return {async run(){writes++;if(hook)await hook();return bound.run();}};}};
  },async batch(stmts){if(batchHook)await batchHook();return db.batch(stmts);}};
  const env={AUTH_DB_PREVIEW:wrapped,AUTH_DB:{prepare(){wrong++;throw Error('WRONG BINDING');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED:'true',...pilotEnv,PHASE6_ADMIN_PUBLISH_ENABLED:'true',PHASE8B_OWNER_PUBLISH_ENABLED:'true'};
  const mint=async()=>{mockAccount(ADMIN_UID);const r=await preflight({request:request(root,{action:'issue-owner-proof'}),env});assert.equal(r.status,200);return (await r.json()).proof;};
  const run=(data,over={})=>draftHandler({request:request(root,data,draftUrl),env:{...env,...over}});
  const publish=(data,over={})=>publishHandler({request:request(root,data,'https://'+HOST+'/api/phase6/admin/publish'),env:{...env,...over}});
  const directory=(handler,path,data,over={},jwt=root)=>handler({request:request(jwt,data,'https://'+HOST+path),env:{...env,PHASE8B_OWNER_DIRECTORY_RESULTS_ENABLED:'true',PHASE4_SYNTHETIC_QUIZ_ENABLED:'true',PHASE5_ADMIN_RESULTS_ENABLED:'true',PHASE5_READONLY_TOPICS_ENABLED:'true',PHASE6_ADMIN_RESULTS_ENABLED:'true',PHASE6_RESULTS_READONLY_ENABLED:'true',...over}});
  const rows=async()=> (await db.prepare('SELECT * FROM phase6_admin_drafts ORDER BY draft_id').all()).results;
  const events=async()=> (await db.prepare('SELECT draft_id,event_type,version FROM phase6_admin_draft_events ORDER BY id').all()).results;
  await fn({db,mint,run,publish,directory,rows,events,beforeWrite:x=>{hook=x;},beforeRead:x=>{readHook=x;},beforeBatch:x=>{batchHook=x;},counts:()=>({wrong,writes})});
  assert.equal(wrong,0);
 }finally{lookupMock=null;await mf.dispose();}
}
test('Miniflare actual create/save/delete, duplicate create, stale save and tombstone replay',async()=>withD1(async f=>{
 const p=await f.mint();
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p))).status,201);
 assert.equal((await f.run(create(p))).status,409);
 assert.equal((await f.run(save(p))).status,200);
 assert.equal((await f.run(save(p))).status,409);
 assert.equal((await f.run(remove(p))).status,200);
 assert.equal((await f.run(remove(p))).status,409);
 assert.equal((await f.run(create(p))).status,409);
 assert.deepEqual(await f.rows(),[]);
 assert.deepEqual((await f.events()).map(x=>[x.event_type,x.version]),[['create',1],['save',2],['delete',2]]);
}));
test('Miniflare concurrent create and save accept exactly one request per ID/version',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 const statuses=async data=>(await Promise.all([f.run(data),f.run(data)])).map(r=>r.status).sort();
 assert.deepEqual(await statuses(create(p)),[201,409]);
 assert.deepEqual(await statuses(save(p)),[200,409]);
 assert.equal((await f.rows())[0].version,2);
 assert.equal((await f.events()).length,2);
}));
test('Miniflare epoch race blocks create, save and delete without audit',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await f.run(create(p))).status,201);
 const before=await f.rows(),events=await f.events();
 for(const data of [create(p,id(2)),save(p),remove(p,id(1),1)]){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeWrite(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
  mockAccount(ADMIN_UID);assert.equal((await f.run(data)).status,409);
  assert.deepEqual(await f.rows(),before);assert.deepEqual(await f.events(),events);
 }
}));
test('Miniflare audit trigger failure rolls back all three mutations',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await f.run(create(p))).status,201);
 const before=await f.rows(),events=await f.events();
 await f.db.prepare("CREATE TRIGGER fail_audit BEFORE INSERT ON phase6_admin_draft_events BEGIN SELECT RAISE(ABORT,'audit failed'); END").run();
 for(const data of [create(p,id(2)),save(p),remove(p,id(1),1)]){
  mockAccount(ADMIN_UID);assert.equal((await f.run(data)).status,503);
  assert.deepEqual(await f.rows(),before);assert.deepEqual(await f.events(),events);
 }
}));
test('Miniflare rejects non-pilot and revoked requests before mutation; enforces cap',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await f.run(create(p),{PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'false'})).status,503);
 mockAccount(ADMIN_UID,{disabled:true});assert.equal((await f.run(create(p))).status,403);
 assert.equal(f.counts().writes,0);
 await f.db.batch(Array.from({length:100},(_,i)=>f.db.prepare("INSERT INTO phase6_admin_drafts(draft_id,title_code,minutes,templates_json,version,created_at,updated_at) VALUES (?,'basic',10,'[]',1,unixepoch(),unixepoch())").bind(id(i+100))));
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p))).status,409);
 assert.equal((await f.rows()).length,100);assert.equal((await f.events()).length,100);
}));

const publishData=proof=>({action:'publish',draftId:id(1),version:2,confirmation:'PUBLISH_SYNTHETIC_MATH_REVISION',proof});
const countsPublication=async f=>Promise.all(['phase5_content_topics','phase5_content_versions','phase5_content_questions','phase5_content_answer_keys','phase6_admin_publications','phase5_content_attempts'].map(async t=>(await f.db.prepare('SELECT COUNT(*) n FROM '+t).first()).n));
async function savedDraft(f,p){
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p))).status,201);
 assert.equal((await f.run(save(p))).status,200);
}
test('Miniflare proof-gated list/get: empty, populated, missing and changed epoch',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 const empty=await f.run({action:'list',proof:p});
 assert.equal(empty.status,200);assert.deepEqual((await empty.json()).drafts,[]);
 assert.equal((await f.run({action:'get',draftId:id(1),proof:p})).status,404);
 await savedDraft(f,p);
 const list=await f.run({action:'list',proof:p});
 assert.equal(list.status,200);assert.equal((await list.json()).drafts.length,1);
 const get=await f.run({action:'get',draftId:id(1),proof:p});
 assert.equal(get.status,200);const body=await get.json();assert.equal(body.draft.version,2);
 assert.equal(JSON.stringify(body).includes('correctIndex'),false);
 f.beforeRead(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
 const denied=await f.run({action:'list',proof:p});assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'ADMIN_AUTH_REQUIRED'});
}));
test('Miniflare publishes complete immutable revision once; duplicate cannot add content',async()=>withD1(async f=>{
 const p=await f.mint();await savedDraft(f,p);
 const body=publishData(p);mockAccount(ADMIN_UID);
 assert.equal((await f.publish(body,{PHASE8B_OWNER_PUBLISH_ENABLED:'false'})).status,503);
 const r=await f.publish(body);assert.equal(r.status,201);
 const value=await r.json();assert.equal(value.publication.revision,2);assert.equal(value.publication.questionCount,1);
 assert.equal(JSON.stringify(value).includes('correct_index'),false);
 assert.deepEqual(await countsPublication(f),[1,1,1,1,1,0]);
 const retry=await f.publish(body);assert.equal(retry.status,503);
 assert.deepEqual(await countsPublication(f),[1,1,1,1,1,0]);
}));
test('Miniflare authority rotation immediately before publication batch rolls back every table',async()=>withD1(async f=>{
 const p=await f.mint();await savedDraft(f,p);
 const before=await countsPublication(f),draft=await f.rows();
 f.beforeBatch(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
 mockAccount(ADMIN_UID);assert.equal((await f.publish(publishData(p))).status,503);
 assert.deepEqual(await countsPublication(f),before);assert.deepEqual(await f.rows(),draft);
}));
test('Miniflare changed source snapshot and metadata failure roll back whole publication',async()=>withD1(async f=>{
 const p=await f.mint();await savedDraft(f,p);const before=await countsPublication(f);
 f.beforeBatch(async()=>{await f.db.prepare('UPDATE phase6_admin_drafts SET version=3 WHERE draft_id=?').bind(id(1)).run();});
 mockAccount(ADMIN_UID);assert.equal((await f.publish(publishData(p))).status,503);
 assert.deepEqual(await countsPublication(f),before);
 f.beforeBatch(null);
 await f.db.prepare("CREATE TRIGGER fail_publication BEFORE INSERT ON phase6_admin_publications BEGIN SELECT RAISE(ABORT,'local fixture'); END").run();
 mockAccount(ADMIN_UID);assert.equal((await f.publish({...publishData(p),version:3})).status,503);
 assert.deepEqual(await countsPublication(f),before);
}));

const directoryRoutes=[
 [demoDirectory,'/api/auth/admin/demo',{action:'list'},'accounts'],
 [unitDirectory,'/api/auth/admin/unit-accounts',{action:'list'},'accounts'],
 [phase4Results,'/api/demo-quiz/admin',{action:'list'},'attempts'],
 [phase5Results,'/api/phase5/attempts/admin',{action:'list'},'attempts'],
 [phase6Results,'/api/phase6/results/admin',{action:'list',offset:0},'entries'],
];
test('Owner directory and all three score lists return authorized empty pages; flag and proof deny',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 for(const [h,path,data,key] of directoryRoutes){
  const r=await f.directory(h,path,{...data,proof:p});
  assert.equal(r.status,200,path);assert.deepEqual((await r.json())[key],[]);
  assert.equal((await f.directory(h,path,{...data,proof:p},{PHASE8B_OWNER_DIRECTORY_RESULTS_ENABLED:'false'})).status,503,path);
  assert.equal((await f.directory(h,path,data)).status,403,path);
  assert.equal((await f.directory(h,path,{...data,proof:p},{},obs)).status,403,path);
 }
 const summary=await f.directory(phase6Results,'/api/phase6/results/admin',{action:'summary',proof:p});
 assert.equal(summary.status,200);assert.deepEqual((await summary.json()).summary,{attemptCount:0,studentCount:0,averageScore:null,maxScore:10});
}));
test('Owner reads populated directories and committed score rows without returning private fields',async()=>withD1(async f=>{
 const p=await f.mint();await savedDraft(f,p);mockAccount(ADMIN_UID);assert.equal((await f.publish(publishData(p))).status,201);
 const uid=student,username='test_hv_'+'a'.repeat(12),unit='test_unit_'+'b'.repeat(12);
 await f.db.prepare("INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,created_at) VALUES (?,?,?,?,unixepoch())").bind(username,uid,'fake-salt','fake-hash').run();
 await f.db.prepare("INSERT INTO unit_accounts(username,firebase_uid,password_salt,password_hash,created_at,updated_at) VALUES (?,?,?,?,unixepoch(),unixepoch())").bind(unit,'student_'+'b'.repeat(32),'cf-chain-v1.fixture','x'.repeat(43)).run();
 await f.db.prepare("INSERT INTO synthetic_graded_attempts(firebase_uid,answer_index,score,submitted_at) VALUES (?,1,10,unixepoch())").bind(uid).run();
 const session='synthetic_session_77';
 await f.db.prepare("INSERT INTO phase6_exam_sessions(session_id,student_uid,topic_id,revision,question_count,time_limit_seconds,started_at,expires_at) VALUES (?,?,?,2,1,1200,unixepoch(),unixepoch()+1200)").bind(session,uid,id(1)).run();
 await f.db.prepare("INSERT INTO phase6_exam_submissions(submission_id,session_id,student_uid,topic_id,revision,answers_json,correct_count,total_count,score_tenths,submitted_at) VALUES (?,?,?,?,2,'{\"q1\":1}',1,1,100,unixepoch())").bind('synthetic_submission_77',session,uid,id(1)).run();
 await f.db.batch([
  f.db.prepare("INSERT INTO phase5_content_topics VALUES ('p5_demo_math',unixepoch())"),
  f.db.prepare("INSERT INTO phase5_content_versions(topic_id,revision,code,title,description,time_limit_seconds,state,created_at) VALUES ('p5_demo_math',1,'P5','DEMO','',600,'draft',unixepoch())"),
  f.db.prepare("INSERT INTO phase5_content_questions VALUES ('p5_demo_math',1,'q1',1,'2+2?','3','4','5','6')"),
  f.db.prepare("INSERT INTO phase5_content_answer_keys VALUES ('p5_demo_math',1,'q1',1,'')"),
  f.db.prepare("UPDATE phase5_content_versions SET state='published',published_at=unixepoch() WHERE topic_id='p5_demo_math'"),
  f.db.prepare("INSERT INTO phase5_content_attempts(attempt_id,student_uid,topic_id,revision,answers_json,correct_count,total_count,score_tenths,started_at,submitted_at) VALUES ('synthetic_attempt_77',?,'p5_demo_math',1,'{\"q1\":1}',1,1,100,unixepoch(),unixepoch())").bind(uid)
 ]);
 for(const [h,path,data,key] of directoryRoutes){
  mockAccount(ADMIN_UID);const r=await f.directory(h,path,{...data,proof:p});
  assert.equal(r.status,200,path);const body=await r.json();assert.equal(body[key].length,1,path);
  const raw=JSON.stringify(body);
  for(const forbidden of [uid,'fake-salt','fake-hash','correct_index','answer_index','answers_json','password_hash',session])assert.ok(!raw.includes(forbidden),forbidden);
 }
 const s=await f.directory(phase6Results,'/api/phase6/results/admin',{action:'summary',proof:p});
 assert.equal(s.status,200);assert.deepEqual((await s.json()).summary,{attemptCount:1,studentCount:1,averageScore:10,maxScore:10});
 const d=await f.directory(demoDirectory,'/api/auth/admin/demo',{action:'list',proof:p});assert.equal((await d.json()).accounts[0].hasExamData,true);
}));
test('Owner epoch changes at actual read deny every directory and results projection',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 for(const [h,path,data] of [...directoryRoutes,[phase6Results,'/api/phase6/results/admin',{action:'summary'}]]){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeRead(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
  const r=await f.directory(h,path,{...data,proof:p});
  assert.equal(r.status,403,path);assert.deepEqual(await r.json(),{error:'ADMIN_AUTH_REQUIRED'});
 }
}));
test('read-only pilot rejects all account mutations and malformed result requests',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 for(const [h,path] of directoryRoutes.slice(0,2)){
  for(const action of ['create','delete','lock','unlock','reset-password']){
   const r=await f.directory(h,path,{action,username:'test_hv_'+'a'.repeat(12),proof:p});
   assert.equal(r.status,403,path+action);
  }
 }
 mockAccount(ADMIN_UID,{disabled:true});
 assert.equal((await f.directory(phase6Results,'/api/phase6/results/admin',{action:'summary',proof:p})).status,403);
 mockAccount(ADMIN_UID);
 assert.equal((await f.directory(phase6Results,'/api/phase6/results/admin',{action:'list',offset:1,proof:p})).status,400);
 assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM demo_students').first()).n,0);
 assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM unit_accounts').first()).n,0);
}));

const demoMutation=(f,data,over={},jwt=root)=>f.directory(demoDirectory,'/api/auth/admin/demo',data,{PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED:'true',...over},jwt);
const fixtureName='test_hv_'+'a'.repeat(12);
async function fixtureStudent(f){
 await f.db.prepare("INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,created_at) VALUES (?,?,?,?,unixepoch())").bind(fixtureName,student,'fixture-salt','fixture-hash').run();
 await f.db.prepare("INSERT INTO login_attempts(username,failures,first_failed,locked_until) VALUES (?,2,unixepoch(),0)").bind(fixtureName).run();
}
const demoState=async f=>({
 accounts:(await f.db.prepare('SELECT username,active,credential_version,password_salt,password_hash FROM demo_students ORDER BY username').all()).results,
 counters:(await f.db.prepare('SELECT * FROM login_attempts ORDER BY username').all()).results,
});
test('Owner DEMO creation and versioned lock/unlock/reset; stale requests and absent flag deny',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 const disabled=await demoMutation(f,{action:'create',proof:p},{PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED:'false'});
 assert.equal(disabled.status,403);
 const created=await demoMutation(f,{action:'create',proof:p});assert.equal(created.status,201);
 const body=await created.json(),username=body.username;
 assert.match(username,/^test_hv_[a-f0-9]{12}$/);assert.equal(body.credentialVersion,0);
 const before=(await demoState(f)).accounts[0];
 assert.notEqual(before.password_hash,body.password);
 const change=(action,expectedVersion)=>demoMutation(f,{action,username,expectedVersion,proof:p});
 assert.equal((await change('lock',0)).status,200);
 assert.equal((await change('unlock',0)).status,409);
 assert.equal((await change('reset-password',1)).status,409);
 assert.equal((await change('unlock',1)).status,200);
 const reset=await change('reset-password',2);assert.equal(reset.status,200);
 const next=await reset.json();assert.equal(next.credentialVersion,3);assert.notEqual(next.password,body.password);
 const after=(await demoState(f)).accounts[0];
 assert.equal(after.active,1);assert.equal(after.credential_version,3);assert.notEqual(after.password_hash,before.password_hash);
 assert.equal((await change('reset-password',2)).status,409);
 assert.equal((await change('delete',3)).status,200);assert.deepEqual((await demoState(f)).accounts,[]);
}));
test('Owner DEMO changes are denied if authority changes before each actual write',async()=>withD1(async f=>{
 const p=await f.mint();await fixtureStudent(f);const before=await demoState(f);
 const rotate=async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();};
 for(const action of ['create','lock','reset-password','delete']){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeWrite(rotate);f.beforeBatch(rotate);mockAccount(ADMIN_UID);
  const data=action==='create'?{action,proof:p}:{action,username:fixtureName,expectedVersion:0,proof:p};
  const r=await demoMutation(f,data);assert.equal(r.status,action==='delete'?503:409,action);
  assert.deepEqual(await demoState(f),before);
 }
}));
test('Owner DEMO delete is atomic with login counter; existing exam history cannot be deleted',async()=>withD1(async f=>{
 const p=await f.mint();await fixtureStudent(f);mockAccount(ADMIN_UID);
 const before=await demoState(f);
 await f.db.prepare("CREATE TRIGGER fail_demo_delete BEFORE DELETE ON demo_students BEGIN SELECT RAISE(ABORT,'local test'); END").run();
 const data={action:'delete',username:fixtureName,expectedVersion:0,proof:p};
 assert.equal((await demoMutation(f,data)).status,503);assert.deepEqual(await demoState(f),before);
 await f.db.prepare('DROP TRIGGER fail_demo_delete').run();
 await f.db.prepare("INSERT INTO synthetic_graded_attempts(firebase_uid,answer_index,score,submitted_at) VALUES (?,1,10,unixepoch())").bind(student).run();
 assert.equal((await demoMutation(f,data)).status,503);assert.deepEqual(await demoState(f),before);
 assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM synthetic_graded_attempts').first()).n,1);
 const unused='test_hv_'+'c'.repeat(12);
 await f.db.prepare("INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,created_at) VALUES (?,?,?,?,unixepoch())").bind(unused,'student_'+'c'.repeat(32),'fixture-salt','fixture-hash').run();
 await f.db.prepare("INSERT INTO login_attempts(username,failures,first_failed,locked_until) VALUES (?,2,unixepoch(),0)").bind(unused).run();
 assert.equal((await demoMutation(f,{...data,username:unused})).status,200);
 assert.deepEqual(await demoState(f),before);
 assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM synthetic_graded_attempts').first()).n,1);
}));
test('Owner DEMO reset preserves a running exam and denies wrong proof, identity and malformed data',async()=>withD1(async f=>{
 const p=await f.mint();await fixtureStudent(f);await savedDraft(f,p);
 mockAccount(ADMIN_UID);assert.equal((await f.publish(publishData(p))).status,201);
 await f.db.prepare("INSERT INTO phase6_exam_sessions(session_id,student_uid,topic_id,revision,question_count,time_limit_seconds,started_at,expires_at) VALUES (?,?,?,2,1,1200,unixepoch(),unixepoch()+1200)").bind('synthetic_session_78',student,id(1)).run();
 const before=await demoState(f),data={action:'reset-password',username:fixtureName,expectedVersion:0,proof:p};
 assert.equal((await demoMutation(f,data)).status,409);
 assert.equal((await demoMutation(f,{...data,proof:'invalid'})).status,403);
 assert.equal((await demoMutation(f,data,{},obs)).status,403);
 assert.equal((await demoMutation(f,{...data,expectedVersion:-1})).status,400);
 mockAccount(ADMIN_UID,{disabled:true});assert.equal((await demoMutation(f,data)).status,403);
 assert.deepEqual(await demoState(f),before);
 assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM phase6_exam_sessions').first()).n,1);
}));

const unitMutation=(f,data,over={},jwt=root)=>f.directory(unitDirectory,'/api/auth/admin/unit-accounts',data,{PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED:'true',...over},jwt);
const unitName='test_unit_'+'a'.repeat(12);
async function fixtureUnit(f,uid='student_'+'d'.repeat(32)){
 await f.db.prepare("INSERT INTO unit_accounts(username,firebase_uid,password_salt,password_hash,created_at,updated_at) VALUES (?,?,?,?,unixepoch(),unixepoch())").bind(unitName,uid,'cf-chain-v1.fixture','x'.repeat(43)).run();
}
const unitState=async f=>(await f.db.prepare('SELECT * FROM unit_accounts ORDER BY username').all()).results;
test('Owner unit lifecycle, pilot list versions, stale writes and generated credential only',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await unitMutation(f,{action:'create',proof:p},{PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED:'false'})).status,403);
 const r=await unitMutation(f,{action:'create',proof:p});assert.equal(r.status,201);
 const body=await r.json(),username=body.account.username;
 assert.match(username,/^test_unit_[a-f0-9]{12}$/);assert.equal(body.account.authVersion,1);
 assert.equal(body.account.active,false);assert.equal(body.account.passwordResetRequired,true);
 assert.ok(!Object.hasOwn(body,'temporaryPassword'));assert.ok(!Object.hasOwn(body.account,'password'));
 const change=(action,expectedVersion)=>unitMutation(f,{action,username,expectedVersion,proof:p});
 const list=await unitMutation(f,{action:'list',proof:p});
 assert.equal(list.status,200);assert.equal((await list.json()).accounts[0].authVersion,1);
 assert.equal((await change('lock',1)).status,409);
 assert.equal((await change('unlock',1)).status,200);
 assert.equal((await change('lock',1)).status,409);
 assert.equal((await change('lock',2)).status,200);
 const before=(await unitState(f))[0];
 const reset=await change('reset-password',3);assert.equal(reset.status,200);
 const value=await reset.json();assert.equal(value.authVersion,4);
 const after=(await unitState(f))[0];
 assert.equal(after.active,0);assert.equal(after.password_reset_required,1);
 assert.notEqual(after.password_hash,before.password_hash);assert.notEqual(after.password_hash,value.temporaryPassword);
 assert.equal((await change('reset-password',3)).status,409);
 assert.equal((await change('delete',4)).status,200);assert.deepEqual(await unitState(f),[]);
}));
test('Owner unit mutations reject changed authority immediately before actual statement',async()=>withD1(async f=>{
 const p=await f.mint();await fixtureUnit(f);const before=await unitState(f);
 for(const action of ['create','unlock','reset-password','delete']){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeWrite(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
  mockAccount(ADMIN_UID);
  const data=action==='create'?{action,proof:p}:{action,username:unitName,expectedVersion:1,proof:p};
  assert.equal((await unitMutation(f,data)).status,409,action);assert.deepEqual(await unitState(f),before);
 }
}));
test('Owner unit account linked to DEMO identity or exam history cannot be mutated',async()=>withD1(async f=>{
 const p=await f.mint();await fixtureUnit(f,student);await fixtureStudent(f);mockAccount(ADMIN_UID);
 const before=await unitState(f),demoBefore=await demoState(f);
 for(const action of ['unlock','reset-password','delete']){
  assert.equal((await unitMutation(f,{action,username:unitName,expectedVersion:1,proof:p})).status,409,action);
 }
 assert.deepEqual(await unitState(f),before);assert.deepEqual(await demoState(f),demoBefore);
}));
test('Owner unit rejects malformed, disabled or wrong identity and trigger failure',async()=>withD1(async f=>{
 const p=await f.mint();await fixtureUnit(f);const before=await unitState(f);
 const data={action:'unlock',username:unitName,expectedVersion:1,proof:p};
 mockAccount(ADMIN_UID);
 assert.equal((await unitMutation(f,{...data,expectedVersion:0})).status,400);
 assert.equal((await unitMutation(f,{...data,proof:'wrong'})).status,403);
 assert.equal((await unitMutation(f,data,{},obs)).status,403);
 assert.equal((await unitMutation(f,data,{PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED:'false',PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED:'true'})).status,403);
 mockAccount(ADMIN_UID,{disabled:true});assert.equal((await unitMutation(f,data)).status,403);
 mockAccount(ADMIN_UID);
 await f.db.prepare("CREATE TRIGGER fail_unit_update BEFORE UPDATE ON unit_accounts BEGIN SELECT RAISE(ABORT,'local fixture'); END").run();
 assert.equal((await unitMutation(f,data)).status,503);assert.deepEqual(await unitState(f),before);
}));

const inviteId80='8'.repeat(32),otherInvite80='9'.repeat(32);
const observerEnv80={PHASE8B_OWNER_OBSERVER_MANAGEMENT_PILOT_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true',PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED:'true'};
const invite80=(f,data,over={},jwt=root)=>f.directory(inviteHandler,'/api/auth/admin/preview-invite',data,{...observerEnv80,...over},jwt);
const observer80=(f,data,over={},jwt=root)=>f.directory(observerHandler,'/api/auth/admin/preview-observers',data,{...observerEnv80,...over},jwt);
async function fixture80(f){
 await f.db.batch([
  f.db.prepare("INSERT INTO preview_google_admin_invites(invite_id,code_hash,email_hash,created_by,created_at,expires_at) VALUES (?,?,?,?,unixepoch(),unixepoch()+1800)").bind(inviteId80,'a'.repeat(64),'b'.repeat(64),ADMIN_UID),
  f.db.prepare("INSERT INTO preview_google_admin_invites(invite_id,code_hash,email_hash,created_by,created_at,expires_at) VALUES (?,?,?,?,unixepoch(),unixepoch()+1800)").bind(otherInvite80,'c'.repeat(64),'d'.repeat(64),next),
  f.db.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',1,?,?)").bind(observer,ADMIN_UID,now-40),
  f.db.prepare("INSERT INTO preview_google_admin_roles VALUES ('syntheticOtherObserver','observer',1,?,?)").bind(next,now-40)
 ]);
}
const state80=async f=>Promise.all(['preview_google_admin_invites','preview_google_admin_roles'].map(async t=>(await f.db.prepare('SELECT * FROM '+t).all()).results));
test('Owner existing invite status and cancellation, grantor scope, no secrets or new grants',async()=>withD1(async f=>{
 const p=await f.mint();await fixture80(f);mockAccount(ADMIN_UID);
 const status={action:'status',inviteId:inviteId80,proof:p};
 const r=await invite80(f,status);assert.equal(r.status,200);const body=await r.json();assert.equal(body.state,'pending');assert.equal(body.candidateUid,null);
 for(const key of ['code','code_hash','email_hash','approval_nonce','created_by'])assert.ok(!Object.hasOwn(body,key));
 assert.equal((await invite80(f,{...status,inviteId:otherInvite80})).status,409);
 assert.equal((await invite80(f,{...status,action:'cancel'})).status,200);
 assert.equal((await invite80(f,{...status,action:'cancel'})).status,409);
 assert.equal((await (await invite80(f,status)).json()).state,'cancelled');
 for(const data of [{action:'create',email:'fixture@example.invalid'},{action:'accept',inviteId:inviteId80,code:'x'.repeat(43)},{action:'approve',inviteId:inviteId80,candidateUid:observer,email:'fixture@example.invalid'}]){
  assert.equal((await invite80(f,{...data,proof:p})).status,403);
 }
 const [invites,roles]=await state80(f);assert.equal(invites.length,2);assert.equal(roles.length,2);
}));
test('Owner observer list and conditional revocation preserve other grantors and deny stale rows',async()=>withD1(async f=>{
 const p=await f.mint();await fixture80(f);mockAccount(ADMIN_UID);
 const list={action:'list',afterUid:'',proof:p};
 const r=await observer80(f,list);assert.equal(r.status,200);assert.deepEqual((await r.json()).observers,[{uid:observer,role:'observer',active:true,grantedAt:now-40}]);
 const revoke={action:'revoke',uid:observer,expectedGrantedAt:now-40,proof:p};
 assert.equal((await observer80(f,{...revoke,expectedGrantedAt:now-41})).status,409);
 assert.equal((await observer80(f,{...revoke,uid:'syntheticOtherObserver'})).status,409);
 assert.equal((await observer80(f,{...revoke,uid:ADMIN_UID})).status,400);
 assert.equal((await observer80(f,revoke)).status,200);
 assert.equal((await observer80(f,revoke)).status,409);
 assert.equal((await (await observer80(f,list)).json()).observers[0].active,false);
 const [,roles]=await state80(f);assert.equal(roles.find(x=>x.firebase_uid==='syntheticOtherObserver').active,1);
}));
test('Owner authority rotation at actual invite/observer read or write denies operation',async()=>withD1(async f=>{
 const p=await f.mint();await fixture80(f);const before=await state80(f);
 const rotate=async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();};
 for(const [run,data,status] of [[invite80,{action:'status',inviteId:inviteId80},403],[observer80,{action:'list',afterUid:''},403],[invite80,{action:'cancel',inviteId:inviteId80},409],[observer80,{action:'revoke',uid:observer,expectedGrantedAt:now-40},409]]){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeRead(rotate);f.beforeWrite(rotate);mockAccount(ADMIN_UID);
  assert.equal((await run(f,{...data,proof:p})).status,status);
  assert.deepEqual(await state80(f),before);
 }
}));
test('Owner observer pilot independently gated; malformed, wrong identity and trigger failure deny',async()=>withD1(async f=>{
 const p=await f.mint();await fixture80(f);const before=await state80(f);
 const data={action:'revoke',uid:observer,expectedGrantedAt:now-40,proof:p};
 mockAccount(ADMIN_UID);
 assert.equal((await observer80(f,data,{PHASE8B_OWNER_OBSERVER_MANAGEMENT_PILOT_ENABLED:'false'})).status,503);
 assert.equal((await observer80(f,data,{PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED:'false'})).status,404);
 assert.equal((await observer80(f,{...data,proof:'wrong'})).status,403);
 assert.equal((await observer80(f,data,{},obs)).status,403);
 assert.equal((await observer80(f,{...data,expectedGrantedAt:0})).status,400);
 mockAccount(ADMIN_UID,{disabled:true});assert.equal((await observer80(f,data)).status,403);
 mockAccount(ADMIN_UID);
 await f.db.prepare("CREATE TRIGGER fail_observer_revoke BEFORE UPDATE ON preview_google_admin_roles BEGIN SELECT RAISE(ABORT,'local fixture'); END").run();
 assert.equal((await observer80(f,data)).status,503);assert.deepEqual(await state80(f),before);
}));

const invite81=(f,data,over={},jwt=root)=>invite80(f,data,{PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED:'true',...over},jwt);
async function issue81(f,p,address='demo@example.invalid'){
 mockAccount(ADMIN_UID);
 const r=await invite81(f,{action:'create',email:address,proof:p});assert.equal(r.status,200);
 const body=await r.json();assert.equal(body.state,'pending');assert.equal(body.authorityGranted,false);
 assert.match(body.inviteId,/^[a-f0-9]{32}$/);assert.match(body.code,/^[A-Za-z0-9_-]{43}$/);
 assert.deepEqual(body.tenure,{ownerUid:ADMIN_UID,epoch:1,changedAt:now-100});
 return body;
}
const accept81=x=>({action:'accept',inviteId:x.inviteId,code:x.code,tenure:x.tenure});
test('Tenure invite creation and candidate acceptance only, domain separation blocks legacy rollback grants',async()=>withD1(async f=>{
 const p=await f.mint(),x=await issue81(f,p);
 const stored=(await state80(f))[0][0];assert.notEqual(stored.code_hash,x.code);assert.equal(stored.code_hash.length,64);
 assert.notEqual(stored.email_hash,'demo@example.invalid');
 const data=accept81(x);
 const legacy={PHASE8B_OWNER_AUTHORITY_MODE:'off'};
 // Legacy acceptance cannot consume new domain-separated code/email hashes.
 assert.equal((await invite81(f,{action:'accept',inviteId:x.inviteId,code:x.code},legacy,obs)).status,409);
 mockAccount(observer);
 const accepted=await invite81(f,data,{},obs);assert.equal(accepted.status,200);assert.equal((await accepted.json()).authorityGranted,false);
 assert.equal((await invite81(f,data,{},obs)).status,409);
 const approve={action:'approve',inviteId:x.inviteId,candidateUid:observer,email:'demo@example.invalid'};
 assert.equal((await invite81(f,approve,legacy,root)).status,409);
 mockAccount(ADMIN_UID);assert.equal((await invite81(f,{...approve,proof:p})).status,403);
 const [invites,roles]=await state80(f);assert.equal(invites.length,1);assert.equal(invites[0].state,'accepted');assert.equal(invites[0].candidate_uid,observer);assert.deepEqual(roles,[]);
}));
test('Tenure invitation rejects wrong recipient, code, epoch, expired and cancelled rows',async()=>withD1(async f=>{
 const p=await f.mint(),x=await issue81(f,p);
 const wrongEmail=await token(observer,{email:'different@example.invalid'});
 mockAccount(observer);assert.equal((await invite81(f,accept81(x),{},wrongEmail)).status,409);
 const wrongCode=x.code[0]==='A'?'B':'A';
 assert.equal((await invite81(f,{...accept81(x),code:wrongCode+x.code.slice(1)}, {},obs)).status,409);
 assert.equal((await invite81(f,{...accept81(x),tenure:{...x.tenure,epoch:2}}, {},obs)).status,409);
 // Move to a different epoch with the same Owner UID.
 await f.db.prepare('UPDATE preview_owner_authority SET authority_epoch=2,changed_at=?').bind(now-90).run();
 assert.equal((await invite81(f,accept81(x),{},obs)).status,409);
 await f.db.prepare('UPDATE preview_owner_authority SET authority_epoch=1,changed_at=?').bind(now-100).run();
 await f.db.prepare('UPDATE preview_google_admin_invites SET created_at=unixepoch()-1900,expires_at=unixepoch()-1 WHERE invite_id=?').bind(x.inviteId).run();
 assert.equal((await invite81(f,accept81(x),{},obs)).status,409);
 const y=await issue81(f,p);
 assert.equal((await invite81(f,{action:'cancel',inviteId:y.inviteId,proof:p})).status,200);
 mockAccount(observer);assert.equal((await invite81(f,accept81(y),{},obs)).status,409);
 assert.deepEqual((await state80(f))[1],[]);
}));
test('Tenure candidate verification denies disabled, revoked, tenant, stale and self identities; flags independent',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await invite81(f,{action:'create',email:'demo@example.invalid',proof:p},{PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED:'false'})).status,403);
 const x=await issue81(f,p);
 const data=accept81(x);
 assert.equal((await invite81(f,data,{PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED:'false'},obs)).status,403);
 assert.equal((await invite81(f,data,{},root)).status,403);
 assert.equal((await invite81(f,data,{},stu)).status,403);
 mockAccount(observer,{disabled:true});assert.equal((await invite81(f,data,{},obs)).status,403);
 mockAccount(observer,{validSince:String(now-20)});assert.equal((await invite81(f,data,{},obs)).status,403);
 mockAccount(observer);
 for(const changes of [{email_verified:false},{auth_time:now-400},{firebase:{sign_in_provider:'google.com',tenant:'test-tenant'}}]){
  assert.equal((await invite81(f,data,{},await token(observer,changes))).status,403);
 }
 assert.equal((await state80(f))[0][0].state,'pending');assert.deepEqual((await state80(f))[1],[]);
}));
test('Tenure creation and acceptance deny Owner rotation at actual write; role rows remain untouched',async()=>withD1(async f=>{
 const p=await f.mint(),x=await issue81(f,p),before=await state80(f);
 const rotate=async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();};
 f.beforeWrite(rotate);mockAccount(ADMIN_UID);
 assert.equal((await invite81(f,{action:'create',email:'demo@example.invalid',proof:p})).status,409);
 assert.deepEqual(await state80(f),before);
 await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 mockAccount(observer);assert.equal((await invite81(f,accept81(x),{},obs)).status,409);
 assert.deepEqual(await state80(f),before);
}));

const consentKey82=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const approveEnv82={PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED:'true',PHASE8B_OWNER_OBSERVER_CONSENT_KEY:consentKey82};
const invite82=(f,data,over={},jwt=root)=>invite81(f,data,{...approveEnv82,...over},jwt);
const prepare82=x=>({...accept81(x),action:'prepare-approval'});
async function ready82(f){
 const p=await f.mint(),x=await issue81(f,p);
 mockAccount(observer);assert.equal((await invite82(f,accept81(x),{},obs)).status,200);
 const r=await invite82(f,prepare82(x),{},obs);assert.equal(r.status,200);
 const body=await r.json();assert.equal(body.authorityGranted,false);assert.ok(body.consent);assert.ok(!body.consent.includes(obs));
 return {p,x,data:{action:'approve',inviteId:x.inviteId,consent:body.consent,proof:p}};
}
function mockBoth82(overrides={}){
 lookupCalls=[];
 lookupMock=async(url,init)=>{
  if(url===tokenUrl)return jsonResponse({access_token:'mock-access',token_type:'Bearer',expires_in:300});
  const [uid]=JSON.parse(init.body).localId;
  assert.ok([ADMIN_UID,observer].includes(uid));
  return jsonResponse({users:[{localId:uid,validSince:String(now-100),...(uid===observer?{email:'demo@example.invalid',emailVerified:true,...overrides}:{})}]});
 };
}
test('Owner Observer approval records exact accepted grant atomically, replay fails, no candidate bearer transferred',async()=>withD1(async f=>{
 const {x,data}=await ready82(f);mockBoth82();
 const r=await invite82(f,data);assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.state,'approved');assert.equal(body.observerGrantRecorded,true);assert.equal(body.authorityGranted,false);
 const [invites,roles]=await state80(f);
 assert.equal(invites[0].invite_id,x.inviteId);assert.equal(invites[0].state,'approved');assert.match(invites[0].approval_nonce,/^t82_[a-f0-9]{32}$/);
 assert.deepEqual(roles,[{firebase_uid:observer,role:'observer',active:1,granted_by:ADMIN_UID,granted_at:invites[0].approved_at}]);
 assert.equal((await invite82(f,data)).status,503);
 assert.deepEqual(await state80(f),[invites,roles]);
}));
test('Owner approval rejects candidate revocation, disable, current email change and unverified email',async()=>withD1(async f=>{
 const {data}=await ready82(f),before=await state80(f);
 for(const over of [{disabled:true},{validSince:String(now-20)},{email:'other@example.invalid'},{emailVerified:false}]){
  mockBoth82(over);assert.equal((await invite82(f,data)).status,403);
  assert.deepEqual(await state80(f),before);
 }
}));
test('Owner approval rejects wrong proof/consent, missing flag and wrong invite; candidate consent requires accepted row',async()=>withD1(async f=>{
 const {p,x,data}=await ready82(f),before=await state80(f);
 mockBoth82();
 for(const input of [{...data,proof:'bad'},{...data,consent:'bad'},{...data,inviteId:'b'.repeat(32)}]){
  assert.equal((await invite82(f,input)).status,403);
 }
 assert.equal((await invite82(f,data,{PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED:'false'})).status,403);
 assert.equal((await invite82(f,data,{PHASE8B_OWNER_OBSERVER_CONSENT_KEY:'bad'})).status,403);
 mockAccount(observer);assert.equal((await invite82(f,prepare82(x),{},obs)).status,200);
 assert.equal((await invite82(f,prepare82(x),{},root)).status,403);
 const y=await issue81(f,p);mockAccount(observer);
 assert.equal((await invite82(f,prepare82(y),{},obs)).status,409);
 const [invites,roles]=await state80(f);assert.equal(invites.length,2);assert.deepEqual(roles,before[1]);
}));
test('Owner approval rolls back on epoch rotation before batch or role insert trigger failure',async()=>withD1(async f=>{
 const {data}=await ready82(f),before=await state80(f);
 f.beforeBatch(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
 mockBoth82();assert.equal((await invite82(f,data)).status,503);
 assert.deepEqual(await state80(f),before);
 f.beforeBatch(null);await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 await f.db.prepare("CREATE TRIGGER fail_approval82 BEFORE INSERT ON preview_google_admin_roles BEGIN SELECT RAISE(ABORT,'local fixture'); END").run();
 mockBoth82();assert.equal((await invite82(f,data)).status,503);
 assert.deepEqual(await state80(f),before);
}));

const role83=(f,jwt=root,over={},data={action:'inspect-role'})=>f.directory(roleHandler,'/api/auth/admin/preview-role',data,{...observerEnv80,PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED:'true',PHASE8B_OWNER_ROLE_DISCOVERY_PILOT_ENABLED:'true',...over},jwt);
const mockRole83=(uid,over={})=>mockAccount(uid,{email:'demo@example.invalid',emailVerified:true,...over});
test('Owner role discovery is diagnostic only; exact current Owner and no fixed UID fallback in pilot',async()=>withD1(async f=>{
 mockRole83(ADMIN_UID);let r=await role83(f);assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{mode:'preview-owner-role-diagnostic',role:'owner',authorityEpoch:1,authorityGranted:false});
 assert.equal((await role83(f,root,{PHASE8B_OWNER_ROLE_DISCOVERY_PILOT_ENABLED:'false'})).status,503);
 assert.equal((await role83(f,root,{},{})).status,400);
 assert.equal((await role83(f,root,{}, {action:'inspect-role',uid:next})).status,400);
 await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-80).run();
 mockRole83(next);r=await role83(f,future);assert.equal(r.status,200);assert.equal((await r.json()).authorityEpoch,2);
 mockRole83(ADMIN_UID);assert.equal((await role83(f)).status,403);
}));
test('Observer role discovery requires exact current tenure grant provenance and denies legacy OFF discovery',async()=>withD1(async f=>{
 const {data}=await ready82(f);mockBoth82();assert.equal((await invite82(f,data)).status,200);
 mockRole83(observer);let r=await role83(f,obs);assert.equal(r.status,200);assert.deepEqual(await r.json(),{mode:'preview-owner-role-diagnostic',role:'observer',authorityEpoch:1,authorityGranted:false});
 assert.equal((await role83(f,obs,{PHASE8B_OWNER_AUTHORITY_MODE:'off'},{})).status,403);
 await f.db.prepare('UPDATE preview_owner_authority SET authority_epoch=2,changed_at=?').bind(now-90).run();
 mockRole83(observer);assert.equal((await role83(f,obs)).status,403);
 await f.db.prepare('UPDATE preview_owner_authority SET authority_epoch=1,changed_at=?').bind(now-100).run();
 await f.db.prepare('UPDATE preview_google_admin_roles SET active=0 WHERE firebase_uid=?').bind(observer).run();
 assert.equal((await role83(f,obs)).status,403);
}));
test('Role discovery rejects unverified, disabled, revoked, old and unknown identities without granting any permission',async()=>withD1(async f=>{
 const {data}=await ready82(f);mockBoth82();assert.equal((await invite82(f,data)).status,200);
 const before=await state80(f);
 for(const over of [{disabled:true},{validSince:String(now-20)},{emailVerified:false},{email:'changed@example.invalid'}]){
  mockRole83(observer,over);assert.equal((await role83(f,obs)).status,403);
 }
 mockRole83(observer);
 for(const changes of [{auth_time:now-400},{email_verified:false},{firebase:{sign_in_provider:'google.com',tenant:'test'}}]){
  assert.equal((await role83(f,await token(observer,changes))).status,403);
 }
 assert.equal((await role83(f,stu)).status,403);
 mockRole83(next);assert.equal((await role83(f,future)).status,403);
 assert.deepEqual(await state80(f),before);
}));
test('Role discovery rejects authority rotation or revocation at actual guarded read; legacy grants do not inherit',async()=>withD1(async f=>{
 const {data}=await ready82(f);mockBoth82();assert.equal((await invite82(f,data)).status,200);
 f.beforeRead(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-80).run();});
 mockRole83(observer);assert.equal((await role83(f,obs)).status,403);
 await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 f.beforeRead(async()=>{await f.db.prepare('UPDATE preview_google_admin_roles SET active=0 WHERE firebase_uid=?').bind(observer).run();});
 mockRole83(observer);assert.equal((await role83(f,obs)).status,403);
 f.beforeRead(null);
 await f.db.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',1,?,unixepoch())").bind(next,ADMIN_UID).run();
 mockRole83(next);assert.equal((await role83(f,future)).status,403);
 assert.equal((await role83(f,future,{PHASE8B_OWNER_AUTHORITY_MODE:'off'},{})).status,200);
}));

const nominationEnv84={PHASE8B_OWNER_NOMINATION_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true',PHASE8B_OWNER_NOMINATION_TENURE_PILOT_ENABLED:'true'};
const nomination84=(f,data,over={},jwt=root)=>f.directory(nominationHandler,'/api/auth/admin/preview-owner-nomination',data,{...nominationEnv84,...over},jwt);
const nomineeEmail84='nominee@example.invalid';
const nominee84=await token(next,{email:nomineeEmail84});
const mockNominee84=(over={})=>mockAccount(next,{email:nomineeEmail84,emailVerified:true,...over});
async function issue84(f,p){
 mockAccount(ADMIN_UID);
 const r=await nomination84(f,{action:'create',email:nomineeEmail84,proof:p});assert.equal(r.status,200);
 const body=await r.json();assert.equal(body.state,'pending');assert.equal(body.authorityGranted,false);
 assert.match(body.nominationId,/^[a-f0-9]{32}$/);assert.match(body.code,/^[A-Za-z0-9_-]{43}$/);
 assert.deepEqual(body.tenure,{ownerUid:ADMIN_UID,epoch:1,changedAt:now-100});
 return body;
}
const accept84=x=>({action:'accept',nominationId:x.nominationId,code:x.code,tenure:x.tenure});
const rows84=async f=>(await f.db.prepare('SELECT * FROM preview_owner_nominations ORDER BY nomination_id').all()).results;
const authority84=async f=>(await f.db.prepare('SELECT * FROM preview_owner_authority').all()).results;
test('Owner tenure nomination lifecycle, legacy hash isolation, accepted consent never transfers authority',async()=>withD1(async f=>{
 const p=await f.mint(),before=await authority84(f),x=await issue84(f,p);
 const stored=(await rows84(f))[0];assert.notEqual(stored.code_hash,x.code);assert.equal(stored.code_hash.length,64);assert.notEqual(stored.email_hash,nomineeEmail84);
 assert.equal((await nomination84(f,{action:'accept',nominationId:x.nominationId,code:x.code},{PHASE8B_OWNER_AUTHORITY_MODE:'off'},nominee84)).status,409);
 mockNominee84();assert.equal((await nomination84(f,accept84(x),{},nominee84)).status,200);
 assert.equal((await nomination84(f,accept84(x),{},nominee84)).status,409);
 mockAccount(ADMIN_UID);
 const status={action:'status',nominationId:x.nominationId,proof:p};
 const r=await nomination84(f,status);assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.state,'accepted');assert.equal(body.candidateUid,next);assert.equal(body.authorityGranted,false);assert.ok(!Object.hasOwn(body,'code_hash'));assert.ok(!Object.hasOwn(body,'email_hash'));
 for(const action of ['transfer','approve','commit'])assert.equal((await nomination84(f,{...status,action})).status,403);
 assert.equal((await nomination84(f,{...status,action:'cancel'})).status,200);
 assert.equal((await nomination84(f,{...status,action:'cancel'})).status,409);
 assert.equal((await rows84(f))[0].state,'cancelled');assert.deepEqual(await authority84(f),before);assert.deepEqual(await state80(f),[[],[]]);
}));
test('Owner nomination single live cap, wrong email/code/tenure, expiry and independent flags',async()=>withD1(async f=>{
 const p=await f.mint(),x=await issue84(f,p);
 assert.equal((await nomination84(f,{action:'create',email:nomineeEmail84,proof:p})).status,409);
 assert.equal((await nomination84(f,{action:'create',email:'demo@example.invalid',proof:p})).status,400);
 assert.equal((await nomination84(f,{action:'create',email:nomineeEmail84,proof:p},{PHASE8B_OWNER_NOMINATION_TENURE_PILOT_ENABLED:'false'})).status,503);
 const wrong=await token(next,{email:'other@example.invalid'});
 mockNominee84({email:'other@example.invalid'});assert.equal((await nomination84(f,accept84(x),{},wrong)).status,409);
 mockNominee84();
 assert.equal((await nomination84(f,{...accept84(x),code:(x.code[0]==='A'?'B':'A')+x.code.slice(1)}, {},nominee84)).status,409);
 await f.db.prepare('UPDATE preview_owner_authority SET authority_epoch=2,changed_at=?').bind(now-90).run();
 assert.equal((await nomination84(f,accept84(x),{},nominee84)).status,409);
 await f.db.prepare('UPDATE preview_owner_authority SET authority_epoch=1,changed_at=?').bind(now-100).run();
 await f.db.prepare('UPDATE preview_owner_nominations SET created_at=unixepoch()-1801,expires_at=unixepoch()-1 WHERE nomination_id=?').bind(x.nominationId).run();
 assert.equal((await nomination84(f,accept84(x),{},nominee84)).status,409);
 await issue84(f,p);assert.equal((await rows84(f)).length,2);
}));
test('Nomination candidate denies disabled, revoked, changed or unverified current email, stale or tenant identity',async()=>withD1(async f=>{
 const p=await f.mint(),x=await issue84(f,p),before=await rows84(f);
 for(const over of [{disabled:true},{validSince:String(now-20)},{email:'changed@example.invalid'},{emailVerified:false}]){
  mockNominee84(over);assert.equal((await nomination84(f,accept84(x),{},nominee84)).status,403);
 }
 mockNominee84();
 for(const changes of [{auth_time:now-400},{email_verified:false},{firebase:{sign_in_provider:'google.com',tenant:'test'}}]){
  assert.equal((await nomination84(f,accept84(x),{},await token(next,{email:nomineeEmail84,...changes}))).status,403);
 }
 assert.equal((await nomination84(f,accept84(x),{},root)).status,403);assert.equal((await nomination84(f,accept84(x),{},stu)).status,403);
 assert.deepEqual(await rows84(f),before);
}));
test('Nomination actual guarded read/write deny rotation, preserve all consent history',async()=>withD1(async f=>{
 const p=await f.mint(),x=await issue84(f,p),before=await rows84(f);
 const rotate=async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();};
 for(const [data,jwt,status] of [[{action:'status',nominationId:x.nominationId,proof:p},root,403],[{action:'cancel',nominationId:x.nominationId,proof:p},root,409],[accept84(x),nominee84,409]]){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeRead(rotate);f.beforeWrite(rotate);
  if(jwt===root)mockAccount(ADMIN_UID);else mockNominee84();
  assert.equal((await nomination84(f,data,{},jwt)).status,status);
  assert.deepEqual(await rows84(f),before);
 }
}));

const rehearsalEnv85={TEST_ONLY_OWNER_TRANSFER_REHEARSAL:'true',TEST_ONLY_OWNER_TRANSFER_CONSENT_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')};
const transfer85=(f,data,over={},jwt=root)=>f.directory(rehearseRuntimeTransfer85,'/api/auth/admin/preview-owner-nomination',data,{...nominationEnv84,...rehearsalEnv85,...over},jwt);
const receipts85=async f=>(await f.db.prepare('SELECT * FROM preview_owner_transfer_receipts ORDER BY new_epoch').all()).results;
const prepare85=x=>({...accept84(x),action:'prepare-transfer'});
async function ready85(f){
 const p=await f.mint(),x=await issue84(f,p);
 mockNominee84();assert.equal((await nomination84(f,accept84(x),{},nominee84)).status,200);
 const r=await transfer85(f,prepare85(x),{},nominee84);assert.equal(r.status,200);
 const b=await r.json();assert.equal(b.authorityGranted,false);assert.ok(b.consent);assert.ok(!b.consent.includes(nominee84));assert.ok(b.expiresAt<=Math.floor(Date.now()/1000)+90);
 return {p,x,data:{action:'commit',operationId:'8'.repeat(32),nominationId:x.nominationId,consent:b.consent,proof:p}};
}
function mockBoth85(overrides={}){
 lookupCalls=[];
 lookupMock=async(url,init)=>{
  if(url===tokenUrl)return jsonResponse({access_token:'mock-access',token_type:'Bearer',expires_in:300});
  const [uid]=JSON.parse(init.body).localId;assert.ok([ADMIN_UID,next].includes(uid));
  return jsonResponse({users:[{localId:uid,validSince:String(now-100),...(uid===next?{email:nomineeEmail84,emailVerified:true,...overrides}:{})}]});
 };
}
test('Offline runtime transfer records one receipt and increments epoch atomically; website transfer route remains closed',async()=>withD1(async f=>{
 const {data}=await ready85(f),before=await authority84(f),nominationBefore=await rows84(f);
 mockBoth85();assert.equal((await nomination84(f,data,rehearsalEnv85)).status,403);
 mockBoth85();const r=await transfer85(f,data);assert.equal(r.status,200);const body=await r.json();
 assert.deepEqual(body,{mode:'offline-owner-transfer-rehearsal',authorityGranted:false,operationId:data.operationId,nominationId:data.nominationId,newEpoch:2,transferRecorded:true,nominationConsumed:true});
 const receipts=await receipts85(f);assert.equal(receipts.length,1);
 assert.equal(receipts[0].old_uid,ADMIN_UID);assert.equal(receipts[0].new_uid,next);assert.equal(receipts[0].old_epoch,1);assert.equal(receipts[0].new_epoch,2);
 assert.equal(receipts[0].old_changed_at,before[0].changed_at);assert.equal(receipts[0].nomination_id,data.nominationId);
 assert.deepEqual(await authority84(f),[{singleton_id:1,owner_uid:next,authority_epoch:2,changed_at:receipts[0].transferred_at}]);
 assert.deepEqual(await rows84(f),nominationBefore);assert.deepEqual(await state80(f),[[],[]]);
 mockBoth85();assert.equal((await transfer85(f,data)).status,403);
 mockRole83(next,{email:nomineeEmail84});assert.equal((await role83(f,nominee84)).status,403);
 assert.deepEqual(await receipts85(f),receipts);
}));
test('Offline transfer requires fresh candidate consent and current verified email and separate gate',async()=>withD1(async f=>{
 const {x,data}=await ready85(f),before=await authority84(f);
 for(const over of [{disabled:true},{validSince:String(now-20)},{email:'changed@example.invalid'},{emailVerified:false}]){
  mockBoth85(over);assert.equal((await transfer85(f,data)).status,403);
 }
 mockBoth85();
 for(const d of [{...data,consent:'bad'},{...data,proof:'wrong'},{...data,nominationId:'b'.repeat(32)},{...data,operationId:'bad'}])assert.equal((await transfer85(f,d)).status,403);
 assert.equal((await transfer85(f,data,{TEST_ONLY_OWNER_TRANSFER_REHEARSAL:'false'})).status,403);
 assert.equal((await transfer85(f,data,{TEST_ONLY_OWNER_TRANSFER_CONSENT_KEY:pilotEnv.PHASE8B_OWNER_PROOF_KEY})).status,403);
 mockNominee84();assert.equal((await nomination84(f,prepare85(x),rehearsalEnv85,nominee84)).status,403);
 assert.deepEqual(await authority84(f),before);assert.deepEqual(await receipts85(f),[]);
}));
test('Offline transfer rejects rotation and failed authority update; receipt rolls back with authority',async()=>withD1(async f=>{
 const {data}=await ready85(f),before=await authority84(f),n=await rows84(f);
 f.beforeBatch(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
 mockBoth85();assert.equal((await transfer85(f,data)).status,503);assert.deepEqual(await receipts85(f),[]);
 f.beforeBatch(null);await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 await f.db.prepare("CREATE TRIGGER deny_transfer85 BEFORE UPDATE ON preview_owner_authority BEGIN SELECT RAISE(ABORT,'local fixture'); END").run();
 mockBoth85();assert.equal((await transfer85(f,data)).status,503);
 assert.deepEqual(await authority84(f),before);assert.deepEqual(await receipts85(f),[]);assert.deepEqual(await rows84(f),n);
}));
test('Offline transfer rejects cancellation after consent and missing receipt table; no authority changes',async()=>withD1(async f=>{
 const {p,x,data}=await ready85(f),before=await authority84(f);
 mockAccount(ADMIN_UID);assert.equal((await nomination84(f,{action:'cancel',nominationId:x.nominationId,proof:p})).status,200);
 mockBoth85();assert.equal((await transfer85(f,data)).status,503);
 assert.deepEqual(await receipts85(f),[]);assert.deepEqual(await authority84(f),before);
 await f.db.prepare('DROP TABLE preview_owner_transfer_receipts').run();
 mockBoth85();assert.equal((await transfer85(f,data)).status,503);assert.deepEqual(await authority84(f),before);
}));
test('Offline transfer receipt prevents replay even after authority-only restore; one concurrent winner',async()=>withD1(async f=>{
 const {data}=await ready85(f);mockBoth85();
 const rs=await Promise.all([transfer85(f,data),transfer85(f,{...data,operationId:'9'.repeat(32)})]);
 assert.equal(rs.filter(r=>r.status===200).length,1);assert.ok(rs.every(r=>[200,403,503].includes(r.status)));
 const receipts=await receipts85(f);assert.equal(receipts.length,1);
 await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 mockBoth85();assert.equal((await transfer85(f,{...data,operationId:'a'.repeat(32)})).status,503);
 assert.deepEqual(await receipts85(f),receipts);assert.equal((await authority84(f))[0].authority_epoch,1);
}));

const checkpoint86=async f=>{
 const h=await inspectTransferHistory86(f.db);assert.ok(h);
 return {project:PROJECT_ID,host:HOST,phase:'ready',...h};
};
const decision86=(f,cp,mode='draft-write-pilot')=>decideRollback86(f.db,mode,async()=>cp);
async function transferred86(f){
 const {data}=await ready85(f);mockBoth85();assert.equal((await transfer85(f,data)).status,200);
 return checkpoint86(f);
}
test('Independent checkpoint model denies OFF even at epoch one; only consistent pilot may proceed without authority grant',async()=>withD1(async f=>{
 const cp=await checkpoint86(f);
 assert.equal(cp.epoch,1);assert.equal(cp.uid,ADMIN_UID);
 assert.deepEqual(await decision86(f,cp),{allowLegacy:false,allowPilot:true,authorityGranted:false,reason:'consistent-checkpoint'});
 for(const mode of [undefined,'off','diagnostic','unknown']){
  const r=await decideRollback86(f.db,mode,async()=>cp);
  assert.equal(r.allowLegacy,false);assert.equal(r.allowPilot,false);
 }
 assert.equal((await decision86(f,null)).allowPilot,false);
 assert.equal((await decision86(f,{...cp,phase:'transition'})).allowPilot,false);
 assert.equal((await decision86(f,{...cp,project:'wrong'})).allowPilot,false);
 assert.equal((await decision86(f,{...cp,host:'wrong'})).allowPilot,false);
 assert.equal((await decideRollback86(f.db,'draft-write-pilot',async()=>{throw Error('unavailable');})).allowPilot,false);
}));
test('Independent epoch-two checkpoint detects authority-only and combined D1 rollback',async()=>withD1(async f=>{
 const cp=await transferred86(f);assert.equal(cp.epoch,2);
 assert.equal((await decision86(f,cp)).allowPilot,true);
 assert.equal((await decision86(f,cp,'off')).allowLegacy,false);
 await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 assert.equal(await inspectTransferHistory86(f.db),null);
 assert.equal((await decision86(f,cp)).allowPilot,false);
 await f.db.prepare('DELETE FROM preview_owner_transfer_receipts').run();
 assert.equal((await inspectTransferHistory86(f.db)).epoch,1);
 assert.equal((await decision86(f,cp)).allowPilot,false);
 assert.equal((await decision86(f,cp,'off')).allowLegacy,false);
}));
test('Checkpoint digest detects internally consistent history rewrite and missing nomination evidence',async()=>withD1(async f=>{
 const cp=await transferred86(f);
 await f.db.prepare('UPDATE preview_owner_transfer_receipts SET operation_id=?').bind('c'.repeat(32)).run();
 const altered=await inspectTransferHistory86(f.db);assert.ok(altered);assert.notEqual(altered.historyDigest,cp.historyDigest);
 assert.equal((await decision86(f,cp)).allowPilot,false);
 await f.db.prepare("UPDATE preview_owner_nominations SET state='cancelled'").run();
 assert.equal(await inspectTransferHistory86(f.db),null);
 assert.equal((await decision86(f,cp)).allowPilot,false);
}));
test('Checkpoint transition/change during inspection, missing table and invalid checkpoint fail closed',async()=>withD1(async f=>{
 const cp=await checkpoint86(f);let calls=0;
 const changed=await decideRollback86(f.db,'draft-write-pilot',async()=>++calls===1?cp:{...cp,phase:'transition'});
 assert.equal(changed.allowPilot,false);assert.equal(changed.reason,'checkpoint-changed');
 calls=0;assert.equal((await decideRollback86(f.db,'draft-write-pilot',async()=>++calls===1?cp:{...cp,historyDigest:'0'.repeat(64)})).allowPilot,false);
 for(const bad of [{...cp,epoch:'1'},{...cp,extra:true},{...cp,historyDigest:'bad'}])assert.equal((await decision86(f,bad)).allowPilot,false);
 await f.db.prepare('DROP TABLE preview_owner_transfer_receipts').run();
 assert.equal((await decision86(f,cp)).allowPilot,false);
}));

async function cutoverCheckpoint87(owner,epoch,changedAt,history=[]){
 const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,HOST,owner,epoch,changedAt,history])))).toString('hex');
 return {PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE8B_OWNER_CUTOVER_CHECKPOINT:[epoch,owner,changedAt,hash].join(':')};
}
async function cutoverChain87(f){
 const op='8'.repeat(32),nom='6'.repeat(32),created=now-90,accepted=now-70,changed=now-60,expires=created+1800,code='a'.repeat(64),address='b'.repeat(64);
 await f.db.batch([
  f.db.prepare("INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at,state,candidate_uid,accepted_at) VALUES(?,?,?,?,?,?,'accepted',?,?)").bind(nom,code,address,ADMIN_UID,created,expires,next,accepted),
  f.db.prepare("INSERT INTO preview_owner_transfer_receipts(operation_id,nomination_id,old_uid,new_uid,old_epoch,new_epoch,old_changed_at,transferred_at,allowed) VALUES(?,?,?,?,1,2,?,?,1)").bind(op,nom,ADMIN_UID,next,now-100,changed),
  f.db.prepare("UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?").bind(next,changed)
 ]);
 return cutoverCheckpoint87(next,2,changed,[[op,nom,ADMIN_UID,next,1,2,now-100,changed,created,accepted,expires,code,address]]);
}
test('Cutover lock allows exact independent bootstrap checkpoint only in pilot; owner writes and candidate acceptance remain fenced',async()=>withD1(async f=>{
 const lock=await cutoverCheckpoint87(ADMIN_UID,1,now-100),p=await f.mint();
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p),lock)).status,201);
 mockRole83(ADMIN_UID);assert.equal((await role83(f,root,lock)).status,200);
 const x=await issue84(f,p);
 mockNominee84();assert.equal((await nomination84(f,accept84(x),lock,nominee84)).status,200);
 mockAccount(ADMIN_UID);
 assert.equal((await f.run(save(p),{...lock,PHASE8B_OWNER_CUTOVER_LOCK:undefined})).status,403);
 assert.equal((await f.run(save(p),{...lock,PHASE8B_OWNER_CUTOVER_CHECKPOINT:undefined})).status,403);
 assert.equal((await f.run(save(p),{...lock,PHASE8B_OWNER_CUTOVER_CHECKPOINT:lock.PHASE8B_OWNER_CUTOVER_CHECKPOINT.replace(/.$/,x=>x==='a'?'b':'a')})).status,403);
 assert.equal((await f.run(save(p),{...lock,PHASE8B_OWNER_AUTHORITY_MODE:'off'})).status,503);
}));
test('Cutover checkpoint admits transferred owner with complete retained chain, refuses bootstrap and OFF fallback',async()=>withD1(async f=>{
 const lock=await cutoverChain87(f);
 mockRole83(next);const r=await role83(f,future,lock);assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{mode:'preview-owner-role-diagnostic',role:'owner',authorityEpoch:2,authorityGranted:false});
 mockRole83(ADMIN_UID);assert.equal((await role83(f,root,lock)).status,403);
 for(const jwt of [root,future]){
  assert.equal((await role83(f,jwt,{...lock,PHASE8B_OWNER_AUTHORITY_MODE:'off'},{})).status,503);
  assert.equal((await role83(f,jwt,{...lock,PHASE8B_OWNER_AUTHORITY_MODE:undefined},{})).status,503);
 }
}));
test('Cutover independent checkpoint rejects restored authority, deleted receipts and same-tuple history tampering',async()=>withD1(async f=>{
 const lock=await cutoverChain87(f);
 mockRole83(next);assert.equal((await role83(f,future,lock)).status,200);
 await f.db.prepare("UPDATE preview_owner_nominations SET email_hash=?").bind('c'.repeat(64)).run();
 mockRole83(next);assert.equal((await role83(f,future,lock)).status,403);
 await f.db.prepare("UPDATE preview_owner_nominations SET email_hash=?").bind('b'.repeat(64)).run();
 await f.db.prepare("DELETE FROM preview_owner_transfer_receipts").run();
 assert.equal((await role83(f,future,lock)).status,403);
 await f.db.prepare("UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?").bind(ADMIN_UID,now-100).run();
 mockRole83(ADMIN_UID);assert.equal((await role83(f,root,lock)).status,403);
 assert.equal((await role83(f,root,{...lock,PHASE8B_OWNER_AUTHORITY_MODE:'off'},{})).status,503);
}));
test('Cutover lock denies missing table, malformed configuration and mismatched candidate tenure before mutation',async()=>withD1(async f=>{
 const lock=await cutoverCheckpoint87(ADMIN_UID,1,now-100),p=await f.mint(),x=await issue84(f,p),before=await rows84(f);
 const bad={...lock,PHASE8B_OWNER_CUTOVER_CHECKPOINT:'02:invalid'};
 mockNominee84();assert.equal((await nomination84(f,accept84(x),bad,nominee84)).status,403);
 await f.db.prepare('DROP TABLE preview_owner_transfer_receipts').run();
 assert.equal((await nomination84(f,accept84(x),lock,nominee84)).status,403);
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p),lock)).status,403);
 assert.deepEqual(await rows84(f),before);assert.deepEqual(await f.rows(),[]);
}));

async function withStore87(fn){
 const dir=mkdtempSync(join(tmpdir(),'owner-checkpoint-87-')),path=join(dir,'checkpoint.sqlite');
 let store=createCheckpointStore87(path);
 try{await fn({get store(){return store;},path,reopen(){store.close();store=reopenCheckpointStore87(path);return store;}});}
 finally{store.close();rmSync(dir,{recursive:true,force:true});}
}
const intent87=d=>({operationId:d.operationId,nominationId:d.nominationId,candidateUid:next});
test('Independent durable checkpoint survives process reopen and refuses repeated enrollment or stale revision',async()=>withD1(async f=>withStore87(async s=>{
 const cp=await enroll87(s.store,f.db);assert.equal(cp.revision,1);assert.equal(cp.epoch,1);
 assert.deepEqual(s.reopen().read(),cp);
 await assert.rejects(enroll87(s.store,f.db));
 assert.throws(()=>createCheckpointStore87(s.path));
 assert.equal((await decide87(s.store,f.db,'off')).allowLegacy,false);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,true);
 const {data}=await ready85(f);
 const pending=await reserve87(s.store,f.db,1,intent87(data));
 assert.equal(pending.phase,'transition');assert.equal(pending.revision,2);
 assert.deepEqual(s.reopen().read(),pending);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,false);
 assert.equal(await reconcile87(s.store,f.db,2),null);
 await assert.rejects(reserve87(s.store,f.db,1,intent87(data)));
 assert.equal(s.store.read().phase,'transition');
})));
test('Independent checkpoint compare-and-append has a single reservation winner across connections',async()=>withD1(async f=>withStore87(async s=>{
 await enroll87(s.store,f.db);const {data}=await ready85(f);
 const second=reopenCheckpointStore87(s.path);
 try{
  const rs=await Promise.allSettled([reserve87(s.store,f.db,1,intent87(data)),reserve87(second,f.db,1,{...intent87(data),operationId:'b'.repeat(32)})]);
  assert.equal(rs.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(s.store.read().revision,2);assert.deepEqual(second.read(),s.store.read());
 }finally{second.close();}
})));
test('Recover committed transfer after lost response and reopen; retained independent store detects full target rollback',async()=>withD1(async f=>withStore87(async s=>{
 await enroll87(s.store,f.db);const {data}=await ready85(f);
 await reserve87(s.store,f.db,1,intent87(data));
 mockBoth85();assert.equal((await transfer85(f,data)).status,200);
 s.reopen();
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,false);
 const cp=await reconcile87(s.store,f.db,2);assert.ok(cp);assert.equal(cp.epoch,2);assert.equal(cp.revision,3);assert.equal(cp.uid,next);
 assert.deepEqual(s.reopen().read(),cp);
 assert.equal(await reconcile87(s.store,f.db,2),null);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,true);
 await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
 await f.db.prepare('DELETE FROM preview_owner_transfer_receipts').run();
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,false);
 assert.equal((await decide87(s.store,f.db,'off')).allowLegacy,false);
 assert.deepEqual(s.store.read(),cp);
})));
test('Recovery refuses wrong operation or nomination and stays locked rather than adopting an unreserved transfer',async()=>withD1(async f=>withStore87(async s=>{
 await enroll87(s.store,f.db);const {data}=await ready85(f);
 await reserve87(s.store,f.db,1,{...intent87(data),operationId:'b'.repeat(32)});
 mockBoth85();assert.equal((await transfer85(f,data)).status,200);
 assert.equal(await reconcile87(s.store,f.db,2),null);
 assert.equal(s.store.read().phase,'transition');
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,false);
})));
test('Recovery denies rewritten predecessor evidence, missing target history and unavailable checkpoint',async()=>withD1(async f=>withStore87(async s=>{
 await enroll87(s.store,f.db);const {data}=await ready85(f);
 await reserve87(s.store,f.db,1,intent87(data));mockBoth85();assert.equal((await transfer85(f,data)).status,200);
 await f.db.prepare('UPDATE preview_owner_transfer_receipts SET old_changed_at=old_changed_at-1').run();
 assert.equal(await reconcile87(s.store,f.db,2),null);
 await f.db.prepare('DROP TABLE preview_owner_transfer_receipts').run();
 assert.equal(await reconcile87(s.store,f.db,2),null);
 assert.equal((await decide87({read(){throw Error('unavailable');}},f.db,'draft-write-pilot')).allowPilot,false);
 assert.equal(s.store.read().phase,'transition');
})));

test('Recovery checkpoint digest agrees with actual cutover admission at bootstrap and transferred epoch',async()=>withD1(async f=>withStore87(async s=>{
 const cp=await enroll87(s.store,f.db);
 const lock=await cutoverCheckpoint87(ADMIN_UID,1,now-100);
 assert.equal([cp.epoch,cp.uid,cp.changedAt,cp.historyDigest].join(':'),lock.PHASE8B_OWNER_CUTOVER_CHECKPOINT);
 mockRole83(ADMIN_UID);assert.equal((await role83(f,root,lock)).status,200);
 await reserve87(s.store,f.db,1,{operationId:'8'.repeat(32),nominationId:'6'.repeat(32),candidateUid:next});
 const successorLock=await cutoverChain87(f);
 const recovered=await reconcile87(s.store,f.db,2);
 assert.ok(recovered);assert.equal([recovered.epoch,recovered.uid,recovered.changedAt,recovered.historyDigest].join(':'),successorLock.PHASE8B_OWNER_CUTOVER_CHECKPOINT);
 mockRole83(next);assert.equal((await role83(f,future,successorLock)).status,200);
 mockRole83(ADMIN_UID);assert.equal((await role83(f,root,lock)).status,403);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,true);
})));

const reserved89=(f,store,data,lock,revision=2,over={})=>f.directory(ctx=>rehearseReservedTransfer89(ctx,store,revision),'/api/auth/admin/preview-owner-nomination',data,{...nominationEnv84,...rehearsalEnv85,...lock,TEST_ONLY_OWNER_RESERVED_TRANSFER_REHEARSAL:'true',...over});
async function ready89(f,s){
 const cp=await enroll87(s.store,f.db),{data}=await ready85(f);
 const lock={PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE8B_OWNER_CUTOVER_CHECKPOINT:[cp.epoch,cp.uid,cp.changedAt,cp.historyDigest].join(':')};
 return {cp,data,lock};
}
test('Reserved transfer coordinator requires matching independent checkpoint, reservation, identity and consent before dispatch',async()=>withD1(async f=>withStore87(async s=>{
 const {data,lock}=await ready89(f,s);
 mockBoth85();assert.equal((await reserved89(f,s.store,data,lock)).status,403);
 await reserve87(s.store,f.db,1,intent87(data));
 for(const [d,l,r,over] of [[{...data,operationId:'b'.repeat(32)},lock,2,{}],[{...data,nominationId:'b'.repeat(32)},lock,2,{}],[data,lock,1,{}],[data,{...lock,PHASE8B_OWNER_CUTOVER_CHECKPOINT:'bad'},2,{}],[data,lock,2,{TEST_ONLY_OWNER_RESERVED_TRANSFER_REHEARSAL:'false'}],[{...data,consent:'bad'},lock,2,{}],[{...data,proof:'bad'},lock,2,{}]]){
  mockBoth85();assert.equal((await reserved89(f,s.store,d,l,r,over)).status,403);
 }
 mockBoth85({disabled:true});assert.equal((await reserved89(f,s.store,data,lock)).status,403);
 assert.equal(s.store.read().phase,'transition');assert.equal(s.store.read().revision,2);
 assert.deepEqual(await receipts85(f),[]);assert.equal((await authority84(f))[0].authority_epoch,1);
})));
test('Reserved transfer dispatch and reconcile exactly once, concurrent replay cannot write another receipt',async()=>withD1(async f=>withStore87(async s=>{
 const {data,lock}=await ready89(f,s);await reserve87(s.store,f.db,1,intent87(data));
 let batches=0;f.beforeBatch(async()=>{batches++;assert.equal(s.store.read().phase,'dispatched');assert.equal(s.store.read().revision,3);assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,false);});
 mockBoth85();const rs=await Promise.all([reserved89(f,s.store,data,lock),reserved89(f,s.store,data,lock)]);
 assert.equal(rs.filter(r=>r.status===200).length,1);assert.ok(rs.every(r=>[200,403].includes(r.status)));
 const body=await rs.find(r=>r.status===200).json();assert.deepEqual(body,{mode:'offline-reserved-transfer-rehearsal',authorityGranted:false,transferRecorded:true,checkpointReconciled:true,epoch:2,revision:4});
 assert.equal(batches,1);assert.equal((await receipts85(f)).length,1);assert.equal(s.reopen().read().epoch,2);
 assert.equal((await reserved89(f,s.store,data,lock)).status,403);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,true);
})));
test('Dispatched transfer remains locked after D1 batch failure, reopen cannot redispatch',async()=>withD1(async f=>withStore87(async s=>{
 const {data,lock}=await ready89(f,s);await reserve87(s.store,f.db,1,intent87(data));
 await f.db.prepare("CREATE TRIGGER deny_transfer89 BEFORE UPDATE ON preview_owner_authority BEGIN SELECT RAISE(ABORT,'local fixture'); END").run();
 mockBoth85();assert.equal((await reserved89(f,s.store,data,lock)).status,503);
 assert.equal(s.reopen().read().phase,'dispatched');assert.deepEqual(await receipts85(f),[]);assert.equal((await authority84(f))[0].authority_epoch,1);
 assert.equal(await reconcile87(s.store,f.db,3),null);
 assert.equal((await reserved89(f,s.store,data,lock,3)).status,403);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,false);
})));
test('Reserved transfer recovery reconciles a committed batch with lost response without replaying D1',async()=>withD1(async f=>withStore87(async s=>{
 const {data,lock}=await ready89(f,s);await reserve87(s.store,f.db,1,intent87(data));
 // Simulate a response lost after the dispatch claim and D1 commit, before
 // independent finalization. Only the read/append reconciliation is retried.
 const flaky={read:()=>s.store.read(),append:(revision,state)=>{
  if(state.phase==='ready'&&revision===3)throw Error('independent store unavailable');
  return s.store.append(revision,state);
 }};
 mockBoth85();assert.equal((await reserved89(f,flaky,data,lock)).status,503);
 assert.equal(s.reopen().read().phase,'dispatched');assert.equal((await receipts85(f)).length,1);
 assert.equal((await reserved89(f,s.store,data,lock,3)).status,403);
 const recovered=await reconcile87(s.store,f.db,3);assert.equal(recovered?.epoch,2);assert.equal(recovered?.revision,4);
 assert.equal((await receipts85(f)).length,1);
 assert.equal((await decide87(s.store,f.db,'draft-write-pilot')).allowPilot,true);
})));
