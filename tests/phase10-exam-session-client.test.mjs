import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSessionMapping,validSessionMapping,shuffledIndices} from '../functions/_shared/phase10-exam-session.mjs';
import {decodeSessionList,decodeSessionPage,decodeSessionView,remainingSeconds,requestPhase10Session,isPhase10SessionUiEnabled} from '../src/utils/phase10ExamSessionClient.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev',publicationId='p9_exam_'+'a'.repeat(32)+':1';
const session={sessionId:'p10_session_'+'a'.repeat(32),publicationId,title:'DEMO',questionCount:1,startedAt:1796389793,expiresAt:1796389853,serverNow:1796389794,revision:1,status:'active'};
const view={session,questions:[{text:'DEMO?',options:['1','2','3','4']}],answers:[null]};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
test('Fisher-Yates mapping is a full bijection, options independently permuted, deterministic test RNG',()=>{
 assert.deepEqual(shuffledIndices(4,()=>0),[1,2,3,0]);
 for(const n of [1,2,12,500]){const a=buildSessionMapping(n);assert.equal(validSessionMapping(a,n),true);assert.equal(validSessionMapping(a.concat([a[0]]),n),false);}
 assert.equal(validSessionMapping([[0,0,0,2,3]],1),false);
 assert.equal(validSessionMapping([[1,0,1,2,3]],1),false);
 assert.throws(()=>shuffledIndices(0));assert.throws(()=>shuffledIndices(4,()=>4));
});
test('strict view projection and deadline estimate, expired has no private or question content',()=>{
 assert.equal(isPhase10SessionUiEnabled(host,'true',true),true);
 for(const args of [[host,undefined,true],[host,'false',true],[host,'true',false],[host+'.evil','true',true]])assert.equal(isPhase10SessionUiEnabled(...args),false);
 assert.deepEqual(decodeSessionView(view,publicationId),view);assert.deepEqual(decodeSessionList({sessions:[session]}),[session]);
 for(const q of [{...view.questions[0],correctIndex:0},{...view.questions[0],explanation:'private'},{...view.questions[0],options:['1','1','2','3']}])assert.throws(()=>decodeSessionView({...view,questions:[q]},publicationId),/BAD_RESPONSE/);
 assert.throws(()=>decodeSessionView({...view,answers:[4]},publicationId),/BAD_RESPONSE/);
 assert.throws(()=>decodeSessionList({sessions:[session,session]}),/BAD_RESPONSE/);
 const expired={...session,status:'expired',serverNow:session.expiresAt};assert.deepEqual(decodeSessionView({session:expired,questions:[],answers:[]},publicationId).questions,[]);
 assert.throws(()=>decodeSessionView({...view,session:expired},publicationId),/BAD_RESPONSE/);
 assert.equal(remainingSeconds(session.serverNow,session.expiresAt,0),59);assert.equal(remainingSeconds(session.serverNow,session.expiresAt,1500),57);assert.equal(remainingSeconds(session.serverNow,session.expiresAt,999999),0);
});
test('client explicit same-origin request, session fencing and no automatic retry',async()=>{
 let current=true,calls=0;
 const opt={getToken:async()=> 'synthetic-token',isCurrent:()=>current,body:{action:'read',publicationId},send:async(path,init)=>{calls++;assert.equal(path,'/api/phase10/session');assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');assert.equal(init.headers.authorization,'Bearer synthetic-token');return json(view);}};
 assert.deepEqual(decodeSessionView(await requestPhase10Session(opt),publicationId),view);
 current=false;await assert.rejects(requestPhase10Session(opt),/SESSION_CHANGED/);assert.equal(calls,1);
 current=true;await assert.rejects(requestPhase10Session({...opt,send:async()=>{calls++;throw Error('lost response');}}),/lost response/);assert.equal(calls,2);
 for(const error of ['PROGRESS_CONFLICT','DEADLINE_EXPIRED','SESSION_LIMIT_REACHED'])await assert.rejects(requestPhase10Session({...opt,send:async()=>json({error},409)}),new RegExp(error));
});
test('UI flags, explicit consent, manual progress, no answer key, no grading or persistent storage',()=>{
 const app=readFileSync('src/App.tsx','utf8'),panel=readFileSync('src/components/Phase10StudentSessionPanel.tsx','utf8');
 assert.match(app,/currentUser\.role === 'student' && legacyFirestorePaused && firebaseUser && currentUser\.id===firebaseUser\.uid && isPhase9PublicationUiEnabled/);
 assert.match(app,/VITE_PHASE10_EXAM_SESSION_UI/);
 assert.match(panel,/window\.confirm/);assert.match(panel,/auth\.currentUser===user/);assert.match(panel,/lock\.current\?\.abort/);assert.match(panel,/Lưu tiến độ/);assert.match(panel,/clock\(anchor\)<=0/);
 assert.doesNotMatch(panel,/\b(?:correctIndex|explanation|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML)\b/);
});

test('PR143 bounded student history page decoder rejects bad cursors, ordering and extra data',()=>{
 const rows=Array.from({length:50},(_,i)=>({...session,sessionId:'p10_session_'+(i+1).toString(16).padStart(32,'0'),publicationId:'p9_exam_'+(i+1).toString(16).padStart(32,'0')+':1'}));
 const cursor={startedAt:session.startedAt,sessionId:rows.at(-1).sessionId};
 const valid={sessions:rows,nextCursor:cursor};
 assert.deepEqual(decodeSessionPage(valid),valid);
 const older={...rows[0],startedAt:session.startedAt-1,expiresAt:session.expiresAt-1};
 assert.deepEqual(decodeSessionPage({sessions:[older],nextCursor:null},cursor).sessions,[older]);
 assert.deepEqual(decodeSessionPage({sessions:[],nextCursor:null},cursor).sessions,[]);
 for(const input of [{...valid,nextCursor:{...cursor,extra:true}},{...valid,nextCursor:{...cursor,sessionId:rows[0].sessionId}},{sessions:rows.slice(0,49),nextCursor:cursor},{sessions:rows.concat(older),nextCursor:null},{sessions:[rows[1],rows[0]],nextCursor:null},{sessions:[{...rows[0],answers:[]}],nextCursor:null},{sessions:[],nextCursor:cursor},{...valid,total:50}])assert.throws(()=>decodeSessionPage(input),/BAD_RESPONSE/);
 assert.throws(()=>decodeSessionPage(valid,cursor),/BAD_RESPONSE/);
 assert.throws(()=>decodeSessionPage(valid,{startedAt:0,sessionId:cursor.sessionId}),/BAD_RESPONSE/);
});
test('PR143 page requests are explicit and fenced; no history cache or automatic fallback',async()=>{
 let current=true,calls=0;
 const opt={getToken:async()=> 'synthetic-token',isCurrent:()=>current,body:{action:'list-page',cursor:null},send:async(path,init)=>{calls++;assert.equal(path,'/api/phase10/session');assert.deepEqual(JSON.parse(init.body),{action:'list-page',cursor:null});assert.equal(init.cache,'no-store');current=false;return json({sessions:[],nextCursor:null});}};
 await assert.rejects(requestPhase10Session(opt),/SESSION_CHANGED/);assert.equal(calls,1);
 const app=readFileSync('src/App.tsx','utf8'),panel=readFileSync('src/components/Phase10StudentSessionPanel.tsx','utf8');
 assert.match(app,/VITE_PHASE12C_STUDENT_HISTORY_UI/);
 assert.match(panel,/historyPageEnabled&&submissionEnabled/);
 assert.match(panel,/decodeSessionPage\(x,cursor\)/);
 assert.match(panel,/setHistoryCursor\(null\)/);
 assert.match(panel,/Trang đầu/);assert.match(panel,/Trang sau/);
});
