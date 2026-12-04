import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {changeQuestionBankDraft as change,searchQuestionBankDraft as search,parseQuestionBankImport as parse,SAMPLE_CSV,MAX_IMPORT_QUESTIONS} from '../src/utils/phase9QuestionBankImport.mjs';
const q={text:'Câu hỏi mới?',options:['A','B','C','D'],correctIndex:1,explanation:''};
const sample=()=>parse(SAMPLE_CSV,'csv').questions;
test('manual add and edit share importer normalization and keep original rows immutable',()=>{
 const original=sample(),before=structuredClone(original);
 const added=change(original,{type:'add',question:{...q,text:'  Câu hỏi mới?  '}});
 assert.equal(added.ok,true);assert.equal(added.questions.length,3);assert.equal(added.questions[2].text,q.text);
 const edited=change(added.questions,{type:'edit',index:0,question:{...q,text:'Khác?',options:['1','2','3','4'],correctIndex:3,explanation:'Lý do'}});
 assert.equal(edited.ok,true);assert.equal(edited.questions[0].correctIndex,3);assert.equal(edited.questions[0].explanation,'Lý do');
 assert.deepEqual(original,before);assert.equal(added.questions[0].text,before[0].text);
});
test('invalid edits and additions reject whole change without modifying prior draft',()=>{
 const rows=sample(),before=structuredClone(rows);
 for(const bad of [{text:''},{options:['a',' A ','b','c']},{correctIndex:-1},{text:rows[1].text.toUpperCase()},{explanation:'x'.repeat(3001)}]){
  const r=change(rows,{type:'edit',index:0,question:{...q,...bad}});
  assert.equal(r.ok,false);assert.deepEqual(r.questions,[]);assert.deepEqual(rows,before);
 }
 assert.equal(change(rows,{type:'add',question:{...q,text:rows[0].text}}).ok,false);
});
test('delete exact index, last item to empty, invalid or stale indices fail closed',()=>{
 const rows=sample();
 assert.deepEqual(change(rows,{type:'delete',index:0}).questions,[rows[1]]);
 assert.deepEqual(change([rows[0]],{type:'delete',index:0}),{ok:true,questions:[],errors:[]});
 for(const index of [-1,2,0.5,'0',NaN])for(const type of ['delete','edit'])assert.equal(change(rows,{type,index,question:q}).ok,false);
 assert.equal(rows.length,2);
});
test('500 limit and empty draft support; imports still reject empty arrays',()=>{
 const rows=Array.from({length:MAX_IMPORT_QUESTIONS},(_,i)=>({...q,text:'Q'+i}));
 assert.equal(change(rows,{type:'add',question:q}).ok,false);
 assert.equal(change(rows,{type:'edit',index:499,question:q}).questions.length,500);
 assert.equal(change([],{type:'add',question:q}).questions.length,1);
 assert.equal(parse('[]','json').ok,false);
});
test('search is NFC, case and whitespace normalized; original row indices survive filtering and pagination',()=>{
 const rows=Array.from({length:50},(_,i)=>({...q,text:'Câu '+i}));
 rows[42]={...q,text:'Hà Nội',explanation:'Giải thích riêng'};
 assert.deepEqual(search(rows,'  HA\u0300   NÔ\u0323I '),[42]);
 assert.deepEqual(search(rows,'GIẢI THÍCH RIÊNG'),[42]);
 assert.deepEqual(search(rows,'none'),[]);
 assert.equal(search(rows,'').length,50);
 const found=search(rows,'Hà Nội')[0];
 const changed=change(rows,{type:'edit',index:found,question:{...q,text:'Đã sửa'}});
 assert.equal(changed.questions[42].text,'Đã sửa');assert.equal(changed.questions[0].text,'Câu 0');
});
test('editor UI preserves Preview-only guard, stale file guard, local text rendering and explicit destructive confirmation',()=>{
 const panel=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8');
 const app=readFileSync('src/App.tsx','utf8');
 assert.doesNotMatch(panel,/\b(?:fetch|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|eval)\b/);
 assert.match(panel,/if\(!next\.ok\)\{setEditError/);
 assert.match(panel,/indices\.slice\(page\*20,page\*20\+20\)/);
 assert.match(panel,/window\.confirm\('Xóa câu hỏi này/);
 assert.match(panel,/current!==generation\.current/);
 assert.match(app,/legacyFirestorePaused && adminAccessAllowed && firebaseUser &&\s*firebaseUser\.uid===BOOTSTRAPPED_ADMIN_UID &&\s*isPhase9ImportPreviewEnabled/);
});
