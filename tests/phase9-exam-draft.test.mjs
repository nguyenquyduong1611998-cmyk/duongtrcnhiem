import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {MAX_DRAFT_REQUEST_BYTES} from '../functions/_shared/phase9-question-bank-draft.mjs';
import {onRequestPost as route} from '../functions/api/phase9/admin/exam-drafts.js';
import {onRequestPost as bankRoute} from '../functions/api/phase9/admin/question-bank.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'phase9-draft-test'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,overrides={}){
 const now=Math.floor(Date.now()/1000);
 const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:now-20,iat:now-1,exp:now+600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...overrides});
 return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const admin=await token(ADMIN_UID),observer=await token('syntheticObserver'),student=await token('student_'+'a'.repeat(32),{firebase:{sign_in_provider:'custom'}});
const oldFetch=globalThis.fetch;
globalThis.fetch=async url=>{
 assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
 return new Response(JSON.stringify({keys:[jwk]}),{headers:{'content-type':'application/json'}});
};
test.after(()=>{globalThis.fetch=oldFetch;});
const url='https://'+HOST+'/api/phase9/admin/exam-drafts';
const id=i=>'p9_exam_'+i.toString(16).padStart(32,'0');
const q={text:'2 + 2?',options:['1','2','3','4'],correctIndex:3,explanation:'4'};
const q2={...q,text:'3 + 1?'};
const create=(i=1,patch={})=>({action:'create',examId:id(i),sourceVersion:7,title:'Đề DEMO',minutes:25,mode:'random',indices:[1,0],synthetic:true,...patch});
const list={action:'list'},get=i=>({action:'get',examId:id(i)});
function fixture(apply=true){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync('serverless/d1-phase9b-question-bank-draft.sql','utf8'));
 sqlite.prepare('INSERT INTO phase9_question_bank_draft VALUES(1,7,?,unixepoch())').run(JSON.stringify([q,q2]));
 sqlite.exec("CREATE TABLE untouched(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO untouched VALUES(1,'DEMO')");
 if(apply){const migration=readFileSync('serverless/d1-phase9c-exam-drafts.sql','utf8');sqlite.exec(migration);sqlite.exec(migration);}
 let calls=0,wrong=0,hook=null;
 const db={prepare(sql){calls++;const stmt=sqlite.prepare(sql);function op(params=[]){return {bind:(...v)=>op(v),async first(){return stmt.get(...params)??null;},async all(){return {success:true,results:stmt.all(...params)};},async run(){if(hook&&sql.startsWith('INSERT INTO phase9_exam_drafts')){const fn=hook;hook=null;fn();}return {success:true,meta:{changes:Number(stmt.run(...params).changes)}};}};}return op();}};
 const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true'};
 const req=(target,data,jwt,headers,raw)=>new Request(target,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:raw??JSON.stringify(data)});
 const run=(data=list,jwt=admin,overrides={},target=url,headers={},raw)=>route({request:req(target,data,jwt,headers,raw),env:{...env,...overrides}});
 const bank=(data)=>bankRoute({request:req('https://'+HOST+'/api/phase9/admin/question-bank',data,admin,{}),env});
 return {sqlite,run,bank,hook:fn=>{hook=fn;},counts:()=>({calls,wrong}),rows:()=>sqlite.prepare('SELECT * FROM phase9_exam_drafts').all(),source:()=>sqlite.prepare('SELECT * FROM phase9_question_bank_draft').all()};
}
test('create/load/list immutable snapshot; replay even after bank change; metadata has no answer data',async()=>{
 const f=fixture();try{
  const source=f.source();assert.deepEqual(await (await f.run()).json(),{exams:[]});
  const r=await f.run(create());assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
  const receipt=await r.json();assert.equal(receipt.examId,id(1));assert.equal(receipt.sourceVersion,7);assert.ok(receipt.createdAt>0);
  const exam=(await (await f.run(get(1))).json()).exam;assert.deepEqual(exam.questions,[q2,q]);assert.deepEqual(exam.indices,[1,0]);assert.equal(exam.minutes,25);
  const summaries=(await (await f.run()).json()).exams;assert.deepEqual(summaries,[{examId:id(1),sourceVersion:7,title:'Đề DEMO',minutes:25,mode:'random',createdAt:receipt.createdAt,questionCount:2}]);
  assert.deepEqual(f.source(),source);assert.deepEqual(await (await f.run(create())).json(),receipt);
  assert.equal((await f.run(create(1,{minutes:30}))).status,409);
  assert.equal((await f.run(get(2))).status,404);
  assert.equal((await f.bank({action:'save',version:7,questions:[],synthetic:true})).status,200);
  assert.deepEqual(await (await f.run(create())).json(),receipt);
  assert.deepEqual((await (await f.run(get(1))).json()).exam,exam);
  assert.equal((await f.run(create(2))).status,409);
  assert.equal(f.rows().length,1);assert.equal(f.counts().wrong,0);
  assert.deepEqual(f.sqlite.prepare('SELECT * FROM untouched').get().value,'DEMO');
 }finally{f.sqlite.close();}
});
test('signed Admin only and all deployment, origin and owner fences deny before SQL',async()=>{
 const f=fixture();try{
  for(const jwt of [null,observer,student,'bad',await token(ADMIN_UID,{exp:1}),await token(ADMIN_UID,{aud:'wrong'})])
   for(const data of [list,get(1),create()])assert.equal((await f.run(data,jwt)).status,403);
  for(const over of [{PHASE9_EXAM_DRAFT_ENABLED:undefined},{PHASE4_PREVIEW_HOST_OPT_IN:'false'},{PHASE4_STAGING_HOSTNAME:'duongtrcnhiem-test.pages.dev'}])assert.equal((await f.run(list,admin,over)).status,404);
  for(const host of ['duongtrcnhiem-test.pages.dev','hash.duongtrcnhiem-test.pages.dev',HOST+'.evil.invalid'])assert.equal((await f.run(list,admin,{},'https://'+host+'/api/phase9/admin/exam-drafts')).status,404);
  for(const over of [{AUTH_DB_PREVIEW:undefined},{PHASE8B_OWNER_AUTHORITY_MODE:'active'},{PHASE8B_OWNER_CUTOVER_LOCK:'locked'}])assert.equal((await f.run(list,admin,over)).status,503);
  assert.equal((await f.run(list,admin,{},url+'?x=1')).status,400);
  assert.equal((await f.run(list,admin,{},url,{origin:'https://evil.invalid'})).status,403);
  assert.equal((await f.run(list,admin,{},url,{'content-type':'text/plain'})).status,415);
  assert.deepEqual(f.counts(),{calls:0,wrong:0});
 }finally{f.sqlite.close();}
});
test('invalid request, forged questions, stale version, empty bank and oversize fail without writes',async()=>{
 const f=fixture();try{
  const before=f.source();
  for(const data of [create(1,{questions:[q]}),create(1,{synthetic:false}),create(1,{indices:[0,0]}),create(1,{indices:[-1]}),create(1,{indices:[2]}),create(1,{indices:[1,0],mode:'manual'}),create(1,{mode:'other'}),create(1,{indices:[]}),create(1,{indices:[1.5]}),create(1,{minutes:241}),create(1,{title:' '}),create(1,{title:'x'.repeat(121)}),create(1,{examId:'bad'}),{action:'delete',examId:id(1)},{action:'list',uid:'fake'}])assert.equal((await f.run(data)).status,400,JSON.stringify(data));
  assert.equal((await f.run(create(1,{sourceVersion:6}))).status,409);
  assert.equal((await f.run(list,admin,{},url,{},' '.repeat(MAX_DRAFT_REQUEST_BYTES+1))).status,413);
  assert.equal((await f.run(list,admin,{},url,{},'{')).status,400);
  assert.deepEqual(f.rows(),[]);assert.deepEqual(f.source(),before);
  await f.bank({action:'save',version:7,questions:[],synthetic:true});
  assert.equal((await f.run(create(1,{sourceVersion:8,indices:[0]}))).status,400);
 }finally{f.sqlite.close();}
});
test('atomic source race, same ID race and capacity cap',async()=>{
 const f=fixture();try{
  f.hook(()=>f.sqlite.prepare('UPDATE phase9_question_bank_draft SET version=8').run());
  const stale=await f.run(create());assert.equal(stale.status,409);assert.deepEqual(await stale.json(),{error:'SOURCE_VERSION_CONFLICT'});assert.deepEqual(f.rows(),[]);
  const body=create(1,{sourceVersion:8});
  const same=await Promise.all([f.run(body),f.run(body)]);assert.deepEqual(same.map(x=>x.status),[200,200]);assert.deepEqual(await same[0].json(),await same[1].json());assert.equal(f.rows().length,1);
  const clash=await Promise.all([f.run(create(2,{sourceVersion:8})),f.run(create(2,{sourceVersion:8,minutes:30}))]);assert.deepEqual(clash.map(x=>x.status).sort(),[200,409]);
  for(let i=3;i<=99;i++)assert.equal((await f.run(create(i,{sourceVersion:8}))).status,200);
  const cap=await Promise.all([f.run(create(100,{sourceVersion:8})),f.run(create(101,{sourceVersion:8}))]);assert.deepEqual(cap.map(x=>x.status).sort(),[200,409]);assert.deepEqual(await cap.find(x=>x.status===409).json(),{error:'EXAM_LIMIT_REACHED'});
  assert.equal(f.rows().length,100);assert.equal((await (await f.run()).json()).exams.length,100);
  assert.equal((await f.run(body)).status,200);
 }finally{f.sqlite.close();}
});
test('missing migration and corrupt snapshot fail safely',async()=>{
 const m=fixture(false);try{assert.equal((await m.run()).status,503);}finally{m.sqlite.close();}
 const f=fixture();try{
  await f.run(create());
  f.sqlite.prepare('UPDATE phase9_exam_drafts SET questions_json=?').run('[{},{}]');
  const r=await f.run(get(1));assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'SERVER_UNAVAILABLE'});
  assert.equal((await f.run(create())).status,503);
 }finally{f.sqlite.close();}
});

