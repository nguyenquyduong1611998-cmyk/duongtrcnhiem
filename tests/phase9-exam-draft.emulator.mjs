import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as bankRoute} from '../functions/api/phase9/admin/question-bank.js';
import {decodeAdminResults,requestPhase10AdminResults,requestAdminRangeReport,makeAdminResultsCsv,filterAdminResults,summarizeAdminResults} from '../src/utils/phase10AdminResultsClient.mjs';
import {onRequestPost as sessionRoute} from '../functions/api/phase10/session.js';
import {decodeSessionList,decodeSessionView,requestPhase10Session} from '../src/utils/phase10ExamSessionClient.mjs';
import {onRequestPost as catalogRoute} from '../functions/api/phase9/catalog.js';
import {decodeAdminPublications,decodeStudentCatalog,decodePublicationReceipt,requestPhase9Publication} from '../src/utils/phase9ExamPublicationClient.mjs';
import {onRequestPost as route} from '../functions/api/phase9/admin/exam-drafts.js';
import {prepareExamCreate,decodeExamCreate,decodeExamList,decodeExamGet,requestPhase9Exam} from '../src/utils/phase9ExamDraftClient.mjs';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'phase9-miniflare-test'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,provider='google.com'){
 const now=Math.floor(Date.now()/1000);
 const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:now-20,iat:now-1,exp:now+600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:provider}});
 return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const admin=await token(ADMIN_UID),observer=await token('syntheticObserver'),student=await token('student_'+'a'.repeat(32),'custom');
const oldFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url??input.href).href;
 if(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname))return oldFetch(input,init);
 assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
 return new Response(JSON.stringify({keys:[jwk]}),{headers:{'content-type':'application/json'}});
};
test.after(()=>{globalThis.fetch=oldFetch;});
const q={text:'2 + 2?',options:['1','2','3','4'],correctIndex:3,explanation:'4'},q2={...q,text:'3 + 1?'};
const id=i=>'p9_exam_'+i.toString(16).padStart(32,'0');
const create=(i=1,patch={})=>({action:'create',examId:id(i),sourceVersion:1,title:'Đề DEMO',minutes:25,mode:'random',indices:[1,0],synthetic:true,...patch});
test('actual local D1 route: atomic immutable snapshot, same-ID replay, concurrent capacity, signed roles',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000097'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const file of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+file,'utf8').replace(/^--.*$/gm,'').trim()).run();
  await db.prepare('CREATE TABLE unchanged(id INTEGER PRIMARY KEY,value TEXT)').run();await db.prepare("INSERT INTO unchanged VALUES(1,'DEMO')").run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true'};
  const send=(body,jwt=admin,handler=route,path='exam-drafts',extra={})=>handler({request:new Request('https://'+HOST+'/api/phase9/admin/'+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+jwt},body:JSON.stringify(body)}),env:{...env,...extra}});
  const bank=(version,questions)=>send({action:'save',version,questions,synthetic:true},admin,bankRoute,'question-bank');
  assert.equal((await bank(0,[q,q2])).status,200);
  const same=await Promise.all([send(create()),send(create())]);assert.deepEqual(same.map(x=>x.status),[200,200]);assert.deepEqual(await same[0].json(),await same[1].json());
  const get={action:'get',examId:id(1)},saved=(await (await send(get)).json()).exam;assert.deepEqual(saved.questions,[q2,q]);
  for(const who of [observer,student])for(const body of [{action:'list'},get,create(2)])assert.equal((await send(body,who)).status,403);
  assert.equal((await send(create(2),admin,route,'exam-drafts',{PHASE9_EXAM_DRAFT_ENABLED:'false'})).status,404);
  assert.equal((await bank(1,[q])).status,200);assert.deepEqual((await (await send(get)).json()).exam,saved);
  assert.equal((await send(create(2))).status,409);assert.equal((await send(create())).status,200);
  // Simulate bank update between application SELECT and atomic INSERT, using actual D1.
  const wrapped={prepare(sql){const stmt=db.prepare(sql);if(!sql.startsWith('INSERT INTO phase9_exam_drafts'))return stmt;return {bind(...args){return {async run(){await db.prepare('UPDATE phase9_question_bank_draft SET version=3 WHERE singleton_id=1').run();return stmt.bind(...args).run();}};}};}};
  const race=await send(create(2,{sourceVersion:2,indices:[0]}),admin,route,'exam-drafts',{AUTH_DB_PREVIEW:wrapped});assert.equal(race.status,409);
  // Populate 98 valid synthetic snapshots directly; then race for final slot.
  await db.batch(Array.from({length:98},(_,i)=>db.prepare('INSERT INTO phase9_exam_drafts SELECT ?,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at FROM phase9_exam_drafts WHERE exam_id=?').bind(id(i+2),id(1))));
  const cap=await Promise.all([send(create(100,{sourceVersion:3,indices:[0]})),send(create(101,{sourceVersion:3,indices:[0]}))]);assert.deepEqual(cap.map(x=>x.status).sort(),[200,409]);assert.deepEqual(await cap.find(x=>x.status===409).json(),{error:'EXAM_LIMIT_REACHED'});
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase9_exam_drafts').first()).n,100);
  assert.equal((await (await send({action:'list'})).json()).exams.length,100);
  assert.deepEqual(await db.prepare('SELECT * FROM unchanged').first(),{id:1,value:'DEMO'});
 }finally{await mf.dispose();}
});

test('PR98 browser transport against actual local D1: save lost response, read from second session, replay after bank change',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000098'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const file of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+file,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true'};
  const bank=(version,questions)=>bankRoute({request:new Request('https://'+HOST+'/api/phase9/admin/question-bank',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+admin},body:JSON.stringify({action:'save',version,questions,synthetic:true})}),env});
  assert.equal((await bank(0,[q,q2])).status,200);
  const b=prepareExamCreate({sourceVersion:1,title:'Đề PR98',minutes:30,mode:'random',indices:[1,0],questions:[q2,q]},()=> 'a'.repeat(32));
  let lose=true,calls=0;
  const send=async(path,init)=>{calls++;assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');const r=await route({request:new Request('https://'+HOST+path,init),env});if(lose&&JSON.parse(init.body).action==='create'){lose=false;assert.equal(r.status,200);throw Error('lost response');}return r;};
  const client=(body,jwt=admin)=>requestPhase9Exam({body,getToken:async()=>jwt,isCurrent:()=>true,send});
  await assert.rejects(client(b),/lost response/);assert.equal(calls,1);
  const second=await token(ADMIN_UID);
  const list=decodeExamList(await client({action:'list'},second));assert.equal(list.length,1);assert.equal(list[0].examId,b.examId);assert.equal(list[0].questionCount,2);
  const detail=decodeExamGet(await client({action:'get',examId:b.examId},second),b.examId);assert.deepEqual(detail.questions,[q2,q]);assert.deepEqual(detail.indices,[1,0]);
  assert.equal((await bank(1,[q])).status,200);
  assert.equal(decodeExamCreate(await client(b),b).createdAt,detail.createdAt);
  assert.deepEqual(decodeExamGet(await client({action:'get',examId:b.examId}),b.examId),detail);
  await assert.rejects(client({...b,examId:'p9_exam_'+'b'.repeat(32)}),/SOURCE_VERSION_CONFLICT/);
  for(const who of [student,observer])await assert.rejects(client({action:'get',examId:b.examId},who),/ADMIN_AUTH_REQUIRED/);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase9_exam_drafts').first()).n,1);
 }finally{await mf.dispose();}
});

test('PR99 actual local D1 migration, signed mutation CAS, copy snapshot and permanent retirement',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000099'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const file of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+file,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true'};
  const send=(body,jwt=admin,enabled=true,handler=route,path='exam-drafts')=>handler({request:new Request('https://'+HOST+'/api/phase9/admin/'+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+jwt},body:JSON.stringify(body)}),env:{...env,PHASE9_EXAM_MANAGE_ENABLED:enabled?'true':'false'}});
  const bank=(version,questions)=>send({action:'save',version,questions,synthetic:true},admin,true,bankRoute,'question-bank');
  assert.equal((await bank(0,[q,q2])).status,200);assert.equal((await send(create())).status,200);
  const old=await db.prepare('SELECT * FROM phase9_exam_drafts').first();
  const migration=readFileSync('serverless/d1-phase9c-exam-management.sql','utf8').replace(/^--.*$/gm,'').trim();
  const parts=migration.split(/\n(?=CREATE (?:TABLE|TRIGGER) )/);assert.equal(parts.length,4);
  await db.batch(parts.map(s=>db.prepare(s.trim())));
  assert.deepEqual(await db.prepare('SELECT * FROM phase9_exam_drafts').first(),{...old,revision:1});
  const edit={action:'edit',examId:id(1),revision:1,title:'Edited DEMO',minutes:40,synthetic:true};
  const copy={action:'copy',examId:id(1),revision:2,newExamId:id(2),title:'Copied DEMO',synthetic:true};
  const del={action:'delete',examId:id(2),revision:1,synthetic:true};
  for(const body of [edit,copy,del]){assert.equal((await send(body,admin,false)).status,400);for(const who of [student,observer])assert.equal((await send(body,who)).status,403);}
  const race=await Promise.all([send(edit),send({...edit,title:'Other DEMO'})]);assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
  assert.equal((await send({...copy,revision:1})).status,409);assert.equal((await bank(1,[q])).status,200);
  const copies=await Promise.all([send(copy),send(copy)]);assert.deepEqual(copies.map(x=>x.status).sort(),[200,409]);
  const detail=(await (await send({action:'manage-get',examId:id(2)})).json()).exam;assert.equal(detail.revision,1);assert.equal(detail.minutes,40);assert.deepEqual(detail.questions,[q2,q]);assert.deepEqual(detail.indices,[1,0]);
  const deleted=await send(del);assert.equal(deleted.status,200);assert.deepEqual(await deleted.json(),{examId:id(2),deleted:true});
  assert.equal((await send({action:'get',examId:id(2)},admin,false)).status,404);
  assert.equal((await send(copy)).status,409);
  assert.equal((await send(create(2,{sourceVersion:2,indices:[0]}),admin,false)).status,503);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase9_exam_drafts').first()).n,1);
  assert.equal((await db.prepare('SELECT exam_id FROM phase9_exam_retired_ids').first()).exam_id,id(2));
  assert.equal((await send({action:'list'},admin,false)).status,200);
 }finally{await mf.dispose();}
});

