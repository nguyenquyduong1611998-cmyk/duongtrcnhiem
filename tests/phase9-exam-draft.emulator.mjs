import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as bankRoute} from '../functions/api/phase9/admin/question-bank.js';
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