test('PR99 migration preserves old rows and enables CAS management, retired IDs never resurrect with flag off',async()=>{
 const f=fixture();try{
  const initial=await f.run(create());assert.equal(initial.status,200);
  const old=f.rows()[0],source=f.source();
  f.sqlite.exec(readFileSync('serverless/d1-phase9c-exam-management.sql','utf8'));
  assert.deepEqual(f.rows().map(row=>({...row})),[{...old,revision:1}]);assert.deepEqual(f.source(),source);
  const manage=(body,jwt=admin,over={})=>f.run(body,jwt,{PHASE9_EXAM_MANAGE_ENABLED:'true',...over});
  const g={action:'manage-get',examId:id(1)};
  const edit={action:'edit',examId:id(1),revision:1,title:'Edited DEMO',minutes:40,synthetic:true};
  const copy={action:'copy',examId:id(1),revision:2,newExamId:id(2),title:'Copied DEMO',synthetic:true};
  const del={action:'delete',examId:id(2),revision:1,synthetic:true};
  for(const body of [g,edit,copy,del]){
   assert.equal((await f.run(body)).status,400);
   for(const jwt of [observer,student,null])assert.equal((await manage(body,jwt)).status,403);
  }
  assert.equal((await f.run(get(1))).status,200);
  assert.equal((await manage(g)).status,200);assert.equal((await (await manage(g)).json()).exam.revision,1);
  for(const bad of [{...edit,questions:[q]},{...edit,synthetic:false},{...edit,minutes:241},{...edit,revision:0},{...copy,newExamId:id(1)},{...del,revision:0}])assert.equal((await manage(bad)).status,400);
  const concurrent=await Promise.all([manage(edit),manage({...edit,title:'Other DEMO'})]);assert.deepEqual(concurrent.map(x=>x.status).sort(),[200,409]);
  const edited=f.rows()[0];assert.equal(edited.revision,2);assert.equal(edited.minutes,40);
  for(const k of ['source_version','selection_mode','indices_json','questions_json','created_at'])assert.equal(edited[k],old[k]);
  assert.equal((await manage(edit)).status,409);
  assert.equal((await manage({...copy,revision:1})).status,409);
  assert.equal((await manage({action:'delete',examId:id(1),revision:1,synthetic:true})).status,409);
  assert.equal((await f.bank({action:'save',version:7,questions:[q],synthetic:true})).status,200);
  const clones=await Promise.all([manage(copy),manage(copy)]);assert.deepEqual(clones.map(x=>x.status).sort(),[200,409]);
  const clone=f.rows().find(x=>x.exam_id===id(2));assert.equal(clone.revision,1);assert.equal(clone.title,copy.title);
  for(const k of ['source_version','minutes','selection_mode','indices_json','questions_json'])assert.equal(clone[k],edited[k]);
  assert.equal((await manage({...del,revision:2})).status,409);
  assert.deepEqual(await (await manage(del)).json(),{examId:id(2),deleted:true});
  assert.equal((await manage(del)).status,404);assert.equal((await f.run(get(2))).status,404);
  assert.equal((await manage(copy)).status,409);
  assert.equal((await f.run(create(2,{sourceVersion:8,indices:[0]}))).status,503);
  assert.deepEqual(f.rows(),[edited]);
  assert.deepEqual(f.sqlite.prepare('SELECT * FROM phase9_exam_retired_ids').all().map(x=>x.exam_id),[id(2)]);
  assert.deepEqual(f.sqlite.prepare('SELECT * FROM untouched').get().value,'DEMO');
  assert.equal((await f.run(list)).status,200);
 }finally{f.sqlite.close();}
});
test('PR99 before migration fails closed without disabling original reads',async()=>{
 const f=fixture();try{await f.run(create());assert.equal((await f.run({action:'manage-get',examId:id(1)},admin,{PHASE9_EXAM_MANAGE_ENABLED:'true'})).status,503);assert.equal((await f.run(get(1))).status,200);}finally{f.sqlite.close();}
});
