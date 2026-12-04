import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase9ExamPreviewEnabled,canBuildPhase9Exam,chooseRandomExamIndices,buildPhase9ExamPreview} from '../src/utils/phase9ExamPreview.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const q=i=>({text:'DEMO '+i,options:['A','B','C','D'],correctIndex:i%4,explanation:'DEMO answer '+i});
const rows=Array.from({length:5},(_,i)=>q(i));
const config={title:'Đề DEMO',minutes:15,mode:'manual',indices:[3,0],count:2};
test('exact Preview and default OFF; nonempty clean acknowledged D1 bank only',()=>{
 assert.equal(isPhase9ExamPreviewEnabled(host,'true',true),true);
 for(const args of [[host,undefined,true],[host,'false',true],[host,'true',false],[host+'.evil','true',true],['duongtrcnhiem-test.pages.dev','true',true]])assert.equal(isPhase9ExamPreviewEnabled(...args),false);
 assert.equal(canBuildPhase9Exam(rows,6,false),true);
 for(const args of [[rows,0,false],[rows,null,false],[rows,6,true],[[],6,false],[rows,6,undefined],[rows,2147483648,false],[[q(0),q(0)],6,false]])assert.equal(canBuildPhase9Exam(...args),false);
 const huge=Array.from({length:500},(_,i)=>({...q(i),explanation:'ế'.repeat(1000)}));
 assert.equal(canBuildPhase9Exam(huge,6,false),false);
});
test('manual selection uses original bank order, preserves answers and immutable source',()=>{
 const original=structuredClone(rows);
 const r=buildPhase9ExamPreview(rows,7,{...config,title:'  Đề DEMO  '});
 assert.equal(r.ok,true);assert.equal(r.preview.sourceVersion,7);assert.equal(r.preview.title,'Đề DEMO');assert.equal(r.preview.minutes,15);
 assert.deepEqual(r.preview.indices,[0,3]);assert.deepEqual(r.preview.questions,[rows[0],rows[3]]);
 r.preview.questions[0].options[0]='changed';r.preview.questions[1].text='changed';assert.deepEqual(rows,original);
 for(const indices of [[],[0,0],[-1],[5],[1.5],['1'],null])assert.equal(buildPhase9ExamPreview(rows,7,{...config,indices}).ok,false);
});
test('title, minutes, mode and invalid source fail closed',()=>{
 for(const title of ['', '  ', 'x'.repeat(121),'a\u0000b',null])assert.equal(buildPhase9ExamPreview(rows,7,{...config,title}).ok,false);
 for(const minutes of [0,241,1.2,NaN,'15'])assert.equal(buildPhase9ExamPreview(rows,7,{...config,minutes}).ok,false);
 for(const minutes of [1,240])assert.equal(buildPhase9ExamPreview(rows,7,{...config,minutes}).ok,true);
 assert.equal(buildPhase9ExamPreview(rows,7,{...config,mode:'other'}).ok,false);
 assert.equal(buildPhase9ExamPreview([],7,config).ok,false);
 assert.equal(buildPhase9ExamPreview(rows,0,config).ok,false);
});
test('random sampling without replacement, deterministic injected randomness, full 500 limit',()=>{
 assert.deepEqual(chooseRandomExamIndices(5,3,()=>0),[0,1,2]);
 assert.deepEqual(chooseRandomExamIndices(5,3,()=>0.999),[4,0,1]);
 for(const [n,k] of [[0,1],[5,0],[5,6],[501,1],[5,1.5]])assert.equal(chooseRandomExamIndices(n,k),null);
 for(const x of [-1,1,NaN,Infinity])assert.equal(chooseRandomExamIndices(5,1,()=>x),null);
 const bank=Array.from({length:500},(_,i)=>q(i));
 const r=buildPhase9ExamPreview(bank,7,{...config,mode:'random',count:500},()=>0.8);
 assert.equal(r.ok,true);assert.equal(new Set(r.preview.indices).size,500);assert.equal(r.preview.questions.length,500);
 for(const [i,index] of r.preview.indices.entries())assert.deepEqual(r.preview.questions[i],bank[index]);
});
test('UI inherits existing Admin gate and consent; clean source only; no persistence or publishing path',()=>{
 const app=readFileSync('src/App.tsx','utf8'),panel=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8'),exam=readFileSync('src/components/Phase9ExamPreviewPanel.tsx','utf8');
 assert.match(app,/legacyFirestorePaused && adminAccessAllowed && firebaseUser &&\s*firebaseUser\.uid===BOOTSTRAPPED_ADMIN_UID &&\s*isPhase9ImportPreviewEnabled/);
 assert.match(app,/examPreviewEnabled=\{isPhase9ExamPreviewEnabled\(window\.location\.hostname,import\.meta\.env\.VITE_PHASE9_EXAM_PREVIEW_UI,IS_FIREBASE_STAGING\)\}/);
 assert.match(panel,/\{confirmed&&<>/);assert.match(panel,/draftUser&&examPreviewEnabled&&auth\.currentUser===draftUser/);
 assert.match(panel,/!locked&&!busy&&!editor&&result\?\.ok&&version!==null&&canBuildPhase9Exam\(questions,version,dirty\)/);
 assert.match(panel,/<Phase9ExamPreviewPanel key=\{version\} questions=\{questions\} version=\{version\}/);
 assert.match(exam,/searchQuestionBankDraft\(questions,search\)/);assert.match(exam,/selected\.includes\(i\)/);
 assert.match(exam,/chưa lưu, chưa xuất bản/);assert.match(exam,/Có thể có phiên bản mới hơn/);
 for(const s of [exam,readFileSync('src/utils/phase9ExamPreview.mjs','utf8')])assert.doesNotMatch(s,/\b(?:fetch|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|eval|publishPhase6Draft|requestPhase9Draft)\b/);
});