test('PR100 actual D1: immutable publication, concurrent replay and withdrawal, signed active learner catalog without questions or answers',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000100'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const f of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  await db.batch(migration('d1-phase9c-exam-management.sql'));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const uid='student_'+'a'.repeat(32);
  await db.prepare("INSERT INTO demo_students VALUES(?,'test_hv_demo',0,1)").bind(uid).run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true',PHASE9_EXAM_MANAGE_ENABLED:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true'};
  const send=(body,jwt=admin,handler=route,path='admin/exam-drafts',extra={},host=HOST,headers={})=>handler({request:new Request('https://'+host+'/api/phase9/'+path,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:JSON.stringify(body)}),env:{...env,...extra}});
  const bank=(version,questions)=>send({action:'save',version,questions,synthetic:true},admin,bankRoute,'admin/question-bank');
  const catalog=(body={action:'list'},jwt=student,extra={},host=HOST,headers={})=>send(body,jwt,catalogRoute,'catalog',extra,host,headers);
  const publish={action:'publish',examId:id(1),revision:1,synthetic:true};
  const pubId=id(1)+':1';
  const list={action:'publication-list'};
  assert.equal((await bank(0,[q,q2])).status,200);assert.equal((await send(create())).status,200);
  const before=await db.prepare('SELECT * FROM phase9_exam_drafts').first(),beforeBank=await db.prepare('SELECT * FROM phase9_question_bank_draft').first();
  assert.equal((await send(list)).status,503);assert.equal((await send({action:'list'})).status,200);
  await db.batch(migration('d1-phase9c-exam-publication.sql'));
  assert.deepEqual(await db.prepare('SELECT * FROM phase9_exam_drafts').first(),before);assert.deepEqual(await db.prepare('SELECT * FROM phase9_question_bank_draft').first(),beforeBank);
  assert.deepEqual(await (await send(list)).json(),{publications:[]});
  assert.deepEqual(await (await catalog()).json(),{publications:[]});
  for(const who of [student,observer,null])for(const body of [publish,list,{action:'withdraw',publicationId:pubId,synthetic:true}])assert.equal((await send(body,who)).status,403);
  for(const who of [admin,observer,null,'bad'])assert.equal((await catalog({action:'list'},who)).status,401);
  for(const flags of [{PHASE9_EXAM_PUBLICATION_ENABLED:'false'},{PHASE9_STUDENT_CATALOG_ENABLED:'false'},{PHASE4_PREVIEW_HOST_OPT_IN:'false'}])assert.equal((await catalog({action:'list'},student,flags)).status,404);
  assert.equal((await send(publish,admin,route,'admin/exam-drafts',{PHASE9_EXAM_PUBLICATION_ENABLED:'false'})).status,404);
  assert.equal((await send(publish,admin,route,'admin/exam-drafts',{PHASE8B_OWNER_AUTHORITY_MODE:'active'})).status,503);
  assert.equal((await catalog({action:'list'},student,{},'hash.duongtrcnhiem-test.pages.dev')).status,404);
  assert.equal((await catalog({action:'list'},student,{},HOST,{origin:'https://evil.invalid'})).status,403);
  for(const body of [publish,{action:'get',publicationId:pubId},{action:'list',uid},{action:'list',questions:true}])assert.equal((await catalog(body)).status,400);
  for(const body of [{...publish,questions:[q]},{...publish,synthetic:false},{...publish,revision:0},{...publish,examId:'bad'}])assert.equal((await send(body)).status,400);
  assert.equal((await send({...publish,revision:2})).status,409);
  assert.equal((await send({...publish,examId:id(2)})).status,404);
  const replies=await Promise.all([send(publish),send(publish)]);assert.deepEqual(replies.map(r=>r.status),[200,200]);assert.match(replies[0].headers.get('cache-control'),/no-store/);
  const receipt=await replies[0].json();assert.deepEqual(await replies[1].json(),receipt);assert.equal(decodePublicationReceipt(receipt,pubId).withdrawnAt,null);
  const pub=await db.prepare('SELECT * FROM phase9_exam_publications').first();
  for(const k of ['exam_id','source_version','title','minutes','selection_mode','indices_json','questions_json','created_at'])assert.equal(pub[k],before[k]);
  assert.equal(pub.draft_revision,1);
  const c=await catalog();assert.equal(c.status,200);assert.match(c.headers.get('cache-control'),/no-store/);
  const data=await c.json();assert.deepEqual(Object.keys(data.publications[0]).sort(),['minutes','publicationId','publishedAt','questionCount','title']);assert.equal(decodeStudentCatalog(data).length,1);assert.equal(decodeAdminPublications(await (await send(list)).json()).length,1);
  // Real browser transport contract; no token in responses or extra fields.
  const client=await requestPhase9Publication({admin:false,getToken:async()=>student,isCurrent:()=>true,body:{action:'list'},send:async(path,init)=>{assert.equal(path,'/api/phase9/catalog');assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');return catalogRoute({request:new Request('https://'+HOST+path,init),env});}});
  assert.deepEqual(client,data);
  await db.prepare('UPDATE demo_students SET active=0').run();assert.equal((await catalog()).status,401);
  await db.prepare('UPDATE demo_students SET active=1,credential_version=1').run();assert.equal((await catalog()).status,401);
  await db.prepare('UPDATE demo_students SET credential_version=0').run();assert.equal((await catalog()).status,200);
  assert.equal((await bank(1,[q])).status,200);
  const edit={action:'edit',examId:id(1),revision:1,title:'Edited draft',minutes:60,synthetic:true};
  assert.equal((await send(edit)).status,200);assert.deepEqual(await db.prepare('SELECT * FROM phase9_exam_publications').first(),pub);
  assert.deepEqual(await (await send(publish)).json(),receipt);
  assert.equal((await send({action:'delete',examId:id(1),revision:2,synthetic:true})).status,200);
  assert.deepEqual(await db.prepare('SELECT * FROM phase9_exam_publications').first(),pub);
  assert.deepEqual(await (await catalog()).json(),data);
  await assert.rejects(db.prepare("UPDATE phase9_exam_publications SET title='tamper'").run());
  await assert.rejects(db.prepare('DELETE FROM phase9_exam_publications').run());
  const withdraw={action:'withdraw',publicationId:pubId,synthetic:true};
  const w=await send(withdraw);assert.equal(w.status,200);
  const wr=await w.json();assert.ok(decodePublicationReceipt(wr,pubId,true).withdrawnAt>=pub.published_at);
  assert.deepEqual(await (await send(withdraw)).json(),wr);
  assert.deepEqual(await (await send(publish)).json(),wr);
  assert.deepEqual(await (await catalog()).json(),{publications:[]});
  assert.equal((await send({action:'withdraw',publicationId:id(2)+':1',synthetic:true})).status,404);
  await assert.rejects(db.prepare('UPDATE phase9_exam_publications SET withdrawn_at=NULL').run());
  // Capacity includes withdrawn versions; no silent pruning.
  await db.batch(Array.from({length:98},(_,i)=>db.prepare('INSERT INTO phase9_exam_publications(publication_id,exam_id,draft_revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at) SELECT ?,?,1,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at FROM phase9_exam_publications WHERE publication_id=?').bind(id(i+10)+':1',id(i+10),pubId)));
  for(const i of [2,3])assert.equal((await send(create(i,{sourceVersion:2,indices:[0]}))).status,200);
  const cap=await Promise.all([send({...publish,examId:id(2)}),send({...publish,examId:id(3)})]);assert.deepEqual(cap.map(r=>r.status).sort(),[200,409]);assert.deepEqual(await cap.find(r=>r.status===409).json(),{error:'PUBLICATION_LIMIT_REACHED'});
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase9_exam_publications').first()).n,100);
  assert.equal(decodeStudentCatalog(await (await catalog()).json()).length,99);
 }finally{await mf.dispose();}
});

