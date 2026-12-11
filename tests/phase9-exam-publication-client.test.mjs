import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase9PublicationUiEnabled,decodeAdminPublications,decodePublicationHistoryPage,decodeStudentCatalog,decodeStudentCatalogPage,decodePublicationReceipt,decodePublicationLookup,requestPhase9Publication} from '../src/utils/phase9ExamPublicationClient.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev',publicationId='p9_exam_'+'a'.repeat(32)+':1';
const student={publicationId,title:'DEMO',minutes:30,publishedAt:1796389793,questionCount:2};
const admin={...student,withdrawnAt:null};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
test('PR100 strict allowlist and catalog/receipt contracts reject private data and invalid fields',()=>{
 assert.equal(isPhase9PublicationUiEnabled(host,'true',true),true);
 for(const args of [[host,undefined,true],[host,'false',true],[host,'true',false],[host+'.evil','true',true],['duongtrcnhiem-test.pages.dev','true',true]])assert.equal(isPhase9PublicationUiEnabled(...args),false);
 assert.deepEqual(decodeStudentCatalog({publications:[student]}),[student]);
 assert.deepEqual(decodeAdminPublications({publications:[admin]}),[admin]);
 assert.deepEqual(decodePublicationReceipt({publication:admin},publicationId),admin);
 assert.deepEqual(decodePublicationReceipt({publication:{...admin,withdrawnAt:admin.publishedAt}},publicationId,true),{...admin,withdrawnAt:admin.publishedAt});
 for(const p of [{...student,questions:[]},{...student,correctIndex:0},{...student,explanation:'secret'},{...student,withdrawnAt:null},{...student,minutes:0},{...student,publicationId:'bad'},{...student,questionCount:501}])assert.throws(()=>decodeStudentCatalog({publications:[p]}),/BAD_RESPONSE/);
 assert.throws(()=>decodeStudentCatalog({publications:[student,student]}),/BAD_RESPONSE/);
 assert.throws(()=>decodePublicationReceipt({publication:admin},publicationId,true),/BAD_RESPONSE/);
 assert.throws(()=>decodeAdminPublications({publications:[{...admin,withdrawnAt:1}]}),/BAD_RESPONSE/);
});
test('explicit same-origin calls and session fence, no automatic retry',async()=>{
 let calls=0,current=true;
 const opt={admin:false,getToken:async()=> 'synthetic-token',isCurrent:()=>current,body:{action:'list'},send:async(path,init)=>{calls++;assert.equal(path,'/api/phase9/catalog');assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');assert.equal(init.headers.authorization,'Bearer synthetic-token');return json({publications:[student]});}};
 assert.deepEqual(decodeStudentCatalog(await requestPhase9Publication(opt)),[student]);assert.equal(calls,1);
 current=false;await assert.rejects(requestPhase9Publication(opt),/SESSION_CHANGED/);assert.equal(calls,1);
 current=true;await assert.rejects(requestPhase9Publication({...opt,send:async()=>{calls++;throw Error('lost response');}}),/lost response/);assert.equal(calls,2);
 await assert.rejects(requestPhase9Publication({...opt,admin:true,send:async(path)=>{assert.equal(path,'/api/phase9/admin/exam-drafts');return json({error:'EXAM_REVISION_CONFLICT'},409);}}),/EXAM_REVISION_CONFLICT/);
});
test('UI explicit independent flags, exact role and current session, no quiz start or persistent storage',()=>{
 const app=readFileSync('src/App.tsx','utf8'),bank=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8'),draft=readFileSync('src/components/Phase9ExamDraftPanel.tsx','utf8'),panel=readFileSync('src/components/Phase9ExamPublicationPanel.tsx','utf8');
 assert.match(app,/VITE_PHASE9_EXAM_PUBLICATION_UI/);assert.match(app,/currentUser\.role === 'student' && legacyFirestorePaused && firebaseUser && currentUser\.id===firebaseUser\.uid && isPhase9PublicationUiEnabled/);
 assert.match(app,/VITE_PHASE9_STUDENT_CATALOG_UI/);assert.match(bank,/publicationEnabled=\{examPublicationEnabled\}/);
 assert.match(draft,/publicationEnabled&&manageEnabled&&<Phase9PublicationAdminPanel/);
 assert.match(panel,/window\.confirm/);assert.match(panel,/auth\.currentUser===user/);assert.match(panel,/lock\.current\?\.abort/);
 assert.doesNotMatch(panel,/\b(?:correctIndex|explanation|questions|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML)\b/);
});

test('PR148 strict bounded publication page and cursor contract',()=>{
 const rows=Array.from({length:50},(_,i)=>({...admin,publicationId:'p9_exam_'+(i+1).toString(16).padStart(32,'0')+':1'}));
 const cursor=p=>({publicationId:p.publicationId,publishedAt:p.publishedAt});
 const nextCursor=cursor(rows.at(-1)),body={publications:rows,nextCursor};
 assert.deepEqual(decodePublicationHistoryPage(body),body);
 assert.deepEqual(decodePublicationHistoryPage({publications:[],nextCursor:null},nextCursor),{publications:[],nextCursor:null});
 for(const b of [{...body,extra:true},{...body,publications:[...rows,admin]},{...body,publications:[...rows].reverse()},{...body,publications:[rows[0],rows[0]]},{...body,nextCursor:cursor(rows[0])},{...body,publications:[rows[0]]},{...body,publications:[{...rows[0],answers:[]}],nextCursor:null}])assert.throws(()=>decodePublicationHistoryPage(b),/BAD_RESPONSE/);
 assert.throws(()=>decodePublicationHistoryPage(body,cursor(rows[0])),/BAD_RESPONSE/);
 assert.throws(()=>decodePublicationHistoryPage(body,{publicationId:'bad',publishedAt:1}),/BAD_RESPONSE/);
 const app=readFileSync('src/App.tsx','utf8'),panel=readFileSync('src/components/Phase9ExamPublicationPanel.tsx','utf8');
 assert.match(app,/VITE_PHASE12C_PUBLICATION_HISTORY_UI/);assert.match(panel,/const paged=historyPageEnabled&&\(!send\|\|\(typeof window!=='undefined'&&isCanonicalReleaseUiHost\(window\.location\.hostname\)\)\)/);
});

test('PR150 strict student catalog page contract and no Admin metadata',()=>{
 const rows=Array.from({length:50},(_,i)=>({...student,publicationId:'p9_exam_'+(i+1).toString(16).padStart(32,'0')+':1'}));
 const cursor=p=>({publishedAt:p.publishedAt,publicationId:p.publicationId});
 const nextCursor=cursor(rows.at(-1)),body={publications:rows,nextCursor};
 assert.deepEqual(decodeStudentCatalogPage(body),body);
 assert.deepEqual(decodeStudentCatalogPage({publications:[],nextCursor:null},nextCursor),{publications:[],nextCursor:null});
 const tail={...student,publicationId:'p9_exam_'+(51).toString(16).padStart(32,'0')+':1'};
 assert.deepEqual(decodeStudentCatalogPage({publications:[tail],nextCursor:null},nextCursor),{publications:[tail],nextCursor:null});
 for(const b of [{...body,private:1},{...body,publications:[...rows,tail]},{...body,publications:[...rows].reverse()},{...body,publications:[rows[0],rows[0]]},{...body,nextCursor:cursor(rows[0])},{...body,publications:[rows[0]]},...['policy','withdrawnAt','answers','correctIndex','questions'].map(k=>({publications:[{...rows[0],[k]:null}],nextCursor:null}))])assert.throws(()=>decodeStudentCatalogPage(b),/BAD_RESPONSE/);
 assert.throws(()=>decodeStudentCatalogPage(body,cursor(rows[0])),/BAD_RESPONSE/);
 assert.throws(()=>decodeStudentCatalogPage(body,{publicationId:'bad',publishedAt:1}),/BAD_RESPONSE/);
});

test('PR153 exact lookup distinguishes absent receipt from OFF, denial, malformed and stale response',async()=>{
 const body={action:'publication-get',publicationId},opt={admin:true,body,getToken:async()=> 'synthetic-token',isCurrent:()=>true};
 const send=async(x,status=200)=>requestPhase9Publication({...opt,send:async()=>json(x,status)});
 assert.deepEqual(decodePublicationLookup(await send({publication:admin}),publicationId),admin);
 assert.equal(decodePublicationLookup(await send({error:'PUBLICATION_NOT_FOUND'},404),publicationId),null);
 for(const [payload,status] of [[{error:'NOT_FOUND'},404],[{error:'ADMIN_AUTH_REQUIRED'},403],[{error:'PUBLICATION_NOT_FOUND',extra:true},404],[{publication:null},200],[{error:'PUBLICATION_NOT_FOUND'},503]])await assert.rejects(send(payload,status),/REQUEST_FAILED|BAD_RESPONSE/);
 for(const payload of [{publication:{...admin,publicationId:publicationId.replace(':1',':2')}},{publication:{...admin,answers:[]}},{publication:null,extra:true}])assert.throws(()=>decodePublicationLookup(payload,publicationId),/BAD_RESPONSE/);
 let current=true,calls=0;
 await assert.rejects(requestPhase9Publication({...opt,isCurrent:()=>current,send:async()=>{calls++;current=false;return json({error:'PUBLICATION_NOT_FOUND'},404);}}),/SESSION_CHANGED/);assert.equal(calls,1);
});
