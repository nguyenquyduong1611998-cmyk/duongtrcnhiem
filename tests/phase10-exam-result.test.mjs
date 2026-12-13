import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gradeSessionAnswers,validCandidateField} from '../functions/_shared/phase10-exam-session.mjs';
import {decodeSessionView,decodeSessionList,requestPhase10Session,decodeStudentHonor,decodeReviewPage} from '../src/utils/phase10ExamSessionClient.mjs';
test('server grading uses canonical answer index through both permutations; null is incorrect',()=>{
 const q=[{correctIndex:2},{correctIndex:0},{correctIndex:3}],m=[[2,3,0,1,2],[0,1,2,3,0],[1,2,1,3,0]];
 assert.deepEqual(gradeSessionAnswers(q,m,[0,1,3]),{answered:3,correct:3,scoreTenths:100});
 assert.deepEqual(gradeSessionAnswers(q,m,[0,null,0]),{answered:2,correct:1,scoreTenths:33});
 assert.deepEqual(gradeSessionAnswers(q,m,[null,null,null]),{answered:0,correct:0,scoreTenths:0});
 for(const a of [[0,1],[0,1,4],[0,1,'3']])assert.throws(()=>gradeSessionAnswers(q,m,a),/GRADE_INVALID/);
 assert.throws(()=>gradeSessionAnswers(q,[[0,0,1,2,3],[0,0,1,2,3],[2,0,1,2,3]],[0,0,0]),/GRADE_INVALID/);
});
const publicationId='p9_exam_'+'a'.repeat(32)+':1',sessionId='p10_session_'+'a'.repeat(32);
const session={sessionId,publicationId,title:'DEMO',questionCount:3,startedAt:1000,expiresAt:1060,serverNow:1030,revision:2,status:'submitted'};
const result={sessionId,publicationId,questionCount:3,answeredCount:2,correctCount:1,score:3.3,maxScore:10,reason:'manual',submittedAt:1020};
const view={session,questions:[],answers:[],result};
test('terminal response strict receipt and no questions/answers; prior client response still supported',()=>{
 assert.deepEqual(decodeSessionView(view,publicationId),view);assert.deepEqual(decodeSessionList({sessions:[session]}),[session]);
 for(const r of [{...result,score:3.4},{...result,answeredCount:0},{...result,correctCount:4},{...result,submittedAt:1060},{...result,sessionId:'bad'},{...result,correctIndex:0},{...result,answers:[0,1,2]},null])assert.throws(()=>decodeSessionView({...view,result:r},publicationId),/BAD_RESPONSE/);
 assert.throws(()=>decodeSessionView({...view,questions:[{text:'a',options:['1','2','3','4']}]},publicationId),/BAD_RESPONSE/);
 assert.throws(()=>decodeSessionView({...view,session:{...session,status:'active'}},publicationId),/BAD_RESPONSE/);
 assert.deepEqual(decodeSessionView({...view,session:{...session,serverNow:1070},result:{...result,reason:'expired',submittedAt:1060}},publicationId).result.reason,'expired');
});
test('submission transport and independent UI gate; expiry read only',async()=>{
 let calls=0;
 const body={action:'submit',publicationId,sessionId,revision:2,answers:[0,null,1]};
 const opt={getToken:async()=> 'token',isCurrent:()=>true,body,send:async(path,init)=>{calls++;assert.equal(path,'/api/phase10/session');assert.deepEqual(JSON.parse(init.body),body);assert.equal(init.credentials,'same-origin');return new Response(JSON.stringify(view),{headers:{'content-type':'application/json'}});}};
 assert.deepEqual(decodeSessionView(await requestPhase10Session(opt),publicationId),view);assert.equal(calls,1);
 await assert.rejects(requestPhase10Session({...opt,send:async()=>new Response('{"error":"SESSION_SUBMITTED"}',{status:409,headers:{'content-type':'application/json'}})}),/SESSION_SUBMITTED/);
 const app=readFileSync('src/App.tsx','utf8'),panel=readFileSync('src/components/Phase10StudentSessionPanel.tsx','utf8');
 assert.match(app,/VITE_PHASE10_EXAM_SUBMISSION_UI/);assert.match(panel,/expiryAttempt\.current/);assert.match(panel,/run\(\{action:'read',publicationId:id\}/);assert.match(panel,/action:'submit' as const/);assert.match(panel,/window\.confirm/);assert.doesNotMatch(panel,/\b(?:correctIndex|explanation|localStorage|sessionStorage|indexedDB)\b/);
});

test('candidate identity validates normalized required text',()=>{for(const x of [null,undefined,'',' ','\t',' A','A ','A\nB','a'.repeat(121),'e\u0301'])assert.equal(validCandidateField(x),false);for(const x of ['Nguyễn Văn A','Đơn vị 1','A'])assert.equal(validCandidateField(x),true);});

test('session identity is optional for old sessions, strict and paired for new sessions',()=>{const withIdentity={...view,session:{...session,candidateName:'Nguyễn Văn A',unitName:'Đơn vị A'}};assert.deepEqual(decodeSessionView(withIdentity,publicationId),withIdentity);for(const patch of [{candidateName:'A'},{unitName:'B'},{candidateName:' ',unitName:'B'},{candidateName:'A',unitName:''}])assert.throws(()=>decodeSessionView({...view,session:{...session,...patch}},publicationId),/BAD_RESPONSE/);});

test('student honor projection rejects private fields and malformed scores',()=>{const row={candidateName:'Nguyễn Văn A',unitName:'Đơn vị A',title:'Đề thi',questionCount:2,correctCount:1,score:5,startedAt:1000,submittedAt:1020};assert.deepEqual(decodeStudentHonor({rows:[row]}),[row]);for(const patch of [{username:'private'},{sessionId:'private'},{answers:[]},{score:10},{candidateName:''}])assert.throws(()=>decodeStudentHonor({rows:[{...row,...patch}]}),/BAD_RESPONSE/);});

test('review page is bound to submitted receipt, exact display order and bounded fields',()=>{
 const questions=[{number:1,text:'Question 1',options:['1','2','3','4'],chosenOption:1,correctOption:1,note:'Note'},{number:2,text:'Question 2',options:['A','B','C','D'],chosenOption:0,correctOption:2,note:''},{number:3,text:'Question 3',options:['A','B','C','D'],chosenOption:null,correctOption:0,note:''}];
 const review={sessionId,publicationId,questionCount:3,offset:0,questions};
 assert.deepEqual(decodeReviewPage(review,result,0),review);
 for(const bad of [{...review,sessionId:'bad'},{...review,offset:10},{...review,questions:questions.slice(1)},{...review,questions:[{...questions[0],correctOption:4},...questions.slice(1)]},{...review,questions:[{...questions[0],chosenOption:4},...questions.slice(1)]},{...review,questions:[{...questions[0],mapping:[1,2]},...questions.slice(1)]}])assert.throws(()=>decodeReviewPage(bad,result,0),/BAD_RESPONSE/);
});

test('release hides only legacy Preview banner; no Firestore runtime change',()=>{const app=readFileSync('src/App.tsx','utf8');assert.ok(app.includes('{legacyFirestorePaused && !releaseUi && <p role="status"'));});

test('canonical UI does not mount old cloud test modal or legacy student tools',()=>{const app=readFileSync('src/App.tsx','utf8'),nav=readFileSync('src/components/Navbar.tsx','utf8'),bank=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8');assert.ok(app.includes('hideCloudTools={releaseUi}'));assert.ok(app.includes('{!releaseUi && showCloudModal && ('));assert.ok(app.includes("legacy={!releaseUi && activeTab === 'topics'"));assert.ok(nav.includes('{!hideCloudTools&&<motion.button'));assert.ok(bank.includes("{!release&&<><button"));assert.ok(bank.includes('Định dạng tệp mẫu'));});