test('PR101 actual D1: signed student one-time shuffled session, immutable time, progress CAS, expiry and withdrawal',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000101'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const f of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  for(const f of ['d1-phase9c-exam-management.sql','d1-phase9c-exam-publication.sql'])await db.batch(migration(f));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const uid='student_'+'a'.repeat(32),uid2='student_'+'b'.repeat(32),uid3='student_'+'c'.repeat(32);
  const student2=await token(uid2,'custom'),student3=await token(uid3,'custom');
  for(const u of [uid,uid2,uid3])await db.prepare("INSERT INTO demo_students VALUES(?,'test_hv_demo',0,1)").bind(u).run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true',PHASE9_EXAM_MANAGE_ENABLED:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE10_EXAM_SESSION_ENABLED:'true'};
  const send=(handler,path,body,jwt,extra={},host=HOST,headers={})=>handler({request:new Request('https://'+host+path,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:JSON.stringify(body)}),env:{...env,...extra}});
  const adm=body=>send(route,'/api/phase9/admin/exam-drafts',body,admin);
  const session=(body,jwt=student,extra={},host=HOST,headers={})=>send(sessionRoute,'/api/phase10/session',body,jwt,extra,host,headers);
  const catalog=()=>send(catalogRoute,'/api/phase9/catalog',{action:'list'},student);
  assert.equal((await send(bankRoute,'/api/phase9/admin/question-bank',{action:'save',version:0,questions:[q,q2],synthetic:true},admin)).status,200);
  for(const i of [1,2]){assert.equal((await adm(create(i))).status,200);assert.equal((await adm({action:'publish',examId:id(i),revision:1,synthetic:true})).status,200);}
  const oldPub=(await db.prepare('SELECT * FROM phase9_exam_publications ORDER BY publication_id').all()).results;
  const oldDraft=(await db.prepare('SELECT * FROM phase9_exam_drafts ORDER BY exam_id').all()).results;
  const oldBank=await db.prepare('SELECT * FROM phase9_question_bank_draft').first();
  const publicationId=id(1)+':1',otherId=id(2)+':1',start={action:'start',publicationId},read={action:'read',publicationId},list={action:'list'};
  assert.equal((await session(list,student,{PHASE10_EXAM_SESSION_ENABLED:'false'})).status,404);
  assert.equal((await session(start)).status,503);
  await db.batch(migration('d1-phase10a-exam-sessions.sql'));
  assert.deepEqual((await db.prepare('SELECT * FROM phase9_exam_publications ORDER BY publication_id').all()).results,oldPub);
  assert.deepEqual(await (await session(list)).json(),{sessions:[]});
  for(const who of [admin,observer,null,'bad'])assert.equal((await session(start,who)).status,401);
  for(const flags of [{PHASE10_EXAM_SESSION_ENABLED:'false'},{PHASE9_EXAM_PUBLICATION_ENABLED:'false'},{PHASE9_STUDENT_CATALOG_ENABLED:'false'},{PHASE4_PREVIEW_HOST_OPT_IN:'false'}])assert.equal((await session(start,student,flags)).status,404);
  assert.equal((await session(start,student,{},'hash.duongtrcnhiem-test.pages.dev')).status,404);
  assert.equal((await session(start,student,{},HOST,{origin:'https://evil.invalid'})).status,403);
  for(const body of [{...start,uid},{...start,expiresAt:9999999999},{...start,mapping:[]},{...start,publicationId:'bad'},{action:'submit',publicationId,answers:[0,0]}])assert.equal((await session(body)).status,400);
  assert.equal((await session(read)).status,404);
  assert.equal((await session({...start,publicationId:id(99)+':1'})).status,404);
  const results=await Promise.all([session(start),session(start)]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  const first=decodeSessionView(await results[0].json(),publicationId),second=decodeSessionView(await results[1].json(),publicationId);
  assert.equal(first.session.sessionId,second.session.sessionId);assert.equal(first.session.startedAt,second.session.startedAt);assert.equal(first.session.expiresAt,second.session.expiresAt);assert.equal(first.session.expiresAt-first.session.startedAt,1500);assert.equal(first.session.revision,1);assert.deepEqual(first.questions,second.questions);assert.deepEqual(first.answers,[null,null]);
  assert.match(results[0].headers.get('cache-control'),/no-store/);
  const row=await db.prepare('SELECT * FROM phase10_exam_sessions').first();
  const map=JSON.parse(row.mapping_json),source=JSON.parse(oldPub[0].questions_json);
  assert.deepEqual(map.map(x=>x[0]).sort(),[0,1]);
  for(let i=0;i<map.length;i++){const [j,...opts]=map[i];assert.deepEqual([...opts].sort(),[0,1,2,3]);assert.deepEqual(first.questions[i],{text:source[j].text,options:opts.map(k=>source[j].options[k])});}
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').first()).n,1);
  assert.deepEqual(await (await session(list,student2)).json(),{sessions:[]});assert.equal((await session(read,student2)).status,404);
  const own=decodeSessionList(await (await session(list)).json());assert.equal(own[0].sessionId,row.session_id);
  const save={action:'save',publicationId,sessionId:row.session_id,revision:1,answers:[0,null]};
  for(const body of [{...save,answers:[4,null]},{...save,answers:[0]},{...save,score:10},{...save,revision:0}])assert.equal((await session(body)).status,400);
  assert.equal((await session(save,student2)).status,404);
  const race=await Promise.all([session(save),session({...save,answers:[1,2]})]);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const winning=decodeSessionView(await race.find(r=>r.status===200).json(),publicationId);assert.equal(winning.session.revision,2);
  const loaded=decodeSessionView(await (await session(read)).json(),publicationId);assert.deepEqual(loaded.answers,winning.answers);assert.deepEqual(loaded.questions,first.questions);assert.equal(loaded.session.expiresAt,first.session.expiresAt);
  assert.equal((await session(save)).status,409);
  const current=await db.prepare('SELECT * FROM phase10_exam_sessions').first();assert.equal(current.mapping_json,row.mapping_json);assert.equal(current.started_at,row.started_at);assert.equal(current.expires_at,row.expires_at);
  await assert.rejects(db.prepare('UPDATE phase10_exam_sessions SET expires_at=expires_at+60,progress_revision=progress_revision+1').run());
  await assert.rejects(db.prepare('UPDATE phase10_exam_sessions SET mapping_json=?,progress_revision=progress_revision+1').bind(JSON.stringify([...map].reverse())).run());
  await assert.rejects(db.prepare('DELETE FROM phase10_exam_sessions').run());
  await db.prepare('UPDATE demo_students SET active=0 WHERE firebase_uid=?').bind(uid).run();assert.equal((await session(read)).status,401);assert.equal((await session({...save,revision:2})).status,401);
  await db.prepare('UPDATE demo_students SET active=1,credential_version=1 WHERE firebase_uid=?').bind(uid).run();assert.equal((await session(read)).status,401);
  await db.prepare('UPDATE demo_students SET credential_version=0 WHERE firebase_uid=?').bind(uid).run();
  const viaClient=await requestPhase10Session({getToken:async()=>student,isCurrent:()=>true,body:read,send:async(path,init)=>{assert.equal(path,'/api/phase10/session');assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');return sessionRoute({request:new Request('https://'+HOST+path,init),env});}});
  assert.deepEqual(decodeSessionView(viaClient,publicationId).questions,first.questions);
  assert.equal((await adm({action:'withdraw',publicationId,synthetic:true})).status,200);
  assert.equal((await session(start,student2)).status,404);
  assert.equal((await session(read)).status,200);assert.equal((await session(start)).status,200);
  assert.equal((await session({...save,revision:2,answers:[3,1]})).status,200);
  assert.equal((await (await catalog()).json()).publications.some(p=>p.publicationId===publicationId),false);
  // Past fixture: never change an actual session deadline. Expired read contains no question or answer data.
  const expiredId='p10_session_'+'c'.repeat(32);
  await db.prepare('INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,2,unixepoch()-1600,unixepoch()-100,?,?)').bind(expiredId,uid3,otherId,row.mapping_json,'[null,null]').run();
  const expired=decodeSessionView(await (await session({action:'read',publicationId:otherId},student3)).json(),otherId);
  assert.equal(expired.session.status,'expired');assert.deepEqual(expired.questions,[]);assert.deepEqual(expired.answers,[]);
  assert.equal((await session({action:'save',publicationId:otherId,sessionId:expiredId,revision:1,answers:[1,1]},student3)).status,409);
  assert.equal(decodeSessionView(await (await session({action:'start',publicationId:otherId},student3)).json(),otherId).session.sessionId,expiredId);
  await assert.rejects(db.prepare("UPDATE phase10_exam_sessions SET progress_revision=2,answers_json='[1,1]' WHERE session_id=?").bind(expiredId).run());
  // Limit is enforced by the INSERT; fill only the isolated local database.
  await db.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1997) INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) SELECT 'p10_session_'||printf('%032x',i),'student_'||printf('%032x',i),?,2,unixepoch(),unixepoch()+1500,?,'[null,null]' FROM n").bind(otherId,row.mapping_json).run();
  const capRace=await Promise.all([session({action:'start',publicationId:otherId},student),session({action:'start',publicationId:otherId},student2)]);assert.deepEqual(capRace.map(r=>r.status).sort(),[200,409]);assert.deepEqual(await capRace.find(r=>r.status===409).json(),{error:'SESSION_LIMIT_REACHED'});
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').first()).n,2000);
  assert.deepEqual((await db.prepare('SELECT * FROM phase9_exam_drafts ORDER BY exam_id').all()).results,oldDraft);
  assert.deepEqual(await db.prepare('SELECT * FROM phase9_question_bank_draft').first(),oldBank);
 }finally{await mf.dispose();}
});

