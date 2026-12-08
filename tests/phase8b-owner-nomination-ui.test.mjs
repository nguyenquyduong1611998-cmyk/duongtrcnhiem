import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');
const ui=read('src/components/Phase8bOwnerNominationPanel.tsx');
const candidate=ui.slice(ui.indexOf('function CandidateNomination('),ui.indexOf('export function Phase8bCandidateNominationDialog'));
const modal=ui.slice(ui.indexOf('export function Phase8bCandidateNominationDialog'));
const owner=ui.slice(ui.indexOf('export function Phase8bOwnerNominationPanel'),ui.indexOf('function CandidateNomination('));
test('default off and exact Preview host; bootstrap Owner guard on mount and action',()=>{
 assert.match(ui,/VITE_PHASE8B_OWNER_NOMINATION_UI==='true'/);
 assert.match(ui,/isDirectGoogleAdminEnabled\(IS_FIREBASE_STAGING,window.location.hostname\)/);
 assert.match(owner,/auth.currentUser===user&&user.uid===BOOTSTRAPPED_ADMIN_UID/);
 assert.match(owner,/if\(pending.current\|\|!allowed\(\)\)return/);
 assert.match(owner,/if\(!allowed\(\)\)return null/);
 const app=read('src/App.tsx');
 const unwrappedApp=app.replace(/<\/?Phase11AdminGroup\b[^>]*>/g,'');
 assert.match(app,/ownerNominationEnabled=\{directGoogleAdminEnabled&&isOwnerNominationUiEnabled\(\)\}/);
 assert.match(unwrappedApp,/adminAccessAllowed && firebaseUser && firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID && isOwnerNominationUiEnabled\(\) && \(\s*<Phase8bOwnerNominationPanel/);
});
test('consent only; request has exact fixed route and checks current user and no authority in response',()=>{
 assert.match(ui,/fetch\('\/api\/auth\/admin\/preview-owner-nomination'/);
 assert.match(ui,/cache:'no-store',redirect:'error'/);
 assert.match(ui,/current\(\)!==user\|\|d\?\.mode!=='preview-owner-nomination'\|\|d.authorityGranted!==false/);
 for(const action of ['create','status','cancel'])assert.ok(owner.includes("action:'"+action+"'"));
 assert.match(candidate,/\{action:'accept',nominationId,code\}/);
 assert.doesNotMatch(ui,/action:'(?:transfer|approve|commit|grant)'|localStorage|sessionStorage|console\.log|saveSessionUserId/);
 assert.match(owner,/window.confirm\('Tạo đề cử Owner/);
 assert.match(owner,/window.confirm\('Hủy đề cử/);
 assert.match(owner,/Đã lưu — ẩn mã/);
 assert.match(owner,/setReceipt\(null\)/);
 assert.match(candidate,/useState\(false\)/);
 assert.match(candidate,/\|\|!consent\|\|!validId\(nominationId\)\|\|!validCode\(code\)/);
 assert.match(candidate,/type="checkbox" checked=\{consent\}/);
 assert.match(candidate,/type="password"/);
 assert.match(candidate,/setCode\(''\);setConsent\(false\)/);
 assert.match(candidate,/Chưa được cấp quyền Owner/);
});
test('candidate is opt-in modal, unmounted on close and locked during isolated auth cleanup',()=>{
 const login=read('src/components/LoginScreen.tsx');
 assert.match(login,/ownerNominationEnabled && <Phase8bCandidateNominationDialog disabled=\{submitting\}/);
 assert.doesNotMatch(login,/<CandidateNomination /);
 assert.match(modal,/aria-haspopup="dialog"/);
 assert.match(modal,/dialogRef.current.showModal\(\)/);
 assert.match(modal,/\{open&&<CandidateNomination/);
 assert.match(modal,/onCancel=\{e=>\{if\(busyRef.current\)e.preventDefault\(\);\}\}/);
 assert.match(modal,/if\(!busyRef.current\)dialogRef.current\?\.close\(\)/);
 assert.match(modal,/onClose=\{\(\)=>\{setOpen\(false\)/);
 assert.match(candidate,/initializeApp\(stagingConfig,'preview-owner-nominee-'\+crypto.randomUUID\(\)\)/);
 assert.match(candidate,/inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver/);
 assert.ok(candidate.indexOf('await deleteApp(app)')<candidate.indexOf('onBusyChange(false)'));
 assert.match(candidate,/await signOut\(candidateAuth\)/);
});
test('iOS standalone uses existing fixed-URL Safari help; no popup or input credentials in PWA',()=>{
 assert.ok(candidate.indexOf('needsPreviewSafariNow(IS_FIREBASE_STAGING)')<candidate.indexOf('initializeApp(stagingConfig'));
 assert.match(candidate,/if\(needsPreviewSafariNow\(IS_FIREBASE_STAGING\)\)return <Phase8bSafariGoogleHelp purpose="nomination"\/>/);
 const help=read('src/components/Phase8bSafariGoogleHelp.tsx');
 assert.match(help,/purpose==='nomination'\?'chọn Bạn có đề cử tiếp nhận Owner\?/);
 assert.match(help,/navigator.clipboard.writeText\(PREVIEW_SAFARI_URL\)/);
 assert.match(help,/Phiên Google không tự chuyển về PWA/);
});

import {ownerWorkspaceEnabled,readOwnerWorkspace} from '../src/utils/phase12bOwnerWorkspace.mjs';
const host133='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const role133=(role='owner',authorityEpoch=2)=>({mode:'preview-owner-role-diagnostic',role,authorityEpoch,authorityGranted:false,cutoverLocked:true});
const proof133={mode:'owner-authority-diagnostic',matches:true,authorityEpoch:2,authorityGranted:false,revocationCheck:'verified',cutoverLocked:true,proof:'mock.payload',expiresAt:1100};
const empty133={version:0,questions:[],updatedAt:null};
function mock133(responses,over={}){
 const calls=[],options={host:host133,staging:true,paused:true,flag:'true',getToken:async()=>'mock-token',isCurrent:()=>true,clock:()=>1000,
  send:async(path,init)=>{calls.push({path,body:JSON.parse(init.body),init});const data=responses.shift();assert.ok(data);return {ok:true,json:async()=>data};},...over};
 return {calls,run:()=>readOwnerWorkspace(options)};
}
test('PR133 exact staging Preview plus paused legacy and explicit UI flag',()=>{
 assert.equal(ownerWorkspaceEnabled(host133,true,true,'true'),true);
 for(const a of [[host133,true,true,undefined],[host133,true,true,'TRUE'],[host133,true,false,'true'],[host133,false,true,'true'],[host133+'.evil',true,true,'true']])assert.equal(ownerWorkspaceEnabled(...a),false);
 const login=read('src/components/LoginScreen.tsx'),panel=read('src/components/Phase12bOwnerWorkspace.tsx');
 assert.match(login,/!ownerWorkspace&&<>/);
 assert.match(login,/ownerWorkspace&&<Phase12bOwnerWorkspace/);
 assert.match(panel,/inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver/);
 assert.match(panel,/await signOut\(secondary\)/);
 assert.match(panel,/await deleteApp\(app\)/);
 assert.match(panel,/needsPreviewSafariNow\(IS_FIREBASE_STAGING\)/);
 assert.doesNotMatch(panel,/localStorage|sessionStorage|saveSessionUserId|BOOTSTRAPPED_ADMIN_UID|action:'transfer'/);
});
test('PR133 Owner locked role, exact token-bound proof, bank read and final epoch check; no proof or answers returned',async()=>{
 const f=mock133([role133(),proof133,empty133,role133()]);
 assert.deepEqual(await f.run(),{role:'owner',epoch:2,questionCount:0,version:0,nomination:null});
 assert.deepEqual(f.calls.map(x=>[x.path,x.body]),[
 ['/api/auth/admin/preview-role',{action:'inspect-locked-role'}],
 ['/api/phase7/preflight',{action:'issue-locked-owner-proof'}],
 ['/api/phase9/admin/question-bank',{action:'load',proof:'mock.payload'}],
 ['/api/auth/admin/preview-role',{action:'inspect-locked-role'}]]);
 for(const x of f.calls){assert.equal(x.init.headers.authorization,'Bearer mock-token');assert.equal(x.init.cache,'no-store');assert.equal(x.init.redirect,'error');assert.equal(x.init.credentials,'same-origin');}
});
test('PR133 Observer receives role only and legacy or malformed responses never fall back',async()=>{
 const f=mock133([role133('observer')],{nominationId:'a'.repeat(32)});
 assert.deepEqual(await f.run(),{role:'observer',epoch:2});assert.equal(f.calls.length,1);
 for(const d of [{mode:'preview-google-role-discovery',role:'owner'},{...role133(),cutoverLocked:false},{...role133(),authorityGranted:true},{...role133(),authorityEpoch:101}]){
   const x=mock133([d]);await assert.rejects(x.run);assert.equal(x.calls.length,1);
 }
});
test('PR133 stale epoch, expired proof, changed user and disabled flag fail closed',async()=>{
 for(const p of [{...proof133,authorityEpoch:3},{...proof133,expiresAt:1000},{...proof133,cutoverLocked:false}]){
  const x=mock133([role133(),p]);await assert.rejects(x.run);assert.equal(x.calls.length,2);
 }
 const x=mock133([role133(),proof133,empty133,role133('owner',3)]);await assert.rejects(x.run);
 const disabled=mock133([],{flag:undefined});await assert.rejects(disabled.run);assert.equal(disabled.calls.length,0);
 const stale=mock133([],{isCurrent:()=>false});await assert.rejects(stale.run);assert.equal(stale.calls.length,0);
});
test('PR133 nomination status read only, bound to supplied ID; returns only safe summary',async()=>{
 const nominationId='a'.repeat(32),n={mode:'preview-owner-nomination-tenure-pilot',authorityGranted:false,nominationId,state:'accepted',candidateUid:'syntheticCandidate',acceptedAt:999,expiresAt:1800,expired:false};
 const f=mock133([role133(),proof133,empty133,n,role133()],{nominationId});
 assert.deepEqual((await f.run()).nomination,{state:'accepted',expired:false,expiresAt:1800});
 assert.deepEqual(f.calls[3].body,{action:'status',nominationId,proof:'mock.payload'});
 const wrong=mock133([role133(),proof133,empty133,{...n,nominationId:'b'.repeat(32)}],{nominationId});await assert.rejects(wrong.run);
});

import {ownerAdminEnabled,createOwnerAdminTransport} from '../src/utils/phase12bOwnerAdminTransport.mjs';
const bank134='/api/phase9/admin/question-bank',exam134='/api/phase9/admin/exam-drafts';
const init134=body=>({method:'POST',headers:{'content-type':'application/json',authorization:'Bearer mock-token'},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error'});
const response134=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
function mock134(responses,over={}){
 const calls=[];let invalidations=0;
 const send=createOwnerAdminTransport({enabled:()=>true,isCurrent:()=>true,getToken:async()=>'mock-token',epoch:2,clock:()=>1000,sessionSignal:new AbortController().signal,onInvalidate:()=>invalidations++,
  send:async(path,init)=>{calls.push({path,body:JSON.parse(init.body),token:new Headers(init.headers).get('authorization')});const next=responses.shift();assert.ok(next);return typeof next==='function'?next():next;},...over});
 return {send,calls,invalidations:()=>invalidations};
}
test('PR134 explicit second UI flag and exact Preview, real isolated Auth, four existing panels; no storage or transfer',()=>{
 assert.equal(ownerAdminEnabled(host133,true,true,'true','true'),true);
 for(const a of [[host133,true,true,'true',undefined],[host133,true,true,undefined,'true'],[host133,true,false,'true','true'],[host133+'.evil',true,true,'true','true']])assert.equal(ownerAdminEnabled(...a),false);
 const panel=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(panel,/inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver/);
 assert.match(panel,/primaryAuth.currentUser===original&&r.secondary\?\.currentUser===user/);
 assert.match(panel,/OwnerPanelContext.Provider value=\{session.context\}/);
 assert.match(panel,/Phase9QuestionBankImportPanel draftUser=\{session.user\}/);
 assert.match(panel,/Phase10AdminResultsPanel user=\{session.user\}/);
 assert.match(panel,/r.abort.abort\(\)/);
 assert.doesNotMatch(panel,/localStorage|sessionStorage|BOOTSTRAPPED_ADMIN_UID|action:'transfer'/);
 for(const file of ['Phase9QuestionBankImportPanel','Phase9ExamDraftPanel','Phase9ExamPublicationPanel','Phase10AdminResultsPanel'])assert.match(read('src/components/'+file+'.tsx'),/useOwnerPanelContext/);
 assert.match(read('src/components/Phase9ExamPublicationPanel.tsx'),/useOwnerPanelContext\(admin\)/);
 assert.match(read('src/components/Phase9ExamPublicationPanel.tsx'),/useOwnerPanelContext\(false\)/);
});
test('PR134 per-operation proof with exact Firebase token, fresh locked role before and after single business dispatch',async()=>{
 const responses=[role133(),proof133,{version:1},role133(),role133(),{...proof133,proof:'second.proof'},{exams:[]},role133()].map(x=>response134(x));
 const f=mock134(responses);
 assert.deepEqual(await (await f.send(bank134,init134({action:'save',version:0,questions:[],synthetic:true}))).json(),{version:1});
 assert.deepEqual(await (await f.send(exam134,init134({action:'list'}))).json(),{exams:[]});
 assert.deepEqual(f.calls.map(x=>x.body.action),['inspect-locked-role','issue-locked-owner-proof','save','inspect-locked-role','inspect-locked-role','issue-locked-owner-proof','list','inspect-locked-role']);
 assert.equal(f.calls[2].body.proof,'mock.payload');assert.equal(f.calls[6].body.proof,'second.proof');
 assert.ok(f.calls.every(x=>x.token==='Bearer mock-token'));assert.equal(f.invalidations(),0);
});
test('PR134 rejects arbitrary routes, transfer, student endpoints, injected proofs and wrong token without dispatch',async()=>{
 const f=mock134([]);
 for(const [path,body] of [['https://evil.invalid/api', {action:'save'}],['/api/auth/admin/preview-owner-nomination',{action:'transfer'}],['/api/phase9/catalog',{action:'list'}],[bank134,{action:'load',proof:'injected'}],[exam134,{action:'unknown'}]])await assert.rejects(()=>f.send(path,init134(body)));
 assert.equal(f.calls.length,0);
 await assert.rejects(()=>f.send(bank134,{...init134({action:'load'}),headers:{'content-type':'application/json',authorization:'Bearer wrong'}}));
 assert.equal(f.calls.length,0);assert.equal(f.invalidations(),1);
});
test('PR134 denies Observer, stale epoch, expired proof and revoked role; no fallback',async()=>{
 for(const r of [role133('observer'),role133('owner',3),{...role133(),cutoverLocked:false}]){
  const f=mock134([response134(r)]);await assert.rejects(()=>f.send(bank134,init134({action:'load'})));assert.equal(f.calls.length,1);assert.equal(f.invalidations(),1);
 }
 const expired=mock134([response134(role133()),response134({...proof133,expiresAt:999})]);await assert.rejects(()=>expired.send(bank134,init134({action:'load'})));assert.equal(expired.calls.length,2);
 const stale=mock134([response134(role133()),response134(proof133),response134({version:1}),response134(role133('owner',3))]);
 await assert.rejects(()=>stale.send(bank134,init134({action:'save'})));assert.equal(stale.calls.length,4);assert.equal(stale.invalidations(),1);
 await assert.rejects(()=>stale.send(bank134,init134({action:'load'})));assert.equal(stale.calls.length,4);
});
test('PR134 preserves version conflict, blocks concurrent actions and never repeats uncertain write',async()=>{
 const f=mock134([response134(role133()),response134(proof133),response134({error:'VERSION_CONFLICT'},409),response134(role133())]);
 const a=await f.send(bank134,init134({action:'save'}));assert.equal(a.status,409);assert.equal(f.invalidations(),0);
 let release;const block=new Promise(resolve=>{release=resolve;});
 const x=mock134([async()=>{await block;return response134(role133());},response134(proof133),()=>{throw Error('lost response');}]);
 const first=x.send(bank134,init134({action:'save'}));
 await assert.rejects(()=>x.send(exam134,init134({action:'delete'})),/OWNER_OPERATION_BUSY/);
 release();await assert.rejects(()=>first,/lost response/);assert.equal(x.calls.length,3);assert.equal(x.invalidations(),1);
 await assert.rejects(()=>x.send(bank134,init134({action:'save'})));assert.equal(x.calls.length,3);
});
test('PR134 disabled session or aborted signal never reaches protected API',async()=>{
 const a=mock134([],{enabled:()=>false});await assert.rejects(()=>a.send(bank134,init134({action:'load'})));assert.equal(a.calls.length,0);
 const c=new AbortController();c.abort();const b=mock134([],{sessionSignal:c.signal});await assert.rejects(()=>b.send(bank134,init134({action:'load'})));assert.equal(b.calls.length,0);
 const d=mock134([],{isCurrent:()=>false});await assert.rejects(()=>d.send(bank134,init134({action:'load'})));assert.equal(d.calls.length,0);
});

import {ownerAccountsEnabled} from '../src/utils/phase12bOwnerAdminTransport.mjs';
import {requestOwnerAccounts,decodeOwnerAccounts,decodeOwnerAccountReceipt} from '../src/utils/phase12bOwnerAccountsClient.mjs';
const demo135='/api/auth/admin/demo',unit135='/api/auth/admin/unit-accounts',dn135='test_hv_'+'a'.repeat(12),un135='test_unit_'+'b'.repeat(12);
const demoRow135={username:dn135,active:true,createdAt:1000,credentialVersion:2,hasExamData:false,managedCredential:false};
const unitRow135={username:un135,active:false,createdAt:1000,authVersion:1,passwordResetRequired:true,role:'student'};
const pwd135='x'.repeat(24);
test('PR135 account UI requires third explicit flag and isolated Owner context; no legacy fetch or persistent password',()=>{
 assert.equal(ownerAccountsEnabled(host133,true,true,'true','true','true'),true);
 for(const a of [[host133,true,true,'true','true',undefined],[host133,true,true,'true',undefined,'true'],[host133,true,false,'true','true','true'],[host133+'.evil',true,true,'true','true','true']])assert.equal(ownerAccountsEnabled(...a),false);
 const panel=read('src/components/Phase12bOwnerAccountsPanel.tsx'),owner=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(owner,/accountsEnabled\(\)&&<Phase12bOwnerAccountsPanel user=\{session.user\}/);
 assert.match(panel,/useContext\(OwnerPanelContext\)/);assert.match(panel,/send:context.send/);
 assert.match(panel,/expectedVersion:a.version/);assert.match(panel,/a.managed/);assert.match(panel,/a.hasExamData/);
 assert.match(panel,/setTimeout\(clearReceipt,30000\)/);assert.match(panel,/visibilitychange/);
 assert.doesNotMatch(panel,/localStorage|sessionStorage|navigator.clipboard|console.log|serverlessAuth/);
});
test('PR135 exact locked account list contracts separate namespaces and reject secrets, duplicates and legacy rows',()=>{
 assert.deepEqual(decodeOwnerAccounts('demo',{mode:'synthetic-only',truncated:false,accounts:[demoRow135]}).rows[0],{username:dn135,active:true,createdAt:1000,version:2,managed:false,hasExamData:false,resetRequired:false});
 assert.equal(decodeOwnerAccounts('unit',{mode:'synthetic-only',accounts:[unitRow135]}).rows[0].version,1);
 const {managedCredential,...legacy}=demoRow135;
 for(const accounts of [[legacy],[{...demoRow135,password_hash:'bad'}],[{...demoRow135,username:un135}],[demoRow135,demoRow135],[{...demoRow135,credentialVersion:-1}]])assert.throws(()=>decodeOwnerAccounts('demo',{mode:'synthetic-only',truncated:false,accounts}));
 assert.throws(()=>decodeOwnerAccounts('unit',{mode:'synthetic-only',accounts:[{...unitRow135,authVersion:0}]}));
 assert.equal(decodeOwnerAccounts('demo',{mode:'synthetic-only',truncated:false,accounts:[{...demoRow135,managedCredential:true}]}).rows[0].managed,true);
});
test('PR135 exact mutation receipts bind username and next version; one-time credentials only for create/reset',()=>{
 assert.deepEqual(decodeOwnerAccountReceipt('demo',{action:'create'},{mode:'synthetic-only',username:dn135,password:pwd135,role:'student',credentialVersion:0}),{username:dn135,password:pwd135,kind:'demo'});
 assert.equal(decodeOwnerAccountReceipt('unit',{action:'create'},{mode:'synthetic-only',account:unitRow135}),null);
 const b={action:'reset-password',username:dn135,expectedVersion:2};
 const r={mode:'synthetic-only',username:dn135,credentialVersion:3,password:pwd135};
 assert.equal(decodeOwnerAccountReceipt('demo',b,r).password,pwd135);
 for(const x of [{...r,credentialVersion:2},{...r,username:'test_hv_'+'b'.repeat(12)},{...r,proof:'bad'},{...r,password:'short'}])assert.throws(()=>decodeOwnerAccountReceipt('demo',b,x));
 assert.equal(decodeOwnerAccountReceipt('unit',{action:'lock',username:un135,expectedVersion:1},{mode:'synthetic-only',username:un135,active:false,authVersion:2}),null);
 assert.throws(()=>decodeOwnerAccountReceipt('demo',{action:'delete',username:dn135,expectedVersion:2},{mode:'synthetic-only',deleted:true,username:dn135,password:pwd135}));
});
test('PR135 transport denies account routes unless opted in, wrong namespace, caller secret, unversioned and overflow mutation',async()=>{
 const off=mock134([]);await assert.rejects(()=>off.send(demo135,init134({action:'list'})));assert.equal(off.calls.length,0);
 const f=mock134([],{accountsEnabled:()=>true});
 for(const [path,body] of [[demo135,{action:'lock',username:dn135}],[unit135,{action:'delete',username:dn135,expectedVersion:2}],[demo135,{action:'create',password:pwd135}],[demo135,{action:'reset-password',username:dn135,expectedVersion:2147483647}],[unit135,{action:'unlock',username:un135,expectedVersion:0}],[demo135,{action:'list',proof:'fake'}]])await assert.rejects(()=>f.send(path,init134(body)));
 assert.equal(f.calls.length,0);
});
test('PR135 actual account client requests proof-bound versioned body and does not retry conflict or uncertain writes',async()=>{
 const body={action:'lock',username:dn135,expectedVersion:2},reply={mode:'synthetic-only',username:dn135,active:false,credentialVersion:3};
 const f=mock134([response134(role133()),response134(proof133),response134(reply),response134(role133())],{accountsEnabled:()=>true});
 const args={kind:'demo',body,getToken:async()=>'mock-token',isCurrent:()=>true,signal:new AbortController().signal,send:f.send};
 assert.equal(decodeOwnerAccountReceipt('demo',body,await requestOwnerAccounts(args)),null);
 assert.deepEqual(f.calls[2].body,{...body,proof:'mock.payload'});
 const conflict=mock134([response134(role133()),response134(proof133),response134({error:'OWNER_OR_ACCOUNT_CONFLICT'},409),response134(role133())],{accountsEnabled:()=>true});
 await assert.rejects(()=>requestOwnerAccounts({...args,send:conflict.send}),/ACCOUNT_CONFLICT/);assert.equal(conflict.calls.length,4);
 const lost=mock134([response134(role133()),response134(proof133),()=>{throw Error('lost');}],{accountsEnabled:()=>true});
 await assert.rejects(()=>requestOwnerAccounts({...args,send:lost.send}));assert.equal(lost.calls.length,3);assert.equal(lost.invalidations(),1);
 await assert.rejects(()=>requestOwnerAccounts({...args,send:lost.send}));assert.equal(lost.calls.length,3);
});
test('PR135 account result never delivered after epoch changes; gate and observer fail before write',async()=>{
 const f=mock134([response134(role133()),response134(proof133),response134({mode:'synthetic-only',username:dn135,password:pwd135,role:'student',credentialVersion:0}),response134(role133('owner',3))],{accountsEnabled:()=>true});
 await assert.rejects(()=>f.send(demo135,init134({action:'create'})));assert.equal(f.invalidations(),1);
 const o=mock134([response134(role133('observer'))],{accountsEnabled:()=>true});await assert.rejects(()=>o.send(unit135,init134({action:'create'})));assert.equal(o.calls.length,1);
 let on=true;const g=mock134([()=>{on=false;return response134(role133());}],{accountsEnabled:()=>on});await assert.rejects(()=>g.send(demo135,init134({action:'list'})));assert.equal(g.calls.length,1);
});
