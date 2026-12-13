import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {PROJECT_ID,MANAGED_PASSWORD_MARKER as marker,verifiedGoogleIdentity,encodeString,decodeSegment} from '../functions/_shared/auth.mjs';
import {onRequestPost as login} from '../functions/api/auth/student/login.js';
import {resetPreviewDemoAccountPassword,changePreviewDemoAccountStatus} from '../functions/_shared/phase8b-demo-directory.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev',name='test_hv_'+'a'.repeat(12),uid='student_'+'a'.repeat(32),email='fixture@example.invalid',password='ONLY-SYNTHETIC-FIXTURE';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const kid='managed-fixture-key',jwk={...publicKey.export({format:'jwk'}),kid,alg:'RS256',use:'sig'};
function token(patch={},provider='password'){
 const now=Math.floor(Date.now()/1000),h=encodeString(JSON.stringify({alg:'RS256',kid,typ:'JWT'})),p=encodeString(JSON.stringify({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,email,firebase:{sign_in_provider:provider},...patch}));
 return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');
}
function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
 sqlite.exec('CREATE TABLE phase6_exam_sessions(student_uid TEXT,session_id TEXT,expires_at INTEGER);CREATE TABLE phase6_exam_submissions(student_uid TEXT,session_id TEXT);');
 sqlite.prepare('INSERT INTO demo_students VALUES (?,?,?,?,?,?,?,?)').run(name,uid,marker,marker,310000,1,1700000000,1);
 // Explicit structural types keep this SQLite-backed D1 test adapter bounded
 // during TypeScript's analysis of JavaScript fixtures. Runtime assertions unchanged.
 /** @typedef {import('node:sqlite').SQLInputValue} SQLValue */
 /** @typedef {Record<string, import('node:sqlite').SQLOutputValue>} SQLRow */
 /** @typedef {{first:()=>Promise<SQLRow|null>,all:()=>Promise<{success:boolean,results:SQLRow[]}>,run:()=>Promise<{success:boolean,meta:{changes:number}}>}} BoundStatement */
 /** @typedef {BoundStatement & {bind:(...args:SQLValue[])=>BoundStatement}} PreparedStatement */
 /** @type {{prepare:(sql:string)=>PreparedStatement}} */
 const db={prepare(sql){
  /** @param {SQLValue[]} args @returns {BoundStatement} */
  function bound(args){
   return {
    async first(){return sqlite.prepare(sql).get(...args)||null},
    async all(){return {success:true,results:sqlite.prepare(sql).all(...args)}},
    async run(){const r=sqlite.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes)}}}
   };
  }
  const direct=bound([]);
  return {first:direct.first,all:direct.all,run:direct.run,bind:(...args)=>bound(args)};
 }};
 const env={AUTH_DB_PREVIEW:db,AUTH_DB:db,STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fixture@example.invalid',FIREBASE_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),PHASE4_STAGING_HOSTNAME:host,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE12_MANAGED_DEMO_ENABLED:'true',PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({username:name,uid,email,version:1}),PHASE12_MANAGED_DEMO_API_KEY:'fixture_key_not_real_12345'};
 let calls=0,reply=()=>Response.json({localId:uid,email,idToken:token(),refreshToken:'NEVER_RETURN_FIXTURE'});
 const original=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  if(url.startsWith('https://www.googleapis.com/service_accounts/'))return Response.json({keys:[jwk]},{headers:{'cache-control':'max-age=0'}});
  calls++;assert.equal(url,'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+env.PHASE12_MANAGED_DEMO_API_KEY);
  assert.equal(init.redirect,'manual');const body=JSON.parse(init.body);assert.deepEqual(Object.keys(body).sort(),['email','password','returnSecureToken']);assert.equal(body.password,password);assert.equal(body.returnSecureToken,true);return reply(body);
 };
 /** @param {Record<string, unknown>} [patch] @param {string} [hostname] @param {string} [username] @returns {Promise<Response>} */
 const send=(patch={},hostname=host,username=name)=>login({request:new Request('https://'+hostname+'/api/auth/student/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password})}),env:{...env,...patch}});
 return {sqlite,db,send,env,calls:()=>calls,reply:f=>reply=f,close(){globalThis.fetch=original;sqlite.close()}};
}
test('actual managed login exchanges a fresh signed provider identity for the existing versioned custom token',async()=>{
 const f=setup();try{const r=await f.send();assert.equal(r.status,200);const body=await r.json();assert.deepEqual(Object.keys(body).sort(),['account','customToken']);assert.equal(body.account.id,uid);assert.equal(decodeSegment(body.customToken.split('.')[1]).claims.demo_credential_version,1);assert.equal(f.calls(),1);}finally{f.close()}
});
test('OFF, wrong host, partial config and version mismatch never contact provider or fall back',async()=>{
 const f=setup();try{for(const patch of [{PHASE12_MANAGED_DEMO_ENABLED:undefined},{PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({username:name,uid:'student_'+'b'.repeat(32),email,version:1})},{PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({username:name,uid,email,version:2})},{PHASE4_PREVIEW_HOST_OPT_IN:'false'}])assert.equal((await f.send(patch)).status,401);assert.equal((await f.send({},'duongtrcnhiem-test.pages.dev')).status,401);assert.equal(f.calls(),0);}finally{f.close()}
});
test('provider failures and redirects do not mint a session',async()=>{
 const f=setup();try{for(const status of [400,302,503]){f.reply(()=>new Response('{}',{status}));assert.equal((await f.send()).status,401);}assert.equal(f.calls(),3);}finally{f.close()}
});
test('signed wrong provider, project, email or stale auth time deny',async()=>{
 const f=setup();try{for(const t of [token({},'google.com'),token({aud:'wrong-project'}),token({email:'other@example.invalid'}),token({auth_time:Math.floor(Date.now()/1000)-120})]){f.reply(()=>Response.json({localId:uid,email,idToken:t}));assert.equal((await f.send()).status,401);}}finally{f.close()}
});
test('tampered token and mismatched response UID deny; password identity is never Google Admin',async()=>{
 const f=setup();try{f.reply(()=>Response.json({localId:'wrong',email,idToken:token()}));assert.equal((await f.send()).status,401);
 const t=token().split('.');t[2]=(t[2][0]==='A'?'B':'A')+t[2].slice(1);
 f.reply(()=>Response.json({localId:uid,email,idToken:t.join('.')}));assert.equal((await f.send()).status,401);
 assert.equal(await verifiedGoogleIdentity(new Request('https://fixture.invalid',{headers:{authorization:'Bearer '+token()}}),uid),null);
 }finally{f.close()}
});
test('D1 version change during provider response denies token mint',async()=>{
 const f=setup();try{f.reply(()=>{f.sqlite.prepare('UPDATE demo_students SET credential_version=2').run();return Response.json({localId:uid,email,idToken:token()})});assert.equal((await f.send()).status,401);}finally{f.close()}
});
test('legacy directory reset and status changes cannot overwrite or unlock managed marker',async()=>{
 const f=setup();try{assert.equal((await resetPreviewDemoAccountPassword(f.db,name,1)).status,409);assert.equal((await changePreviewDemoAccountStatus(f.db,name,false)).status,409);const row=f.sqlite.prepare('SELECT * FROM demo_students').get();assert.equal(row.password_salt,marker);assert.equal(row.password_hash,marker);assert.equal(row.credential_version,1);}finally{f.close()}
});

test('compact configuration fails closed for missing, malformed, oversized, extra or invalid fields',async()=>{
 const f=setup();try{
  for(const raw of [undefined,'','{','null','[]','{}',' '.repeat(1025),
   JSON.stringify({username:name,uid,email,version:'1'}),
   JSON.stringify({username:name,uid,email,version:0}),
   JSON.stringify({username:name,uid,email:email.toUpperCase(),version:1}),
   JSON.stringify({username:name,uid,email,version:1,extra:true}),
   JSON.stringify({username:name,uid,version:1})]){
    assert.equal((await f.send({PHASE12_MANAGED_DEMO_CONFIG:raw})).status,401);
    f.sqlite.prepare('DELETE FROM login_attempts').run();
  }
  assert.equal(f.calls(),0);
 }finally{f.close()}
});
test('legacy four-field environment and mixed configurations cannot authorize managed login',async()=>{
 const f=setup();try{
  const old={PHASE12_MANAGED_DEMO_USERNAME:name,PHASE12_MANAGED_DEMO_UID:uid,PHASE12_MANAGED_DEMO_EMAIL:email,PHASE12_MANAGED_DEMO_VERSION:'1'};
  assert.equal((await f.send({...old,PHASE12_MANAGED_DEMO_CONFIG:undefined})).status,401);
  assert.equal((await f.send(old)).status,401);
  assert.equal(f.calls(),0);
  assert.equal((await f.send()).status,200);
  assert.equal(f.calls(),1);
 }finally{f.close()}
});

const directoryPatch={PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({mode:'directory'})};
const name2='test_hv_'+'b'.repeat(12),uid2='student_'+'b'.repeat(32),email2='fixture2@example.invalid';
function migrate(f){
 f.sqlite.exec(readFileSync('serverless/d1-phase12b-managed-demo-directory.sql','utf8'));
 f.sqlite.exec(readFileSync('serverless/d1-release-student-login-name.sql','utf8'));
}
function mapFirst(f){
 f.sqlite.exec("UPDATE demo_students SET active=0,credential_version=2");
 f.sqlite.prepare('UPDATE demo_students SET managed_email=?,credential_version=3 WHERE username=?').run(email,name);
 f.sqlite.prepare('UPDATE demo_students SET active=1 WHERE username=?').run(name);
}
function addSecond(f){
 f.sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,kdf_iterations,active,created_at,credential_version,managed_email) VALUES (?,?,?,?,?,0,?,?,?)').run(name2,uid2,marker,marker,310000,1700000000,1,email2);
 f.sqlite.prepare('UPDATE demo_students SET active=1 WHERE username=?').run(name2);
}
test('directory mode authenticates two independent D1 identities using one configuration',async()=>{
 const f=setup();try{migrate(f);mapFirst(f);addSecond(f);
 f.reply(body=>{assert.ok([email,email2].includes(body.email));const second=body.email===email2;const u=second?uid2:uid;return Response.json({localId:u,email:body.email,idToken:token({sub:u,user_id:u,email:body.email})})});
 for(const [n,u,v] of [[name,uid,3],[name2,uid2,1]]){const r=await f.send(directoryPatch,host,n);assert.equal(r.status,200);const b=await r.json();assert.deepEqual(Object.keys(b).sort(),['account','customToken']);assert.equal(b.account.id,u);assert.equal(decodeSegment(b.customToken.split('.')[1]).claims.demo_credential_version,v);}
 assert.equal(f.calls(),2);
 }finally{f.close()}
});
test('additive migration preserves old pilot and refuses unbound or mixed directory modes',async()=>{
 const f=setup();try{migrate(f);assert.equal(f.sqlite.prepare('SELECT managed_email FROM demo_students').get().managed_email,null);
 assert.equal((await f.send(directoryPatch)).status,401);assert.equal(f.calls(),0);
 assert.equal((await f.send({...directoryPatch,PHASE12_MANAGED_DEMO_EMAIL:email})).status,401);assert.equal(f.calls(),0);
 assert.equal((await f.send()).status,200);assert.equal(f.calls(),1);
 }finally{f.close()}
});
test('directory mode without migration fails closed and does not contact provider',async()=>{
 const f=setup();try{assert.equal((await f.send(directoryPatch)).status,503);assert.equal(f.calls(),0);}finally{f.close()}
});
test('directory mapping cannot duplicate email, bind active account, downgrade marker, erase identity or roll back version',()=>{
 const f=setup();try{migrate(f);
 assert.throws(()=>f.sqlite.prepare('UPDATE demo_students SET managed_email=?,credential_version=2').run(email));
 mapFirst(f);
 assert.throws(()=>f.sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,kdf_iterations,active,created_at,credential_version,managed_email) VALUES (?,?,?,?,?,0,?,?,?)').run(name2,uid2,marker,marker,310000,1700000000,1,email));
 assert.throws(()=>f.sqlite.exec("UPDATE demo_students SET password_hash='legacy'"));
 assert.throws(()=>f.sqlite.exec('UPDATE demo_students SET managed_email=NULL,active=0,credential_version=4'));
 assert.throws(()=>f.sqlite.exec('UPDATE demo_students SET credential_version=2'));
 assert.throws(()=>f.sqlite.exec('UPDATE demo_students SET active=0'));
 assert.equal(f.sqlite.prepare('SELECT active FROM demo_students').get().active,1);
 }finally{f.close()}
});
test('directory cross-account provider response and D1 revocation during exchange deny',async()=>{
 const f=setup();try{migrate(f);mapFirst(f);addSecond(f);
 f.reply(body=>{assert.equal(body.email,email2);return Response.json({localId:uid,email,idToken:token()})});
 assert.equal((await f.send(directoryPatch,host,name2)).status,401);
 f.reply(body=>{assert.equal(body.email,email);f.sqlite.prepare('UPDATE demo_students SET active=0,credential_version=4 WHERE username=?').run(name);return Response.json({localId:uid,email,idToken:token()})});
 assert.equal((await f.send(directoryPatch)).status,401);
 assert.equal(f.sqlite.prepare('SELECT active FROM demo_students WHERE username=?').get(name2).active,1);
 }finally{f.close()}
});
test('directory mode OFF, wrong host and invalid config never exchange password',async()=>{
 const f=setup();try{migrate(f);mapFirst(f);
 for(const p of [{...directoryPatch,PHASE12_MANAGED_DEMO_ENABLED:'false'},{...directoryPatch,PHASE4_PREVIEW_HOST_OPT_IN:'false'},{PHASE12_MANAGED_DEMO_CONFIG:'{"mode":"directory","extra":true}'}])assert.equal((await f.send(p)).status,401);
 assert.equal((await f.send(directoryPatch,'duongtrcnhiem-test.pages.dev')).status,401);
 assert.equal(f.calls(),0);
 }finally{f.close()}
});

// Release-only regression, using the same mocked Firebase provider and SQLite.
const releaseHost='duongtrcnhiem-test.pages.dev';
const releasePatch={...directoryPatch,PHASE4_STAGING_HOSTNAME:releaseHost,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',AUTH_DB_PREVIEW:undefined};
test('canonical release requires explicit isolated binding and managed directory; issues scoped versioned token',async()=>{
 const f=setup();try{migrate(f);mapFirst(f);
 const r=await f.send(releasePatch,releaseHost);assert.equal(r.status,200);
 const b=await r.json();assert.deepEqual(decodeSegment(b.customToken.split('.')[1]).claims,{demo_credential_version:3,release_scope:'release-v1'});
 for(const patch of [{AUTH_DB_PREVIEW:f.db},{PHASE4_PREVIEW_HOST_OPT_IN:'true'},{PHASE4_RELEASE_HOST_OPT_IN:'invalid'},{PHASE12_MANAGED_DEMO_ENABLED:'false'},{PHASE12_MANAGED_DEMO_CONFIG:'{}'}])assert.equal((await f.send({...releasePatch,...patch},releaseHost)).status,404);
 assert.equal(f.calls(),1);
 }finally{f.close()}
});
test('canonical release refuses unmanaged students before legacy KDF',async()=>{
 const f=setup();try{migrate(f);
 f.sqlite.exec("UPDATE demo_students SET password_salt='legacy',password_hash='legacy'");
 assert.equal((await f.send(releasePatch,releaseHost)).status,401);assert.equal(f.calls(),0);
 }finally{f.close()}
});
test('release session scope and current managed credential version are mandatory',async()=>{
 const f=setup();try{migrate(f);mapFirst(f);
 const {readVerifiedActiveDemoStudent}=await import('../functions/_shared/synthetic-quiz.mjs');
 const req=(claims,hostname=releaseHost)=>new Request('https://'+hostname+'/api/auth/student/session',{headers:{authorization:'Bearer '+token(claims,'custom')}});
 const opts={keys:[jwk],releaseScope:true};
 const valid={demo_credential_version:3,release_scope:'release-v1'};
 assert.deepEqual(await readVerifiedActiveDemoStudent(f.db,req(valid),opts),{firebase_uid:uid,username:name,credential_version:3});
 for(const claims of [{demo_credential_version:3},{...valid,demo_credential_version:2},{...valid,demo_credential_version:undefined}])assert.equal(await readVerifiedActiveDemoStudent(f.db,req(claims),opts),null);
 assert.equal(await readVerifiedActiveDemoStudent(f.db,req(valid,host),{keys:[jwk]}),null);
 f.sqlite.exec('UPDATE demo_students SET active=0,credential_version=4');
 assert.equal(await readVerifiedActiveDemoStudent(f.db,req(valid),opts),null);
 }finally{f.close()}
});

test('release catalog and session HTTP preserve host, managed token and feature gates',async()=>{
 const f=setup();try{migrate(f);mapFirst(f);
 for(const file of ['d1-phase9c-exam-publication.sql','d1-phase10a-exam-sessions.sql','d1-phase10b-exam-results.sql','d1-phase12c-history-page-indexes.sql','d1-phase12c-student-catalog-index.sql','d1-release-candidate-identity.sql'])f.sqlite.exec(readFileSync('serverless/'+file,'utf8'));
 const {onRequestPost:catalog}=await import('../functions/api/phase9/catalog.js');
 const {onRequestPost:exam}=await import('../functions/api/phase10/session.js');
 const {onRequestPost:session}=await import('../functions/api/auth/student/session.js');
 const claims={demo_credential_version:3,release_scope:'release-v1'};
 const env={...f.env,...releasePatch,PHASE9_EXAM_PUBLICATION_ENABLED:'true',PHASE9_STUDENT_CATALOG_ENABLED:'true',PHASE10_EXAM_SESSION_ENABLED:'true',PHASE10_EXAM_SUBMISSION_ENABLED:'true',PHASE12C_STUDENT_CATALOG_PAGE_ENABLED:'true',PHASE12C_HISTORY_PAGE_ENABLED:'true'};
 /** @typedef {(context:{request:Request,env:Record<string,unknown>})=>Promise<Response>} HttpHandler */
 /** @param {HttpHandler} handler @param {Record<string,unknown>} body @param {Record<string,unknown>} [c] @param {Record<string,unknown>} [patch] @param {string} [hostname] @returns {Promise<Response>} */
 const send=(handler,body,c=claims,patch={},hostname=releaseHost)=>handler({request:new Request('https://'+hostname+'/api/test',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token(c,'custom')},body:JSON.stringify(body)}),env:{...env,...patch}});
 /** @type {Array<[HttpHandler,Record<string,unknown>]>} */
 const cases=[[catalog,{action:'catalog-page',cursor:null}],[exam,{action:'list'}],[session,{}]];
 for(const [handler,body] of cases){
  const r=await send(handler,body);assert.equal(r.status,200);const result=await r.json();
  if(handler===catalog)assert.deepEqual(result.publications,[]);
  if(handler===exam)assert.deepEqual(result.sessions,[]);
  if(handler===session)assert.equal(result.uid,uid);
  assert.equal((await send(handler,body,{demo_credential_version:3})).status,401);
  assert.equal((await send(handler,body,{...claims,demo_credential_version:2})).status,401);
  for(const patch of [{PHASE4_RELEASE_HOST_OPT_IN:'false'},{AUTH_DB_PREVIEW:f.db},{PHASE12_MANAGED_DEMO_ENABLED:'false'}])assert.equal((await send(handler,body,claims,patch)).status,404);
  assert.equal((await send(handler,body,claims,{},'other.'+releaseHost)).status,404);
 }
 const examId='p9_exam_'+'c'.repeat(32),publicationId=examId+':1';
 const questions=JSON.stringify([{text:'Fixture question',options:['One','Two','Three','Four'],correctIndex:0,explanation:''}]);
 f.sqlite.prepare('INSERT INTO phase9_exam_publications(publication_id,exam_id,draft_revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(publicationId,examId,1,1,'Fixture exam',30,'manual','[0]',questions,1700000000,1700000000);
 const start={action:'start',publicationId};
 for(const invalid of [start,{...start,candidateName:'Nguyễn Văn A'},{...start,candidateName:' ',unitName:'Đơn vị A'},{...start,candidateName:'Nguyễn Văn A',unitName:''},{...start,candidateName:'Nguyễn Văn A',unitName:'a'.repeat(121)}])assert.equal((await send(exam,invalid)).status,400);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').get()?.n,0);
 const valid={...start,candidateName:'Nguyễn Văn A',unitName:'Đơn vị A'};
 const first=await send(exam,valid);assert.equal(first.status,200);const firstBody=await first.json();
 const before=f.sqlite.prepare('SELECT candidate_name,unit_name,started_at,expires_at FROM phase10_exam_sessions').get();
 assert.equal(before?.candidate_name,valid.candidateName);assert.equal(before?.unit_name,valid.unitName);
 const again=await send(exam,{...valid,candidateName:'Tên khác',unitName:'Đơn vị khác'});assert.equal(again.status,200);assert.equal((await again.json()).session.sessionId,firstBody.session.sessionId);
 assert.deepEqual(f.sqlite.prepare('SELECT candidate_name,unit_name,started_at,expires_at FROM phase10_exam_sessions').get(),before);
 const read=await send(exam,{action:'read',publicationId});assert.equal(read.status,200);assert.equal((await read.json()).session.candidateName,valid.candidateName);
 for(const body of [{action:'list'},{action:'list-page',cursor:null}]){const res=await send(exam,body);assert.equal(res.status,200);const rows=(await res.json()).sessions;assert.equal(rows.length,1);assert.equal(rows[0].candidateName,valid.candidateName);assert.equal(rows[0].unitName,valid.unitName);}

 assert.throws(()=>f.sqlite.exec("UPDATE phase10_exam_sessions SET candidate_name='Changed',progress_revision=progress_revision+1"),/CANDIDATE_IDENTITY_IMMUTABLE/);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').get()?.n,1);
 const emptyHonor=await send(exam,{action:'honor-list'});assert.equal(emptyHonor.status,200);assert.deepEqual(await emptyHonor.json(),{rows:[]});
 const reviewBody={action:'review',publicationId,sessionId:firstBody.session.sessionId,offset:0};
 assert.equal((await send(exam,reviewBody)).status,404);
 const submission=await send(exam,{action:'submit',publicationId,sessionId:firstBody.session.sessionId,revision:firstBody.session.revision,answers:[null]});assert.equal(submission.status,200);
 const reviewResponse=await send(exam,reviewBody);assert.equal(reviewResponse.status,200);const reviewed=await reviewResponse.json();
 assert.equal(reviewed.sessionId,firstBody.session.sessionId);assert.equal(reviewed.questionCount,1);assert.equal(reviewed.questions[0].chosenOption,null);assert.equal(reviewed.questions[0].text,firstBody.questions[0].text);assert.deepEqual(reviewed.questions[0].options,firstBody.questions[0].options);assert.equal(reviewed.questions[0].options[reviewed.questions[0].correctOption],'One');
 assert.equal((await send(exam,{...reviewBody,sessionId:'p10_session_'+'f'.repeat(32)})).status,404);
 assert.equal((await send(exam,{...reviewBody,offset:10})).status,400);
 assert.equal((await send(exam,{...reviewBody,extra:true})).status,400);
 assert.equal((await send(exam,reviewBody,{demo_credential_version:3})).status,401);
 assert.equal((await send(exam,reviewBody,claims,{PHASE10_EXAM_SUBMISSION_ENABLED:'false'})).status,404);
 const honor=await send(exam,{action:'honor-list'});assert.equal(honor.status,200);const board=await honor.json();assert.equal(board.rows.length,1);
 assert.deepEqual(Object.keys(board.rows[0]).sort(),['candidateName','correctCount','questionCount','score','startedAt','submittedAt','title','unitName']);assert.equal(board.rows[0].candidateName,valid.candidateName);assert.equal(board.rows[0].unitName,valid.unitName);assert.equal(board.rows[0].score,0);
 assert.equal((await send(exam,{action:'honor-list',extra:true})).status,400);assert.equal((await send(exam,{action:'honor-list'},{demo_credential_version:3})).status,401);assert.equal((await send(exam,{action:'honor-list'},claims,{PHASE10_EXAM_SUBMISSION_ENABLED:'false'})).status,404);

 assert.equal((await send(exam,{action:'list'},claims,{PHASE10_EXAM_SESSION_ENABLED:'false'})).status,404);
 f.sqlite.exec('UPDATE demo_students SET active=0,credential_version=4');
 assert.equal((await send(catalog,{action:'catalog-page',cursor:null})).status,401);
 assert.equal((await send(exam,{action:'list'})).status,401);
 assert.equal((await send(exam,reviewBody)).status,401);
 assert.equal((await send(session,{})).status,401);
 }finally{f.close()}
});