test('PR102 actual D1: shuffled grading, immutable receipts, concurrent submission/save, expiry from committed progress, independent OFF gate',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000102'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const f of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  for(const f of ['d1-phase9c-exam-management.sql','d1-phase9c-exam-publication.sql','d1-phase10a-exam-sessions.sql'])await db.batch(migration(f));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const uid='student_'+'a'.repeat(32),uid2='student_'+'b'.repeat(32),uid3='student_'+'c'.repeat(32);
  const student2=await token(uid2,'custom'),student3=await token(uid3,'custom');
  for(const u of [uid,uid2,uid3])await db.prepare("INSERT INTO demo_students VALUES(?,'test_hv_demo',0,1)").bind(u).run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true',PHASE9_EXAM_MANAGE_ENABLED:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE10_EXAM_SESSION_ENABLED:'true',PHASE10_EXAM_SUBMISSION_ENABLED:'true'};
  const send=(handler,path,body,jwt,extra={},host=HOST,headers={})=>handler({request:new Request('https://'+host+path,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:JSON.stringify(body)}),env:{...env,...extra}});
  const adm=body=>send(route,'/api/phase9/admin/exam-drafts',body,admin);
  const session=(body,jwt=student,extra={},host=HOST,headers={})=>send(sessionRoute,'/api/phase10/session',body,jwt,extra,host,headers);
  const off={PHASE10_EXAM_SUBMISSION_ENABLED:'false'};
  assert.equal((await send(bankRoute,'/api/phase9/admin/question-bank',{action:'save',version:0,questions:[q,q2],synthetic:true},admin)).status,200);
  for(const i of [1,2]){assert.equal((await adm(create(i))).status,200);assert.equal((await adm({action:'publish',examId:id(i),revision:1,synthetic:true})).status,200);}
  const publicationId=id(1)+':1',otherId=id(2)+':1',start={action:'start',publicationId},read={action:'read',publicationId},list={action:'list'};
  assert.equal((await session(start)).status,503);
  const first=decodeSessionView(await (await session(start,student,off)).json(),publicationId);
  assert.equal(first.session.status,'active');assert.equal(Object.hasOwn(first,'result'),false);
  const before=await db.prepare('SELECT * FROM phase10_exam_sessions').first();
  await db.batch(migration('d1-phase10b-exam-results.sql'));
  assert.deepEqual(await db.prepare('SELECT * FROM phase10_exam_sessions').first(),before);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_results').first()).n,0);
  const initial=decodeSessionView(await (await session(read)).json(),publicationId);assert.equal(initial.result,null);
  const map=JSON.parse(before.mapping_json),pub=await db.prepare('SELECT * FROM phase9_exam_publications WHERE publication_id=?').bind(publicationId).first(),source=JSON.parse(pub.questions_json);
  const correct=map.map(([i,...opts])=>opts.indexOf(source[i].correctIndex));
  const submit={action:'submit',publicationId,sessionId:before.session_id,revision:1,answers:correct};
  assert.equal((await session(submit,student,off)).status,400);
  for(const who of [admin,observer,null,'bad'])assert.equal((await session(submit,who)).status,401);
  assert.equal((await session(submit,student2)).status,404);
  assert.equal((await session(submit,student,{PHASE10_EXAM_SESSION_ENABLED:'false'})).status,404);
  assert.equal((await session(submit,student,{},'hash.duongtrcnhiem-test.pages.dev')).status,404);
  assert.equal((await session(submit,student,{},HOST,{origin:'https://evil.invalid'})).status,403);
  for(const body of [{...submit,score:10},{...submit,answers:[0,4]},{...submit,answers:[0]},{...submit,sessionId:'bad'}])assert.equal((await session(body)).status,400);
  assert.equal((await session({...submit,revision:2})).status,409);
  await db.prepare('UPDATE demo_students SET credential_version=1 WHERE firebase_uid=?').bind(uid).run();
  assert.equal((await session(submit)).status,401);
  await db.prepare('UPDATE demo_students SET credential_version=0 WHERE firebase_uid=?').bind(uid).run();
  // Withdrawal prevents new starts, but existing sessions remain eligible for submission.
  assert.equal((await adm({action:'withdraw',publicationId,synthetic:true})).status,200);
  assert.equal((await session(start,student2)).status,404);
  const race=await Promise.all([session(submit),session(submit)]);
  assert.deepEqual(race.map(r=>r.status),[200,200]);
  const v=decodeSessionView(await race[0].json(),publicationId),v2=decodeSessionView(await race[1].json(),publicationId);
  assert.equal(v.session.status,'submitted');assert.equal(v.result.score,10);assert.equal(v.result.correctCount,2);assert.equal(v.result.answeredCount,2);assert.equal(v.result.reason,'manual');assert.deepEqual(v.questions,[]);assert.deepEqual(v.answers,[]);assert.deepEqual(v.result,v2.result);
  assert.match(race[0].headers.get('cache-control'),/no-store/);
  assert.deepEqual(decodeSessionView(await (await session(read)).json(),publicationId).result,v.result);
  assert.deepEqual(decodeSessionView(await (await session(start)).json(),publicationId).result,v.result);
  assert.equal(decodeSessionList(await (await session(list)).json())[0].status,'submitted');
  assert.equal((await session({...submit,answers:[null,null]})).status,409);
  assert.equal((await session({...submit,action:'save'})).status,409);
  assert.equal((await session(read,student,off)).status,409);
  assert.equal((await session({...submit,action:'save'},student,off)).status,409);
  assert.deepEqual(await (await session(list,student,off)).json(),{sessions:[]});
  assert.deepEqual(await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(before.session_id).first(),before);
  await assert.rejects(db.prepare('UPDATE phase10_exam_results SET correct_count=0').run());
  await assert.rejects(db.prepare('DELETE FROM phase10_exam_results').run());
  await assert.rejects(db.prepare("UPDATE phase10_exam_sessions SET answers_json='[1,1]',progress_revision=progress_revision+1 WHERE session_id=?").bind(before.session_id).run());
  // Concurrent nonidentical save/submit: no stale final answer accepted.
  const s2=decodeSessionView(await (await session({action:'start',publicationId:otherId},student2)).json(),otherId);
  const b2={publicationId:otherId,sessionId:s2.session.sessionId,revision:1,answers:[null,0]};
  const both=await Promise.all([session({...b2,action:'save'},student2),session({...b2,action:'submit',answers:[0,null]},student2)]);
  assert.deepEqual(both.map(x=>x.status).sort(),[200,409]);
  const current=decodeSessionView(await (await session({action:'read',publicationId:otherId},student2)).json(),otherId);
  if(current.session.status==='active'){assert.equal(current.session.revision,2);assert.deepEqual(current.answers,[null,0]);assert.equal((await session({...b2,action:'submit',revision:2,answers:[null,0]},student2)).status,200);}
  else assert.equal(current.result.answeredCount,1);
  // Past fixture: expiration is finalized on access, not by a cron or browser-supplied clock.
  const expiredId='p10_session_'+'c'.repeat(32);
  const past=[correct[0],null];
  await db.prepare('INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,2,unixepoch()-1600,unixepoch()-100,?,?)').bind(expiredId,uid3,otherId,before.mapping_json,JSON.stringify(past)).run();
  const old=await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(expiredId).first();
  assert.equal(decodeSessionView(await (await session({action:'read',publicationId:otherId},student3,off)).json(),otherId).session.status,'expired');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_results WHERE session_id=?').bind(expiredId).first()).n,0);
  const late={action:'submit',publicationId:otherId,sessionId:expiredId,revision:1,answers:correct};
  const expiredRace=await Promise.all([session(late,student3),session({action:'read',publicationId:otherId},student3)]);
  assert.deepEqual(expiredRace.map(x=>x.status),[200,200]);
  const exp=decodeSessionView(await expiredRace[0].json(),otherId);
  assert.equal(exp.result.reason,'expired');assert.equal(exp.result.submittedAt,old.expires_at);assert.equal(exp.result.answeredCount,1);assert.equal(exp.result.correctCount,1);assert.equal(exp.result.score,5);assert.deepEqual(exp.result,decodeSessionView(await expiredRace[1].json(),otherId).result);
  assert.deepEqual(await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(expiredId).first(),old);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_results').first()).n,3);
  const rows=(await db.prepare('SELECT * FROM phase10_exam_results').all()).results;
  assert.equal(rows.find(r=>r.session_id===expiredId).answers_json,JSON.stringify(past));
  // PR103: read-only snapshot of completed, in-progress and overdue sessions.
  for(const [i,u] of [uid,uid2,uid3].entries())await db.prepare('UPDATE demo_students SET username=? WHERE firebase_uid=?').bind('test_hv_'+String(i+1).padStart(12,'0'),u).run();
  const reportBody={action:'results-list'},reportFlags={PHASE10_ADMIN_RESULTS_ENABLED:'true'};
  const report=(body=reportBody,jwt=admin,extra={},host=HOST,headers={})=>send(route,'/api/phase9/admin/exam-drafts',body,jwt,{...reportFlags,...extra},host,headers);
  assert.equal((await report(reportBody,admin,{PHASE10_ADMIN_RESULTS_ENABLED:'false'})).status,404);
  assert.equal((await report(reportBody,admin,{PHASE10_EXAM_SUBMISSION_ENABLED:'false'})).status,404);
  assert.equal((await report(reportBody,admin,{PHASE8B_OWNER_AUTHORITY_MODE:'active'})).status,503);
  for(const who of [student,observer,null,'bad'])assert.equal((await report(reportBody,who)).status,403);
  assert.equal((await report(reportBody,admin,{},'hash.duongtrcnhiem-test.pages.dev')).status,404);
  assert.equal((await report(reportBody,admin,{},HOST,{origin:'https://evil.invalid'})).status,403);
  for(const body of [{...reportBody,studentUid:uid},{...reportBody,sql:'DELETE'},{...reportBody,limit:2001}])assert.equal((await report(body)).status,400);
  // Add test-only active and overdue unfinalized sessions for one account on distinct publications.
  for(const i of [3,4]){
   assert.equal((await adm(create(i))).status,200);
   assert.equal((await adm({action:'publish',examId:id(i),revision:1,synthetic:true})).status,200);
  }
  const fresh=decodeSessionView(await (await session({action:'start',publicationId:id(3)+':1'})).json(),id(3)+':1');
  await db.prepare('INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,2,unixepoch()-1600,unixepoch()-100,?,?)').bind('p10_session_'+'d'.repeat(32),uid,id(4)+':1',before.mapping_json,JSON.stringify(past)).run();
  await db.prepare('UPDATE demo_students SET active=0 WHERE firebase_uid=?').bind(uid2).run();
  // Account removal must not silently discard its historical result.
  await db.prepare('DELETE FROM demo_students WHERE firebase_uid=?').bind(uid3).run();
  const snapshot=async()=>JSON.stringify(await Promise.all(['demo_students','phase9_exam_drafts','phase9_exam_publications','phase10_exam_sessions','phase10_exam_results'].map(n=>db.prepare('SELECT * FROM '+n+' ORDER BY 1').all().then(r=>r.results))));
  const preReport=await snapshot();
  const rr=await report();assert.equal(rr.status,200);assert.match(rr.headers.get('cache-control'),/no-store/);
  const reportData=decodeAdminResults(await rr.json());assert.equal(reportData.rows.length,5);
  assert.equal(reportData.rows.find(r=>r.sessionId===fresh.session.sessionId).status,'active');
  const pending=reportData.rows.find(r=>r.publicationId===id(4)+':1');assert.equal(pending.status,'expired-pending');assert.equal(pending.result,null);
  assert.equal(reportData.rows.find(r=>r.sessionId===expiredId).username,null);
  assert.equal(reportData.rows.find(r=>r.sessionId===expiredId).result.score,5);
  assert.equal(reportData.rows.find(r=>r.sessionId===s2.session.sessionId).studentActive,false);
  assert.equal(reportData.rows.find(r=>r.sessionId===before.session_id).result.score,10);
  assert.equal(reportData.rows.find(r=>r.sessionId===before.session_id).withdrawn,true);
  const stats=summarizeAdminResults(reportData.rows);assert.equal(stats.total,5);assert.equal(stats.submitted,3);assert.equal(stats.active,1);assert.equal(stats.pending,1);
  const filtered=filterAdminResults(reportData.rows,{publicationId,query:'test_hv_000000000001',status:'submitted'});assert.equal(filtered.length,1);assert.equal(summarizeAdminResults(filtered).average,10);
  const raw=JSON.stringify(reportData);for(const secret of ['mapping_json','answers_json','correctIndex','credential_version','firebase_uid','explanation'])assert.equal(raw.includes(secret),false);
  const fromClient=await requestPhase10AdminResults({getToken:async()=>admin,isCurrent:()=>true,send:async(path,init)=>{assert.equal(path,'/api/phase9/admin/exam-drafts');assert.equal(init.credentials,'same-origin');return route({request:new Request('https://'+HOST+path,init),env:{...env,...reportFlags}});}});
  assert.deepEqual(fromClient.rows,reportData.rows);
  assert.equal(await snapshot(),preReport,'Admin snapshot must be read-only, including overdue sessions');

 }finally{await mf.dispose();}
});

