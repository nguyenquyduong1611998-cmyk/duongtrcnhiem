import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase9ExamDraftUiEnabled,prepareExamCreate,decodeExamList,decodeExamGet,decodeExamCreate,requestPhase9Exam,definiteExamRejection,isPhase9ExamManageUiEnabled,decodeManagedExam,prepareExamMutation,decodeExamMutation,filterExamSummaries} from '../src/utils/phase9ExamDraftClient.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const id='p9_exam_'+'a'.repeat(32),id2='p9_exam_'+'b'.repeat(32);
const q={text:'2 + 2?',options:['1','2','3','4'],correctIndex:3,explanation:'4'},q2={...q,text:'3 + 1?'};
const preview={sourceVersion:8,title:'Đề DEMO',minutes:15,mode:'random',indices:[1,0],questions:[q2,q]};
const create=()=>prepareExamCreate(preview,()=>id.slice(8));
const summary={examId:id,sourceVersion:8,title:preview.title,minutes:15,mode:'random',createdAt:1796389793,questionCount:2};
const saved={examId:id,createdAt:summary.createdAt,...preview};
const receipt={examId:id,sourceVersion:8,createdAt:summary.createdAt};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json; charset=utf-8'}});
const opts=(send,over={})=>({getToken:async()=> 'synthetic-token',isCurrent:()=>true,body:{action:'list'},send,...over});
test('default OFF, exact Preview and staging only',()=>{
 assert.equal(isPhase9ExamDraftUiEnabled(host,'true',true),true);
 for(const a of [[host,undefined,true],[host,'false',true],[host,'true',false],[host+'.evil','true',true],['duongtrcnhiem-test.pages.dev','true',true]])assert.equal(isPhase9ExamDraftUiEnabled(...a),false);
});
test('create only sends ordered indices and configuration; stable cryptographic ID and no questions or answers',()=>{
 const b=create();assert.deepEqual(b,{action:'create',examId:id,sourceVersion:8,title:preview.title,minutes:15,mode:'random',indices:[1,0],synthetic:true});
 assert.notEqual(prepareExamCreate(preview).examId,prepareExamCreate(preview).examId);
 b.indices[0]=0;assert.deepEqual(preview.indices,[1,0]);
 for(const x of [{sourceVersion:0},{title:' '},{title:'x'.repeat(121)},{minutes:241},{indices:[0,0]},{indices:[500,0]},{mode:'manual'},{questions:[]},{questions:[q,q]}])assert.equal(prepareExamCreate({...preview,...x},()=>id.slice(8)),null);
 assert.equal(prepareExamCreate(preview,()=> 'bad'),null);
});
test('strict metadata, private detail and receipt decoding; no extra fields, wrong ID, duplicate or invalid questions',()=>{
 assert.deepEqual(decodeExamList({exams:[]}),[]);assert.deepEqual(decodeExamList({exams:[summary]}),[summary]);
 assert.deepEqual(decodeExamGet({exam:saved},id),saved);assert.deepEqual(decodeExamCreate(receipt,create()),receipt);
 for(const x of [{exams:[{...summary,questions:[q]}]},{exams:[summary,summary]},{exams:Array(101).fill(summary)},{exams:[{...summary,questionCount:0}]},{exams:[],token:'x'}])assert.throws(()=>decodeExamList(x),/BAD_RESPONSE/);
 for(const x of [{exam:{...saved,examId:id2}},{exam:{...saved,indices:[0,0]}},{exam:{...saved,questions:[q]}},{exam:{...saved,questions:[{...q,correctIndex:4},q2]}},{exam:{...saved,questions:[{...q,token:'x'},q2]}},{exam:{...saved,extra:1}}])assert.throws(()=>decodeExamGet(x,id),/BAD_RESPONSE/);
 for(const x of [{...receipt,examId:id2},{...receipt,sourceVersion:7},{...receipt,createdAt:0},{...receipt,extra:1}])assert.throws(()=>decodeExamCreate(x,create()),/BAD_RESPONSE/);
});
test('same-origin Access cookie, fixed POST, no redirect/cache and exact errors; no automatic retry',async()=>{
 const body=create();let calls=0;
 const r=await requestPhase9Exam(opts(async(path,init)=>{
  calls++;assert.equal(path,'/api/phase9/admin/exam-drafts');assert.equal(init.method,'POST');assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.equal(init.headers.authorization,'Bearer synthetic-token');assert.deepEqual(JSON.parse(init.body),body);return json(receipt);
 },{body}));assert.deepEqual(decodeExamCreate(r,body),receipt);assert.equal(calls,1);
 for(const [status,code,expected] of [[409,'SOURCE_VERSION_CONFLICT','SOURCE_VERSION_CONFLICT'],[409,'EXAM_ID_CONFLICT','EXAM_ID_CONFLICT'],[409,'EXAM_LIMIT_REACHED','EXAM_LIMIT_REACHED'],[400,'INVALID_REQUEST','INVALID_REQUEST'],[403,'ADMIN_AUTH_REQUIRED','ADMIN_AUTH_REQUIRED'],[404,'NOT_FOUND','NOT_FOUND'],[503,'SERVER_UNAVAILABLE','REQUEST_FAILED'],[409,'unsafe secret','REQUEST_FAILED']]){
  let n=0;await assert.rejects(requestPhase9Exam(opts(async()=>{n++;return json({error:code},status);})),new RegExp(expected));assert.equal(n,1);
 }
 for(const r of [()=>new Response('<html>login</html>'),()=>new Response('{',{headers:{'content-type':'application/json'}}),()=>json({x:'x'.repeat(600000)})])await assert.rejects(requestPhase9Exam(opts(async()=>r())),/BAD_RESPONSE/);
 assert.equal(definiteExamRejection('SOURCE_VERSION_CONFLICT'),true);for(const c of ['BAD_RESPONSE','SESSION_CHANGED','REQUEST_FAILED','ADMIN_AUTH_REQUIRED','NOT_FOUND','offline'])assert.equal(definiteExamRejection(c),false);
});
test('session changed before/after token, response, body; abort stops dispatch',async()=>{
 let current=false,calls=0;const send=async()=>{calls++;return json({exams:[]});};
 await assert.rejects(requestPhase9Exam(opts(send,{isCurrent:()=>current})),/SESSION_CHANGED/);assert.equal(calls,0);
 current=true;await assert.rejects(requestPhase9Exam(opts(send,{isCurrent:()=>current,getToken:async()=>{current=false;return 'token';}})),/SESSION_CHANGED/);assert.equal(calls,0);
 current=true;await assert.rejects(requestPhase9Exam(opts(async()=>{current=false;return json({exams:[]});},{isCurrent:()=>current})),/SESSION_CHANGED/);
 current=true;await assert.rejects(requestPhase9Exam(opts(async()=>({ok:true,headers:new Headers({'content-type':'application/json'}),text:async()=>{current=false;return '{"exams":[]}';}}),{isCurrent:()=>current})),/SESSION_CHANGED/);
 const ac=new AbortController();ac.abort();await assert.rejects(requestPhase9Exam(opts(send,{signal:ac.signal})),/SESSION_CHANGED/);assert.equal(calls,0);
});
test('lost response model: same immutable intent explicitly retried; no second ID or automatic call',async()=>{
 const body=create(),stored=new Map();let calls=0;
 const send=async(path,init)=>{calls++;const b=JSON.parse(init.body);if(!stored.has(b.examId)){stored.set(b.examId,b);throw Error('lost response');}assert.deepEqual(stored.get(b.examId),b);return json(receipt);};
 await assert.rejects(requestPhase9Exam(opts(send,{body})),/lost response/);assert.equal(calls,1);
 const r=await requestPhase9Exam(opts(send,{body}));assert.deepEqual(decodeExamCreate(r,body),receipt);assert.equal(calls,2);assert.equal(stored.size,1);
});
test('UI keeps library independent of clean bank; save preview only, pending ID retained, no persistent storage or publish',()=>{
 const app=readFileSync('src/App.tsx','utf8'),bank=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8'),panel=readFileSync('src/components/Phase9ExamDraftPanel.tsx','utf8'),preview=readFileSync('src/components/Phase9ExamPreviewPanel.tsx','utf8');
 assert.match(app,/examDraftEnabled=\{isPhase9ExamDraftUiEnabled\(window\.location\.hostname,import\.meta\.env\.VITE_PHASE9_EXAM_DRAFT_UI,IS_FIREBASE_STAGING\)\}/);
 assert.match(bank.replace(/<\/?Phase11AdminGroup\b[^>]*>/g,''),/draftUser&&examPreviewEnabled&&examDraftEnabled&&auth\.currentUser===draftUser&&<Phase9ExamDraftPanel/);
 assert.match(bank,/preview=\{cleanExamSource&&examPreview\?\.sourceVersion===version\?examPreview:null\}/);
 assert.match(bank,/\{confirmed&&<>/);assert.match(preview,/onPreviewChange\?\.\(null\)/);assert.match(preview,/onPreviewChange\?\.\(result\.preview\)/);
 assert.match(panel,/pending\.current=next;setIntent\(next\);void run\(body,next\)/);
 assert.match(panel,/void run\(current\.body,current\)/);assert.match(panel,/auth\.currentUser===user/);assert.match(panel,/lock\.current\?\.abort\(\)/);assert.match(panel,/beforeunload/);
 assert.match(panel,/preview===savedPreview/);assert.match(panel,/window\.confirm/);assert.match(panel,/Tải danh sách đề thi/);
 assert.doesNotMatch(panel,/\b(?:localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|eval|publishPhase6Draft)\b/);
});

test('PR99 management flag, revision and exact mutation contracts; no answer or question payload',()=>{
 assert.equal(isPhase9ExamManageUiEnabled(host,'true',true),true);
 for(const a of [[host,undefined,true],[host,'false',true],[host,'true',false],[host+'.evil','true',true]])assert.equal(isPhase9ExamManageUiEnabled(...a),false);
 const exam=decodeManagedExam({exam:{...saved,revision:1}},id);
 for(const revision of [0,1.1,2147483648,undefined])assert.throws(()=>decodeManagedExam({exam:{...saved,revision}},id),/BAD_RESPONSE/);
 const edit=prepareExamMutation(exam,'edit',' Edited ',40),copy=prepareExamMutation(exam,'copy','Copied',15,()=>id2.slice(8)),del=prepareExamMutation(exam,'delete','',0);
 assert.deepEqual(edit,{action:'edit',examId:id,revision:1,title:'Edited',minutes:40,synthetic:true});
 assert.deepEqual(copy,{action:'copy',examId:id,revision:1,newExamId:id2,title:'Copied',synthetic:true});
 assert.deepEqual(del,{action:'delete',examId:id,revision:1,synthetic:true});
 assert.equal(prepareExamMutation(exam,'edit','',40),null);assert.equal(prepareExamMutation(exam,'edit','Edited',241),null);
 assert.equal(prepareExamMutation(exam,'copy','Copied',15,()=>id.slice(8)),null);
 assert.equal(decodeExamMutation({examId:id,revision:2},edit),true);
 assert.equal(decodeExamMutation({examId:id2,copied:true},copy),true);
 assert.equal(decodeExamMutation({examId:id,deleted:true},del),true);
 assert.throws(()=>decodeExamMutation({examId:id,revision:1},edit),/BAD_RESPONSE/);
 assert.throws(()=>decodeExamMutation({examId:id,copied:true},copy),/BAD_RESPONSE/);
 assert.throws(()=>decodeExamMutation({examId:id,deleted:true,extra:1},del),/BAD_RESPONSE/);
 assert.deepEqual(filterExamSummaries([summary],'đề','random'),[summary]);
 assert.deepEqual(filterExamSummaries([summary],'đề','manual'),[]);
 assert.deepEqual(filterExamSummaries([summary],id,'all'),[summary]);
});
test('PR99 revision conflict explicitly surfaced and mutation controls inherit Admin gate',async()=>{
 await assert.rejects(requestPhase9Exam(opts(async()=>json({error:'EXAM_REVISION_CONFLICT'},409))),/EXAM_REVISION_CONFLICT/);
 const app=readFileSync('src/App.tsx','utf8'),bank=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8'),panel=readFileSync('src/components/Phase9ExamDraftPanel.tsx','utf8');
 assert.match(app,/VITE_PHASE9_EXAM_MANAGE_UI/);assert.match(bank,/manageEnabled=\{examManageEnabled\}/);
 assert.match(panel,/manageEnabled\?'manage-get':'get'/);assert.match(panel,/!manageEnabled\|\|!detail\|\|!\('revision' in detail\)/);
 assert.match(panel,/if\(!window.confirm\(message\)\)return/);assert.match(panel,/Không tự động gửi lại/);assert.match(panel,/checkCopy/);
});
