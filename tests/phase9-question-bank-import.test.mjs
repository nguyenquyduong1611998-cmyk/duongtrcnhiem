import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseQuestionBankImport as parse,parseQuestionBankBytes,MAX_IMPORT_BYTES,SAMPLE_CSV,SAMPLE_JSON,isPhase9ImportPreviewEnabled} from '../src/utils/phase9QuestionBankImport.mjs';
const q={text:'Câu hỏi?',options:['A','B','C','D'],correctIndex:1,explanation:''};
const json=rows=>parse(JSON.stringify(rows),'json');
const header='text,optionA,optionB,optionC,optionD,correct,explanation\n';
test('CSV and JSON samples support Vietnamese and explicit answer mapping',()=>{
 assert.equal(parse(SAMPLE_CSV,'csv').questions.length,2);
 assert.equal(parse(SAMPLE_JSON,'json').questions[0].correctIndex,1);
 assert.equal(parse('\uFEFF'+SAMPLE_CSV,'csv').ok,true);
 assert.equal(parseQuestionBankBytes(new TextEncoder().encode(SAMPLE_JSON).buffer,'json').ok,true);
});
test('CSV quotes, commas, escaped quotes, CRLF and embedded newline',()=>{
 const r=parse(header+'"Câu ""A"", dòng 1\r\ndòng 2",a,b,c,d,D,"giải thích, có dấu"\r\n','csv');
 assert.equal(r.ok,true);assert.equal(r.questions[0].text,'Câu "A", dòng 1\ndòng 2');assert.equal(r.questions[0].correctIndex,3);
});
test('malformed CSV and header fail closed with no partial questions',()=>{
 for(const value of ['bad\n',header+'"broken,a,b,c,d,A,',header+'Q,a,b,c,d,A,\n"Q2"x,a,b,c,d,A,',header+'Q,a,b,c,d,A,\nQ2,a,b,c,d,E,',header+'Q,a,b,c,d,A,,extra']){
  const r=parse(value,'csv');assert.equal(r.ok,false);assert.deepEqual(r.questions,[]);assert.ok(r.errors.length);
 }
});
test('invalid fields, wrong types, duplicate normalized choices and unknown keys rejected',()=>{
 for(const change of [{text:''},{text:3},{options:['a',' A ','c','d']},{options:['a','b','c']},{options:['a','b','c',null]},{correctIndex:'1'},{correctIndex:4},{correctIndex:1.2},{explanation:null},{admin:true},{text:'a\u0000b'},{text:'\ud800'}]){
  const r=json([q,{...q,text:'Q2',...change}]);assert.equal(r.ok,false);assert.deepEqual(r.questions,[]);
 }
 const r=json([{text:'Q',options:['1','2','3','4'],correctIndex:0}]);assert.equal(r.ok,true);assert.equal(r.questions[0].explanation,'');
});
test('duplicate normalized Vietnamese question texts rejected with record index',()=>{
 const r=json([{...q,text:'  HÀ NỘI '},{...q,text:'Ha\u0300   No\u0323\u0302i'}]);assert.equal(r.ok,false);assert.equal(r.errors[0].row,2);assert.deepEqual(r.questions,[]);
});
test('count, byte, field bounds, invalid format, invalid UTF-8 and empty input',()=>{
 assert.equal(json(Array.from({length:500},(_,i)=>({...q,text:'Q'+i}))).questions.length,500);
 assert.equal(json(Array.from({length:501},(_,i)=>({...q,text:'Q'+i}))).ok,false);
 assert.equal(parse('é'.repeat(MAX_IMPORT_BYTES/2+1),'json').ok,false);
 assert.equal(json([{...q,text:'x'.repeat(2001)}]).ok,false);
 assert.equal(parse('[]','json').ok,false);assert.equal(parse(' ','csv').ok,false);
 assert.equal(parse(SAMPLE_JSON,'xlsx').ok,false);
 assert.equal(parseQuestionBankBytes(new Uint8Array([0xff]).buffer,'csv').ok,false);
 assert.equal(parseQuestionBankBytes(new ArrayBuffer(MAX_IMPORT_BYTES+1),'csv').ok,false);
});
test('content remains plain text; never evaluates formulas or markup',()=>{
 const r=json([{...q,text:'<script>alert(1)</script>',options:['=1+2','+2','-3','@x']}]);
 assert.equal(r.ok,true);assert.equal(r.questions[0].options[0],'=1+2');
});
test('Preview UI gate exact flag/host/staging and no persistence or network path',()=>{
 const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
 assert.equal(isPhase9ImportPreviewEnabled(host,'true',true),true);
 for(const [h,f,s] of [[host,'false',true],[host,undefined,true],[host,' true ',true],[host,'true',false],['duongtrcnhiem-test.pages.dev','true',true],[host+'.evil','true',true]])assert.equal(isPhase9ImportPreviewEnabled(h,f,s),false);
 const panel=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8');
 const app=readFileSync('src/App.tsx','utf8');
 assert.doesNotMatch(panel,/\b(?:fetch|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|eval)\b/);
 assert.match(app,/legacyFirestorePaused && adminAccessAllowed && firebaseUser &&\s*firebaseUser\.uid===BOOTSTRAPPED_ADMIN_UID &&\s*isPhase9ImportPreviewEnabled/);
 assert.match(app,/<Phase9QuestionBankImportPanel key=\{firebaseUser\.uid\}/);
});