test('PR104 actual D1: immutable policy, subset, independent shuffles, grading, expiry and legacy preservation',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000104'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const f of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  for(const f of ['d1-phase9c-exam-management.sql','d1-phase9c-exam-publication.sql','d1-phase10a-exam-sessions.sql'])await db.batch(migration(f));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const uid='student_'+'a'.repeat(32),uid2='student_'+'b'.repeat(32),uid3='student_'+'c'.repeat(32);
  const student2=await token(uid2,'custom'),student3=await token(uid3,'custom');
  for(const [i,u] of [uid,uid2,uid3].entries())await db.prepare('INSERT INTO demo_students VALUES(?,?,0,1)').bind(u,'test_hv_'+String(i+1).padStart(12,'0')).run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true',PHASE9_EXAM_MANAGE_ENABLED:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE10_EXAM_SESSION_ENABLED:'true',PHASE10_EXAM_SUBMISSION_ENABLED:'true'};
  const send=(handler,path,body,jwt,extra={},host=HOST,headers={})=>handler({request:new Request('https://'+host+path,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:JSON.stringify(body)}),env:{...env,...extra}});
  const adm=body=>send(route,'/api/phase9/admin/exam-drafts',body,admin);
  const session=(body,jwt=student,extra={},host=HOST,headers={})=>send(sessionRoute,'/api/phase10/session',body,jwt,extra,host,headers);

  const flags={PHASE10_EXAM_POLICY_ENABLED:'true'},pubBody=(i,policy)=>({action:'publish-configured',examId:id(i),revision:1,policy,synthetic:true});
  const cfg=(body,extra=flags,jwt=admin)=>send(route,'/api/phase9/admin/exam-drafts',body,jwt,extra);
  const catalog=()=>send(catalogRoute,'/api/phase9/catalog',{action:'list'},student);
  const view=async(body,jwt=student)=>{const r=await session(body,jwt);assert.equal(r.status,200);return decodeSessionView(await r.json(),body.publicationId);};
  await db.batch(migration('d1-phase10b-exam-results.sql'));
  assert.equal((await send(bankRoute,'/api/phase9/admin/question-bank',{action:'save',version:0,questions:[q,q2,{...q,text:'1 + 3?'}],synthetic:true},admin)).status,200);
  const create3=i=>create(i,{indices:[2,0,1]});
  assert.equal((await adm(create3(1))).status,200);
  assert.equal((await adm({action:'publish',examId:id(1),revision:1,synthetic:true})).status,200);
  const oldPub=id(1)+':1',oldStart=await view({action:'start',publicationId:oldPub});
  const original=await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(oldStart.session.sessionId).first();
  const oldSource=await db.prepare('SELECT * FROM phase9_exam_publications WHERE publication_id=?').bind(oldPub).first();
  const oldCorrect=JSON.parse(original.mapping_json).map(([i,...opts])=>opts.indexOf(JSON.parse(oldSource.questions_json)[i].correctIndex));
  const oldResult=await view({action:'submit',publicationId:oldPub,sessionId:original.session_id,revision:1,answers:oldCorrect});
  const capture=async()=>JSON.stringify((await db.prepare('SELECT * FROM phase10_exam_results ORDER BY 1').all()).results);
  const oldResults=await capture();
  const policy={count:2,shuffleQuestions:false,shuffleOptions:false};
  assert.equal((await cfg(pubBody(2,policy),{})).status,404);
  assert.equal((await cfg(pubBody(2,policy))).status,503);
  const stmts=readFileSync('serverless/d1-phase10d-exam-policy.sql','utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE TRIGGER )/).map(s=>db.prepare(s.trim()));
  await db.batch(stmts);
  const {session_policy_json,...samePub}=await db.prepare('SELECT * FROM phase9_exam_publications WHERE publication_id=?').bind(oldPub).first();
  assert.equal(session_policy_json,null);assert.deepEqual(samePub,oldSource);
  assert.deepEqual(await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(original.session_id).first(),original);
  assert.equal(await capture(),oldResults);
  assert.deepEqual((await view({action:'read',publicationId:oldPub})).result,oldResult.result);
  for(const who of [observer,student,null])assert.equal((await cfg(pubBody(2,policy),flags,who)).status,403);
  assert.equal((await cfg(pubBody(2,policy),{...flags,PHASE8B_OWNER_AUTHORITY_MODE:'active'})).status,503);
  for(const p of [{...policy,count:0},{...policy,count:4},{...policy,shuffleQuestions:'false'},{...policy,extra:1}]){
   if(p.count===4)continue;assert.equal((await cfg(pubBody(2,p))).status,400);
  }
  assert.equal((await adm(create3(2))).status,200);
  assert.equal((await cfg(pubBody(2,{...policy,count:4}))).status,400);
  const pp=await cfg(pubBody(2,policy));assert.equal(pp.status,200);
  const publicationId=id(2)+':1',receipt=decodePublicationReceipt(await pp.json(),publicationId);
  assert.deepEqual(receipt.policy,{...policy,sourceCount:3});assert.equal(receipt.questionCount,2);
  assert.equal((await cfg(pubBody(2,policy))).status,200);
  assert.equal((await cfg(pubBody(2,{...policy,shuffleOptions:true}))).status,409);
  assert.equal((await adm({action:'publish',examId:id(2),revision:1,synthetic:true})).status,409);
  const cat=decodeStudentCatalog(await (await catalog()).json());assert.equal(cat.find(x=>x.publicationId===publicationId).questionCount,2);assert.equal(Object.hasOwn(cat.find(x=>x.publicationId===publicationId),'policy'),false);
  const race=await Promise.all([view({action:'start',publicationId}),view({action:'start',publicationId})]);assert.deepEqual(race[0].questions,race[1].questions);assert.equal(race[0].session.sessionId,race[1].session.sessionId);assert.equal(race[0].session.expiresAt,race[1].session.expiresAt);
  const row=await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(race[0].session.sessionId).first(),map=JSON.parse(row.mapping_json),source=JSON.parse((await db.prepare('SELECT questions_json FROM phase9_exam_publications WHERE publication_id=?').bind(publicationId).first()).questions_json);
  assert.equal(map.length,2);assert.ok(map[0][0]<map[1][0]);assert.ok(map.every(x=>JSON.stringify(x.slice(1))==='[0,1,2,3]'));
  assert.deepEqual(race[0].questions,map.map(([i])=>({text:source[i].text,options:source[i].options})));
  assert.deepEqual((await view({action:'read',publicationId})).questions,race[0].questions);
  await assert.rejects(db.prepare('UPDATE phase9_exam_publications SET session_policy_json=NULL,withdrawn_at=unixepoch() WHERE publication_id=?').bind(publicationId).run());
  const insert=(sid,mapping,count=2,overdue=false)=>db.prepare('INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,?,unixepoch()-?,unixepoch()-?+1500,?,?)').bind(sid,uid3,publicationId,count,overdue?1600:0,overdue?1600:0,JSON.stringify(mapping),JSON.stringify(Array(count).fill(null))).run();
  const expiredId='p10_session_'+'d'.repeat(32);
  for(const m of [[[0,0,1,2,3],[0,0,1,2,3]],[[1,0,1,2,3],[0,0,1,2,3]],[[0,1,0,2,3],[1,0,1,2,3]],[[0,0,1,2,3],[3,0,1,2,3]]])await assert.rejects(insert(expiredId,m));
  await assert.rejects(insert(expiredId,[[0,0,1,2,3],[1,0,1,2,3],[2,0,1,2,3]],3));
  await insert(expiredId,map,2,true);
  const exp=await view({action:'read',publicationId},student3);assert.equal(exp.result.reason,'expired');assert.equal(exp.result.score,0);assert.equal(exp.result.questionCount,2);
  const answers=map.map(([i,...opts])=>opts.indexOf(source[i].correctIndex));
  const result=await view({action:'submit',publicationId,sessionId:row.session_id,revision:1,answers});assert.equal(result.result.score,10);assert.equal(result.result.questionCount,2);
  // Policy applies even with the creation flag OFF. Test independent permutations and full-count fixed order.
  for(const [i,p] of [[3,{count:2,shuffleQuestions:true,shuffleOptions:false}],[4,{count:2,shuffleQuestions:false,shuffleOptions:true}],[5,{count:3,shuffleQuestions:true,shuffleOptions:true}],[6,{count:3,shuffleQuestions:false,shuffleOptions:false}]]){
   assert.equal((await adm(create3(i))).status,200);assert.equal((await cfg(pubBody(i,p))).status,200);
   const pid=id(i)+':1',v=await view({action:'start',publicationId:pid},student2),s=await db.prepare('SELECT * FROM phase10_exam_sessions WHERE session_id=?').bind(v.session.sessionId).first(),m=JSON.parse(s.mapping_json);
   assert.equal(m.length,p.count);assert.equal(new Set(m.map(x=>x[0])).size,p.count);
   if(!p.shuffleQuestions)assert.deepEqual(m.map(x=>x[0]),m.map(x=>x[0]).sort((a,b)=>a-b));
   if(!p.shuffleOptions)assert.ok(m.every(x=>JSON.stringify(x.slice(1))==='[0,1,2,3]'));
   const a=m.map(([j,...opts])=>opts.indexOf(source[j].correctIndex));
   assert.equal((await view({action:'submit',publicationId:pid,sessionId:s.session_id,revision:1,answers:a},student2)).result.score,10);
  }
  assert.equal((await adm({action:'withdraw',publicationId,synthetic:true})).status,200);
  // PR147: configured policy projection is identical to the legacy Admin list.
  await db.prepare(readFileSync('serverless/d1-phase12c-publication-history-index.sql','utf8').replace(/^--.*$/gm,'').trim()).run();
  const pPage=await cfg({action:'publication-page',cursor:null},{PHASE12C_PUBLICATION_PAGE_ENABLED:'true'});
  assert.equal(pPage.status,200);const pData=await pPage.json();assert.equal(pData.nextCursor,null);
  assert.deepEqual(decodeAdminPublications({publications:pData.publications}),decodeAdminPublications(await (await adm({action:'publication-list'})).json()));
  // PR149 student page retains subset count but never discloses policy or withdrawn metadata.
  await db.prepare(readFileSync('serverless/d1-phase12c-student-catalog-index.sql','utf8').replace(/^--.*$/gm,'').trim()).run();
  const cPage=await send(catalogRoute,'/api/phase9/catalog',{action:'catalog-page',cursor:null},student,{PHASE12C_STUDENT_CATALOG_PAGE_ENABLED:'true'});
  assert.equal(cPage.status,200);const cData=await cPage.json();assert.equal(cData.nextCursor,null);
  assert.deepEqual(decodeStudentCatalog({publications:cData.publications}),decodeStudentCatalog(await (await catalog()).json()));
  assert.ok(cData.publications.some(p=>p.questionCount===2));
  assert.equal((await session({action:'start',publicationId},student2)).status,404);
  assert.deepEqual((await view({action:'read',publicationId})).result,result.result);
  const report=decodeAdminResults(await (await send(route,'/api/phase9/admin/exam-drafts',{action:'results-list'},admin,{PHASE10_ADMIN_RESULTS_ENABLED:'true'})).json());
  assert.equal(report.rows.find(r=>r.sessionId===row.session_id).questionCount,2);
  assert.equal(report.rows.find(r=>r.sessionId===row.session_id).result.score,10);
  assert.equal(report.rows.find(r=>r.sessionId===original.session_id).result.score,10);
  assert.equal(report.rows.find(r=>r.sessionId===expiredId).result.reason,'expired');
 }finally{await mf.dispose();}
});

