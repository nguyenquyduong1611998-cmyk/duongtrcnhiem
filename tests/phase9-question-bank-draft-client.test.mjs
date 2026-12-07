import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase9DraftUiEnabled,prepareDraftSave,decodeDraftLoad,decodeDraftSave,requestPhase9Draft} from '../src/utils/phase9QuestionBankDraftClient.mjs';
const q={text:'2 + 2?',options:['1','2','3','4'],correctIndex:3,explanation:'4'};
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
test('default OFF and exact Preview host only',()=>{
 assert.equal(isPhase9DraftUiEnabled(host,'true',true),true);
 for(const args of [[host,undefined,true],[host,'false',true],[host,'true',false],[host+'.evil','true',true],['duongtrcnhiem-test.pages.dev','true',true]])assert.equal(isPhase9DraftUiEnabled(...args),false);
});
test('save contract validates version, consent, full question list and UTF-8 byte bound',()=>{
 assert.deepEqual(prepareDraftSave(0,[q]),{action:'save',version:0,questions:[q],synthetic:true});
 assert.deepEqual(prepareDraftSave(1,[]).questions,[]);
 for(const v of [null,undefined,-1,1.5,2147483647,'1'])assert.equal(prepareDraftSave(v,[q]),null);
 for(const rows of [[q,q],[{...q,correctIndex:4}],Array.from({length:500},(_,i)=>({...q,text:'Q'+i,explanation:'ế'.repeat(1000)}))])assert.equal(prepareDraftSave(1,rows),null);
});
test('server response is validated; never trust malformed version or questions',()=>{
 assert.deepEqual(decodeDraftLoad({version:0,questions:[],updatedAt:null}),{version:0,questions:[],updatedAt:null});
 assert.deepEqual(decodeDraftLoad({version:4,questions:[q],updatedAt:10}).questions,[q]);
 for(const x of [{version:0,questions:[q],updatedAt:null},{version:1,questions:[q],updatedAt:null},{version:1,questions:[q,q],updatedAt:1},{version:1,questions:[q],updatedAt:1,token:'x'},null])assert.throws(()=>decodeDraftLoad(x),/BAD_RESPONSE/);
 assert.equal(decodeDraftSave({version:2},1),2);
 for(const x of [{version:1},{version:3},{version:2,extra:true},null])assert.throws(()=>decodeDraftSave(x,1),/BAD_RESPONSE/);
});
const json=x=>new Response(JSON.stringify(x));
const opts=(send,overrides={})=>({getToken:async()=> 'synthetic-token',isCurrent:()=>true,body:{action:'load'},send,...overrides});
test('only same-origin fixed POST, Access cookies, no cache/redirect or retry',async()=>{
 let count=0;
 const result=await requestPhase9Draft(opts(async(url,init)=>{
  count++;assert.equal(url,'/api/phase9/admin/question-bank');assert.equal(init.method,'POST');
  assert.equal(init.cache,'no-store');assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');
  assert.equal(init.headers.authorization,'Bearer synthetic-token');assert.deepEqual(JSON.parse(init.body),{action:'load'});
  return json({version:0,questions:[],updatedAt:null});
 }));
 assert.equal(result.version,0);assert.equal(count,1);
 for(const [status,code] of [[409,'VERSION_CONFLICT'],[403,'ADMIN_AUTH_REQUIRED'],[404,'DISABLED'],[413,'BODY_TOO_LARGE'],[503,'REQUEST_FAILED']]){
  let calls=0;await assert.rejects(requestPhase9Draft(opts(async()=>{calls++;return new Response('',{status});})),new RegExp(code));assert.equal(calls,1);
 }
 let calls=0;await assert.rejects(requestPhase9Draft(opts(async()=>{calls++;throw Error('offline');})),/offline/);assert.equal(calls,1);
});
test('changed session before token, after token, after response and after JSON rejects; abort blocks request',async()=>{
 let calls=0,current=false;
 const send=async()=>{calls++;return json({version:1});};
 await assert.rejects(requestPhase9Draft(opts(send,{isCurrent:()=>current})),/SESSION_CHANGED/);assert.equal(calls,0);
 current=true;await assert.rejects(requestPhase9Draft(opts(send,{isCurrent:()=>current,getToken:async()=>{current=false;return 'token';}})),/SESSION_CHANGED/);assert.equal(calls,0);
 current=true;await assert.rejects(requestPhase9Draft(opts(async()=>{current=false;return json({});},{isCurrent:()=>current})),/SESSION_CHANGED/);
 current=true;await assert.rejects(requestPhase9Draft(opts(async()=>({ok:true,json:async()=>{current=false;return {};}}),{isCurrent:()=>current})),/SESSION_CHANGED/);
 const ac=new AbortController();ac.abort();await assert.rejects(requestPhase9Draft(opts(send,{signal:ac.signal})),/SESSION_CHANGED/);assert.equal(calls,0);
});
test('UI source: existing admin gate, second explicit flag, manual load before save, lock, stale guard and retained draft on conflict',()=>{
 const panel=readFileSync('src/components/Phase9QuestionBankImportPanel.tsx','utf8'),app=readFileSync('src/App.tsx','utf8');
 assert.match(app,/draftUser=\{isPhase9DraftUiEnabled\(window\.location\.hostname,import\.meta\.env\.VITE_PHASE9_QUESTION_BANK_DRAFT_UI,IS_FIREBASE_STAGING\)\?firebaseUser:undefined\}/);
 assert.match(panel,/version===null\|\|!result\?\.ok\|\|!dirty/);
 assert.match(panel,/remoteLock\.current=controller/);assert.match(panel,/auth\.currentUser===draftUser/);
 assert.match(panel,/current===generation\.current/);assert.match(panel,/Tải bản máy chủ sẽ thay thế/);
 assert.match(panel,/Lưu bản nháp rỗng/);assert.match(panel,/beforeunload/);
 const fail=panel.slice(panel.indexOf('Even a lost save response'),panel.indexOf('}finally{',panel.indexOf('Even a lost save response')));
 assert.match(fail,/setVersion\(null\)/);assert.doesNotMatch(fail,/setResult|clear\(/);
 assert.doesNotMatch(panel,/\b(?:localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|eval)\b/);
});

test('Access gate transport model: both load and save require same-origin cookies; expired session fails closed',async()=>{
 // Model the Access edge, not an actual browser or Cloudflare service.
 let authorized=true,calls=0,originCalls=0;
 const send=async(path,init)=>{
  calls++;
  assert.equal(path,'/api/phase9/admin/question-bank');
  assert.equal(init.method,'POST');assert.equal(init.redirect,'error');
  assert.equal(init.cache,'no-store');assert.equal(init.headers.authorization,'Bearer synthetic-token');
  assert.equal(init.credentials,'same-origin');
  if(!authorized||init.credentials!=='same-origin')throw new TypeError('redirect blocked');
  originCalls++;
  const body=JSON.parse(init.body);
  return json(body.action==='load'?{version:0,questions:[],updatedAt:null}:{version:1});
 };
 const load={action:'load'},save=prepareDraftSave(0,[q]);
 assert.equal(decodeDraftLoad(await requestPhase9Draft(opts(send,{body:load}))).version,0);
 assert.equal(decodeDraftSave(await requestPhase9Draft(opts(send,{body:save})),0),1);
 authorized=false;
 for(const body of [load,save])await assert.rejects(requestPhase9Draft(opts(send,{body})),/redirect blocked/);
 assert.equal(calls,4);assert.equal(originCalls,2);
});