test('Phase 12C local current exam rehearsal: 10/20/30/60/100 synthetic students, unique sessions and receipts',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000140'}});
 try{
  const db=await mf.getD1Database('TARGET');
  for(const f of ['d1-phase9b-question-bank-draft.sql','d1-phase9c-exam-drafts.sql'])await db.prepare(readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim()).run();
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  for(const f of ['d1-phase9c-exam-management.sql','d1-phase9c-exam-publication.sql','d1-phase10a-exam-sessions.sql','d1-phase10b-exam-results.sql'])await db.batch(migration(f));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const users=Array.from({length:100},(_,i)=>({uid:'student_'+(i+1000).toString(16).padStart(32,'0'),name:'test_hv_'+String(i+1).padStart(12,'0')}));
  for(let i=0;i<users.length;i+=20)await db.batch(users.slice(i,i+20).map(u=>db.prepare('INSERT INTO demo_students VALUES(?,?,0,1)').bind(u.uid,u.name)));
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true',PHASE9_EXAM_MANAGE_ENABLED:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE10_EXAM_SESSION_ENABLED:'true',PHASE10_EXAM_SUBMISSION_ENABLED:'true'};
  const send=(handler,path,body,jwt)=>handler({request:new Request('https://'+HOST+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+jwt},body:JSON.stringify(body)}),env});
  const adm=body=>send(route,'/api/phase9/admin/exam-drafts',body,admin);
  assert.equal((await send(bankRoute,'/api/phase9/admin/question-bank',{action:'save',version:0,questions:[q,q2],synthetic:true},admin)).status,200);
  assert.equal((await adm(create(1))).status,200);
  assert.equal((await adm({action:'publish',examId:id(1),revision:1,synthetic:true})).status,200);
  const publicationId=id(1)+':1',start={action:'start',publicationId},read={action:'read',publicationId};
  const view=async(body,jwt)=>{const r=await send(sessionRoute,'/api/phase10/session',body,jwt);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);return decodeSessionView(await r.json(),publicationId);};
  const sessions=new Set();
  let done=0;
  for(const target of [10,20,30,60,100]){
   for(let offset=done;offset<target;offset+=20){
    const group=users.slice(offset,Math.min(offset+20,target));
    const results=await Promise.all(group.map(async(u,i)=>{
     const jwt=await token(u.uid,'custom'),initial=await view(start,jwt);
     const answers=(offset+i)%2===0?initial.questions.map(x=>x.options.indexOf('4')):[null,null];
     const body={action:'submit',publicationId,sessionId:initial.session.sessionId,revision:initial.session.revision,answers};
     const final=await view(body,jwt),expected=(offset+i)%2===0?10:0;
     assert.equal(final.result.score,expected);assert.equal(final.session.status,'submitted');
     assert.deepEqual(final.questions,[]);assert.deepEqual(final.answers,[]);
     assert.deepEqual((await view(read,jwt)).result,final.result);
     if(i===0)assert.deepEqual((await view(body,jwt)).result,final.result);
     return initial.session.sessionId;
    }));
    for(const sid of results){assert.ok(!sessions.has(sid));sessions.add(sid);}
   }
   done=target;
   assert.equal(sessions.size,target);
   assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').first()).n,target);
   assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_results').first()).n,target);
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM demo_students').first()).n,100);
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 }finally{await mf.dispose();}
});

test('PR142 authenticated history pages: bounded reads, tied cursors, student isolation, default OFF and no writes',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000142'}});
 try{
  const db=await mf.getD1Database('TARGET');
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  for(const f of ['d1-phase9c-exam-publication.sql','d1-phase10a-exam-sessions.sql','d1-phase10b-exam-results.sql'])await db.batch(migration(f));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const uid1='student_'+'a'.repeat(32),uid2='student_'+'b'.repeat(32),uid3='student_'+'c'.repeat(32);
  for(const [i,u] of [uid1,uid2,uid3].entries())await db.prepare('INSERT INTO demo_students VALUES(?,?,0,1)').bind(u,'test_hv_'+String(i+1).padStart(12,'0')).run();
  const jwt1=await token(uid1,'custom'),jwt2=await token(uid2,'custom'),jwt3=await token(uid3,'custom');
  const sid=n=>'p10_session_'+n.toString(16).padStart(32,'0');
  const t=1700000000,expected1=[],expected2=[];
  for(let i=1;i<=101;i++){
   const pid=id(i)+':1',started=t+Math.floor(i/3);
   const published=t-100+Math.floor(i/70),withdrawn=i%5===0?published+1:null;
   await db.prepare("INSERT INTO phase9_exam_publications VALUES(?,?,1,1,'DEMO',1,'manual','[0]',?, ?, ?,?)").bind(pid,id(i),JSON.stringify([q]),t-120,published,withdrawn).run();
   for(const [j,uid] of [uid1,uid2].entries()){
    const sessionId=sid(i*2+j);
    await db.prepare("INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,1,?,?, '[[0,0,1,2,3]]','[null]')").bind(sessionId,uid,pid,started,started+60).run();
    (j?expected2:expected1).push({sessionId,startedAt:started});
    if(i%2===0)await db.prepare("INSERT INTO phase10_exam_results VALUES(?,1,'[null]',1,0,0,0,'expired',?)").bind(sessionId,started+60).run();
   }
  }
  const sort=(a,b)=>b.startedAt-a.startedAt||a.sessionId.localeCompare(b.sessionId);
  expected1.sort(sort);expected2.sort(sort);
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_DRAFT_ENABLED:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE10_EXAM_SESSION_ENABLED:'true',PHASE10_EXAM_SUBMISSION_ENABLED:'true',PHASE10_ADMIN_RESULTS_ENABLED:'true'};
  const send=(handler,path,body,jwt,extra={})=>handler({request:new Request('https://'+HOST+path,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{})},body:JSON.stringify(body)}),env:{...env,...extra}});
  const flags={PHASE12C_HISTORY_PAGE_ENABLED:'true'};
  const sp=(body,jwt=jwt1,extra=flags)=>send(sessionRoute,'/api/phase10/session',body,jwt,extra);
  const ap=(body,jwt=admin,extra=flags)=>send(route,'/api/phase9/admin/exam-drafts',body,jwt,extra);
  // PR147: 101 immutable publications, a 69-row timestamp tie, withdrawn history retained.
  const pubFlag={PHASE12C_PUBLICATION_PAGE_ENABLED:'true'},pubPage={action:'publication-page',cursor:null};
  assert.equal((await ap(pubPage,admin,{})).status,404);
  assert.equal((await ap(pubPage,admin,pubFlag)).status,503);
  assert.equal((await ap(pubPage,admin,{...pubFlag,PHASE9_EXAM_PUBLICATION_ENABLED:'false'})).status,404);
  for(const jwt of [jwt1,observer,null])assert.equal((await ap(pubPage,jwt,pubFlag)).status,403);
  assert.equal((await ap(pubPage,admin,{...pubFlag,PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE8B_OWNER_CUTOVER_CHECKPOINT:'synthetic'})).status,503);
  const snapshot=async()=>JSON.stringify((await db.prepare('SELECT * FROM phase9_exam_publications ORDER BY publication_id').all()).results);
  const before=await snapshot();
  await db.prepare(readFileSync('serverless/d1-phase12c-publication-history-index.sql','utf8').replace(/^--.*$/gm,'').trim()).run();
  assert.equal(await snapshot(),before);
  for(const b of [{action:'publication-page'},{...pubPage,extra:1},... [{},{publishedAt:0,publicationId:id(1)+':1'},{publishedAt:t,publicationId:'bad'},{publishedAt:t,publicationId:id(1)+':2147483648'},{publishedAt:t,publicationId:id(1)+':1',extra:1}].map(cursor=>({...pubPage,cursor}))])assert.equal((await ap(b,admin,pubFlag)).status,400);
  let pc=null,publications=[],pageSizes=[];
  do{
   const res=await ap({...pubPage,cursor:pc},admin,pubFlag);
   assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);
   const payload=await res.json();
   assert.deepEqual(Object.keys(payload).sort(),['nextCursor','publications']);
   const part=decodeAdminPublications({publications:payload.publications});
   pageSizes.push(part.length);assert.ok(part.length<=50);
   if(payload.nextCursor)assert.deepEqual(payload.nextCursor,{publishedAt:part.at(-1).publishedAt,publicationId:part.at(-1).publicationId});
   publications.push(...part);pc=payload.nextCursor;assert.ok(pageSizes.length<=3);
  }while(pc!==null);
  assert.deepEqual(pageSizes,[50,50,1]);
  const expectedPubs=Array.from({length:101},(_,j)=>{const i=j+1,publishedAt=t-100+Math.floor(i/70);return {publicationId:id(i)+':1',title:'DEMO',minutes:1,publishedAt,questionCount:1,withdrawnAt:i%5===0?publishedAt+1:null};}).sort((a,b)=>b.publishedAt-a.publishedAt||a.publicationId.localeCompare(b.publicationId));
  assert.deepEqual(publications,expectedPubs);
  assert.equal(publications.filter(p=>p.withdrawnAt!==null).length,20);
  const lastPub=publications.at(-1);
  const emptyP=await ap({...pubPage,cursor:{publishedAt:lastPub.publishedAt,publicationId:lastPub.publicationId}},admin,pubFlag);
  assert.equal(emptyP.status,200);assert.deepEqual(await emptyP.json(),{publications:[],nextCursor:null});
  assert.equal((await ap({action:'publication-list'},admin,pubFlag)).status,503);
  // PR152: exact lookup still succeeds beyond the old 100-row full-list cap.
  const lookupFlag={PHASE12C_PUBLICATION_LOOKUP_ENABLED:'true'};
  const lookup=publicationId=>({action:'publication-get',publicationId});
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,{})).status,404);
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,pubFlag)).status,404);
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,{...lookupFlag,PHASE9_EXAM_PUBLICATION_ENABLED:'false'})).status,404);
  for(const jwt of [jwt1,observer,null])assert.equal((await ap(lookup(expectedPubs[0].publicationId),jwt,lookupFlag)).status,403);
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,{...lookupFlag,PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE8B_OWNER_CUTOVER_CHECKPOINT:'synthetic'})).status,503);
  for(const b of [{action:'publication-get'},lookup('bad'),lookup(id(1)+':0'),lookup(id(1)+':2147483648'),{...lookup(id(1)+':1'),extra:true}])assert.equal((await ap(b,admin,lookupFlag)).status,400);
  for(const expected of [expectedPubs[0],expectedPubs.find(x=>x.withdrawnAt!==null),expectedPubs.at(-1)]){
   const res=await ap(lookup(expected.publicationId),admin,lookupFlag);
   assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);
   assert.deepEqual(await res.json(),{publication:expected});
  }
  const absent=await ap(lookup(id(9999)+':1'),admin,lookupFlag);
  assert.equal(absent.status,404);assert.deepEqual(await absent.json(),{error:'PUBLICATION_NOT_FOUND'});
  assert.equal((await send(catalogRoute,'/api/phase9/catalog',lookup(id(1)+':1'),jwt1,lookupFlag)).status,400);
  assert.equal(await snapshot(),before);
  const plan=await db.prepare('EXPLAIN QUERY PLAN SELECT publication_id FROM phase9_exam_publications WHERE publication_id=?').bind(id(1)+':1').all();
  assert.ok(plan.results.some(x=>/SEARCH/i.test(x.detail)&&/publication_id=\?/i.test(x.detail)));
  assert.ok(plan.results.every(x=>!/SCAN phase9_exam_publications/i.test(x.detail)));

  const cat=await send(catalogRoute,'/api/phase9/catalog',{action:'list'},jwt1,pubFlag);
  assert.equal(cat.status,200);assert.deepEqual(decodeStudentCatalog(await cat.json()),expectedPubs.filter(x=>x.withdrawnAt===null).map(({withdrawnAt,...x})=>x));
  assert.equal((await send(catalogRoute,'/api/phase9/catalog',pubPage,jwt1,pubFlag)).status,400);
  assert.equal(await snapshot(),before);
  const first={action:'list-page',cursor:null},report={action:'results-page',cursor:null};
  assert.equal((await sp(first,jwt1,{})).status,404);
  assert.equal((await ap(report,admin,{})).status,404);
  assert.equal((await sp(first)).status,503);
  assert.equal((await ap(report)).status,503);
  for(const sql of readFileSync('serverless/d1-phase12c-history-page-indexes.sql','utf8').replace(/^--.*$/gm,'').split(';').map(x=>x.trim()).filter(Boolean))await db.prepare(sql).run();
  assert.equal((await sp(first,jwt1,{...flags,PHASE10_EXAM_SUBMISSION_ENABLED:'false'})).status,404);
  assert.equal((await ap(report,admin,{...flags,PHASE10_ADMIN_RESULTS_ENABLED:'false'})).status,404);
  for(const jwt of [observer,admin,null])assert.equal((await sp(first,jwt)).status,401);
  for(const jwt of [jwt1,observer,null])assert.equal((await ap(report,jwt)).status,403);
  for(const cursor of [{},{startedAt:0,sessionId:sid(2)},{startedAt:t,sessionId:'bad'},{startedAt:t,sessionId:sid(2),extra:1}]){
   assert.equal((await sp({...first,cursor})).status,400);assert.equal((await ap({...report,cursor})).status,400);
  }
  const traverse=async(fn,body,jwt,kind)=>{
   let cursor=null,rows=[],pages=0;
   do{
    const r=await fn({...body,cursor},jwt);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
    const data=await r.json();
    const part=kind==='sessions'?decodeSessionList({sessions:data.sessions}):decodeAdminResults({serverNow:data.serverNow,rows:data.rows}).rows;
    assert.ok(part.length<=50);
    if(data.nextCursor)assert.deepEqual(data.nextCursor,{startedAt:part.at(-1).startedAt,sessionId:part.at(-1).sessionId});
    rows.push(...part);cursor=data.nextCursor;assert.ok(++pages<=6);
   }while(cursor!==null);
   return rows;
  };
  const projection=rows=>rows.map(({sessionId,startedAt})=>({sessionId,startedAt}));
  const mine=await traverse(sp,first,jwt1,'sessions'),other=await traverse(sp,first,jwt2,'sessions'),all=await traverse(ap,report,admin,'rows');
  assert.deepEqual(projection(mine),expected1);assert.deepEqual(projection(other),expected2);assert.deepEqual(projection(all),[...expected1,...expected2].sort(sort));
  assert.equal(mine.filter(x=>x.status==='submitted').length,50);
  assert.equal(all.filter(x=>x.status==='submitted').length,100);
  assert.deepEqual(await traverse(sp,first,jwt3,'sessions'),[]);
  assert.equal((await sp({...first,cursor:expected2[0]},jwt1)).status,400);
  assert.equal((await sp({...first,cursor:{...expected1[0],startedAt:t-1}},jwt1)).status,400);
  assert.equal((await sp({action:'list'},jwt1)).status,503);
  const old=await ap({action:'results-list'},admin);assert.equal(old.status,200);assert.equal(decodeAdminResults(await old.json()).rows.length,202);
  await db.prepare('UPDATE demo_students SET credential_version=1 WHERE firebase_uid=?').bind(uid1).run();
  assert.equal((await sp({...first,cursor:expected1[49]},jwt1)).status,401);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').first()).n,202);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_results').first()).n,100);
  // PR145: actual fixed Admin route, exact one-query report over an explicit interval.
  const rangeFlags={...flags,PHASE12C_REPORT_RANGE_ENABLED:'true'};
  const interval={action:'results-range',from:t,to:t+34};
  assert.equal((await ap(interval,admin,flags)).status,404);
  assert.equal((await ap(interval,admin,{PHASE12C_REPORT_RANGE_ENABLED:'true'})).status,404);
  for(const jwt of [jwt1,observer,null])assert.equal((await ap(interval,jwt,rangeFlags)).status,403);
  for(const b of [{...interval,from:0},{...interval,to:t},{...interval,to:t+32*86400},{...interval,extra:true}])assert.equal((await ap(b,admin,rangeFlags)).status,400);
  // Cross the old global report cap using synthetic immutable historical rows only.
  for(let i=0;i<18;i++){
   await db.batch(Array.from({length:100},(_,j)=>{
    const n=i*100+j+10000;
    return db.prepare("INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,1,?,?, '[[0,0,1,2,3]]','[null]')").bind(sid(n),'student_'+n.toString(16).padStart(32,'0'),id(1)+':1',t+100,t+160);
   }));
  }
  assert.equal((await ap({action:'results-list'},admin)).status,503);
  const tooLarge=await ap({...interval,to:t+101},admin,rangeFlags);assert.equal(tooLarge.status,409);assert.deepEqual(await tooLarge.json(),{error:'REPORT_RANGE_TOO_LARGE'});
  const reportRange=await requestAdminRangeReport({from:t,to:t+34,getToken:async()=>admin,isCurrent:()=>true,send:(path,init)=>route({request:new Request('https://'+HOST+path,init),env:{...env,...rangeFlags}})});
  assert.deepEqual(projection(reportRange.rows),[...expected1,...expected2].sort(sort));
  assert.equal(summarizeAdminResults(reportRange.rows).submitted,100);
  assert.equal(makeAdminResultsCsv(reportRange.rows).split('\r\n').filter(Boolean).length,203);
  // PR154 packed runtime preserves exact routes, roles and independent prerequisites.
  const packed={PHASE12C_RUNTIME_CONFIG:JSON.stringify(['PHASE12C_HISTORY_PAGE_ENABLED','PHASE12C_REPORT_RANGE_ENABLED','PHASE12C_PUBLICATION_PAGE_ENABLED','PHASE12C_STUDENT_CATALOG_PAGE_ENABLED'])};
  const enabled={PHASE12C_RUNTIME_CONFIG:JSON.stringify([...JSON.parse(packed.PHASE12C_RUNTIME_CONFIG),'PHASE12C_PUBLICATION_LOOKUP_ENABLED'])};
  for(const [action,who,fn] of [[first,jwt2,sp],[report,admin,ap],[interval,admin,ap],[pubPage,admin,ap]]){
   const response=await fn(action,who,packed);assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
   assert.equal((await fn(action,who,{PHASE12C_RUNTIME_CONFIG:'[]'})).status,404);
   assert.equal((await fn(action,who,{...packed,PHASE12C_HISTORY_PAGE_ENABLED:'false'})).status,503);
  }
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,packed)).status,404);
  const exactPacked=await ap(lookup(expectedPubs[0].publicationId),admin,enabled);assert.equal(exactPacked.status,200);assert.deepEqual(await exactPacked.json(),{publication:expectedPubs[0]});
  const missingPacked=await ap(lookup(id(9999)+':1'),admin,enabled);assert.equal(missingPacked.status,404);assert.deepEqual(await missingPacked.json(),{error:'PUBLICATION_NOT_FOUND'});
  for(const jwt of [jwt1,observer,null])assert.equal((await ap(lookup(expectedPubs[0].publicationId),jwt,enabled)).status,403);
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,{...enabled,PHASE9_EXAM_PUBLICATION_ENABLED:'false'})).status,404);
  assert.equal((await ap(lookup(expectedPubs[0].publicationId),admin,{...enabled,PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE8B_OWNER_CUTOVER_CHECKPOINT:'synthetic'})).status,503);
  // uid1 was deliberately revoked above; packed config must not revive it.
  assert.equal((await sp(first,jwt1,packed)).status,401);
  assert.equal((await sp(first,jwt2,{...packed,PHASE10_EXAM_SUBMISSION_ENABLED:'false'})).status,404);
  assert.equal((await ap(report,admin,{...packed,PHASE10_ADMIN_RESULTS_ENABLED:'false'})).status,404);
  assert.equal(await snapshot(),before);
  const boundary=decodeAdminResults(await (await ap({action:'results-range',from:t+100,to:t+101},admin,rangeFlags)).json());assert.equal(boundary.rows.length,1800);
  const empty=decodeAdminResults(await (await ap({action:'results-range',from:t+34,to:t+100},admin,rangeFlags)).json());assert.deepEqual(empty.rows,[]);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').first()).n,2002);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_results').first()).n,100);
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 }finally{await mf.dispose();}
});

test('PR149 active student catalog: 101 active / 50 withdrawn, bounded cursor, credential fence and no writes',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000149'}});
 try{
  const db=await mf.getD1Database('TARGET');
  const migration=f=>readFileSync('serverless/'+f,'utf8').replace(/^--.*$/gm,'').trim().split(/\n(?=CREATE (?:TABLE|TRIGGER) )/).map(s=>db.prepare(s.trim()));
  await db.batch(migration('d1-phase9c-exam-publication.sql'));
  await db.prepare('CREATE TABLE demo_students(firebase_uid TEXT PRIMARY KEY, username TEXT, credential_version INTEGER, active INTEGER)').run();
  const uid='student_'+'a'.repeat(32),other='student_'+'b'.repeat(32),locked='student_'+'c'.repeat(32);
  for(const [i,u] of [uid,other,locked].entries())await db.prepare('INSERT INTO demo_students VALUES(?,?,0,?)').bind(u,'test_hv_'+String(i+1).padStart(12,'0'),i===2?0:1).run();
  const jwt=await token(uid,'custom'),jwt2=await token(other,'custom'),jwtLocked=await token(locked,'custom');
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE9_EXAM_DRAFT_ENABLED:'true'};
  const flag={PHASE12C_STUDENT_CATALOG_PAGE_ENABLED:'true'},body={action:'catalog-page',cursor:null};
  const send=(data,who=jwt,extra=flag,handler=catalogRoute,path='/api/phase9/catalog',host=HOST)=>handler({request:new Request('https://'+host+path,{method:'POST',headers:{'content-type':'application/json',...(who?{authorization:'Bearer '+who}:{})},body:JSON.stringify(data)}),env:{...env,...extra}});
  const t=1700000000,expected=[];
  for(let i=1;i<=151;i++){
   const publishedAt=t+Math.floor(i/110),withdrawn=i%3===0?publishedAt+1:null,publicationId=id(i)+':1';
   await db.prepare("INSERT INTO phase9_exam_publications VALUES(?,?,1,1,'DEMO',1,'manual','[0]',?,?,?,?)").bind(publicationId,id(i),JSON.stringify([q]),t-1,publishedAt,withdrawn).run();
   if(withdrawn===null)expected.push({publicationId,title:'DEMO',minutes:1,publishedAt,questionCount:1});
  }
  expected.sort((a,b)=>b.publishedAt-a.publishedAt||a.publicationId.localeCompare(b.publicationId));assert.equal(expected.length,101);
  const snapshot=async()=>JSON.stringify((await db.prepare('SELECT * FROM phase9_exam_publications ORDER BY publication_id').all()).results);
  const before=await snapshot();
  assert.equal((await send(body,jwt,{})).status,404);
  assert.equal((await send(body)).status,503);
  assert.equal((await send(body,jwt,{...flag,PHASE9_STUDENT_CATALOG_ENABLED:'false'})).status,404);
  assert.equal((await send(body,jwt,{...flag,PHASE9_EXAM_PUBLICATION_ENABLED:'false'})).status,404);
  assert.equal((await send(body,jwt,flag,catalogRoute,'/api/phase9/catalog','duongtrcnhiem-test.pages.dev')).status,404);
  for(const who of [admin,observer,jwtLocked,null])assert.equal((await send(body,who)).status,401);
  await db.prepare(readFileSync('serverless/d1-phase12c-student-catalog-index.sql','utf8').replace(/^--.*$/gm,'').trim()).run();
  assert.equal(await snapshot(),before);
  const queryPlan=await db.prepare('EXPLAIN QUERY PLAN SELECT publication_id FROM phase9_exam_publications INDEXED BY phase12c_student_catalog_idx WHERE withdrawn_at IS NULL AND published_at=? AND publication_id>? ORDER BY published_at DESC,publication_id ASC LIMIT 51').bind(t,id(1)+':1').all();
  assert.ok(queryPlan.results.some(x=>/SEARCH .*phase12c_student_catalog_idx/.test(x.detail)));
  assert.equal((await send(body,admin,flag,route,'/api/phase9/admin/exam-drafts')).status,400);
  assert.equal((await send({action:'list'})).status,503);
  for(const b of [{action:'catalog-page'},{...body,extra:true},... [{},{publishedAt:0,publicationId:id(1)+':1'},{publishedAt:t,publicationId:'bad'},{publishedAt:t,publicationId:id(1)+':2147483648'},{publishedAt:t,publicationId:id(1)+':1',studentUid:uid}].map(cursor=>({...body,cursor}))])assert.equal((await send(b)).status,400);
  const cursor=p=>({publishedAt:p.publishedAt,publicationId:p.publicationId});
  const readPage=async(c,who=jwt)=>{const res=await send({...body,cursor:c},who);assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);const payload=await res.json();assert.deepEqual(Object.keys(payload).sort(),['nextCursor','publications']);const rows=decodeStudentCatalog({publications:payload.publications});assert.ok(rows.length<=50);if(payload.nextCursor!==null)assert.deepEqual(payload.nextCursor,cursor(rows.at(-1)));return {rows,next:payload.nextCursor};};
  let c=null,rows=[],sizes=[];
  do{const p=await readPage(c);sizes.push(p.rows.length);rows.push(...p.rows);c=p.next;assert.ok(sizes.length<=3);}while(c!==null);
  assert.deepEqual(sizes,[50,50,1]);assert.deepEqual(rows,expected);
  assert.deepEqual((await readPage(null,jwt2)).rows,expected.slice(0,50));
  const packedCatalog={PHASE12C_RUNTIME_CONFIG:JSON.stringify(['PHASE12C_STUDENT_CATALOG_PAGE_ENABLED'])};
  const packedPage=await send(body,jwt,packedCatalog);assert.equal(packedPage.status,200);assert.deepEqual(decodeStudentCatalog({publications:(await packedPage.json()).publications}),expected.slice(0,50));
  assert.equal((await send(body,jwt,{PHASE12C_RUNTIME_CONFIG:'[]'})).status,404);
  assert.equal((await send(body,jwt,{...packedCatalog,PHASE12C_STUDENT_CATALOG_PAGE_ENABLED:'false'})).status,503);
  assert.equal((await send(body,jwt,{PHASE12C_RUNTIME_CONFIG:'invalid'})).status,503);
  assert.equal((await send(body,jwt,{...packedCatalog,PHASE9_STUDENT_CATALOG_ENABLED:'false'})).status,404);
  for(const who of [admin,observer,jwtLocked,null])assert.equal((await send(body,who,packedCatalog)).status,401);
  assert.equal((await send(body,jwt,packedCatalog,catalogRoute,'/api/phase9/catalog','duongtrcnhiem-test.pages.dev')).status,404);

  assert.deepEqual(await readPage(cursor(expected.at(-1))),{rows:[],next:null});
  assert.equal(await snapshot(),before);
  // A withdrawal between pages is intentional. Cursor remains a position even if its row is withdrawn.
  const boundary=expected[49],removed=expected[50];
  for(const p of [boundary,removed])await db.prepare('UPDATE phase9_exam_publications SET withdrawn_at=published_at+1 WHERE publication_id=?').bind(p.publicationId).run();
  const remaining=await readPage(cursor(boundary));assert.deepEqual(remaining.rows,expected.slice(51));assert.equal(remaining.next,null);
  // Change credentials between route verification and query; then between read and response.
  const wrap=(when)=>({prepare(sql){const stmt=db.prepare(sql);if(!sql.startsWith('SELECT publication_id,title,minutes,published_at,withdrawn_at,')&&!sql.startsWith('SELECT * FROM (SELECT publication_id,title,minutes,published_at,withdrawn_at,'))return stmt;return {bind(...args){return {async all(){if(when==='before')await db.prepare('UPDATE demo_students SET active=0 WHERE firebase_uid=?').bind(uid).run();const result=await stmt.bind(...args).all();if(when==='after')await db.prepare('UPDATE demo_students SET credential_version=1 WHERE firebase_uid=?').bind(uid).run();return result;}};}};}});
  for(const when of ['before','after']){
   const r=await send(body,jwt,{...flag,AUTH_DB_PREVIEW:wrap(when)});assert.equal(r.status,401);assert.deepEqual(await r.json(),{error:'UNAUTHORIZED'});
   assert.equal((await send(body)).status,401);
   await db.prepare('UPDATE demo_students SET active=1,credential_version=0 WHERE firebase_uid=?').bind(uid).run();
  }
  await db.prepare('UPDATE phase9_exam_publications SET withdrawn_at=published_at+1 WHERE withdrawn_at IS NULL').run();
  const empty=await readPage(null);assert.deepEqual(empty,{rows:[],next:null});
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase9_exam_publications').first()).n,151);
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 }finally{await mf.dispose();}
});
