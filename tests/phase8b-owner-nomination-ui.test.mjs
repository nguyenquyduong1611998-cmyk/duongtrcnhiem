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
 assert.match(app,/ownerNominationEnabled=\{directGoogleAdminEnabled&&!releaseUi&&isOwnerNominationUiEnabled\(\)\}/);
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
 assert.match(help,/const baseUrl=safariHandoffUrl\(/);
 assert.match(help,/const safariUrl=candidate\?baseUrl\+'\?candidate=1':baseUrl;/);
 assert.match(help,/baseUrl!==PREVIEW_SAFARI_URL/);
 assert.doesNotMatch(help,/window\.location\.href|window\.location\.hash|location\.search\s*\+/);
 assert.match(help,/navigator.clipboard.writeText\(safariUrl\)/);
 assert.match(help,/readOnly value=\{safariUrl\}/);
 assert.doesNotMatch(help,/getIdToken|signInWithCustomToken|localStorage|sessionStorage|window\.open|location\.assign|postMessage|fetch\(/);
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
 assert.match(panel,/Phase9QuestionBankImportPanel polished=\{releaseReadsEnabled\(\)\} draftUser=\{session.user\}/);
 assert.match(panel,/Phase10AdminResultsPanel polished=\{releaseReadsEnabled\(\)\} user=\{session.user\}/);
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
 assert.match(owner,/accountsEnabled\(\)&&<Phase11AdminGroup[^>]+><Phase12bOwnerAccountsPanel user=\{session.user\}/);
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

import {ownerRolesEnabled} from '../src/utils/phase12bOwnerAdminTransport.mjs';
import {candidateConsentEnabled,parseCandidatePackage,decodeRoleCreated,decodeRoleStatus,decodeObserverList,decodeRoleMutation,requestOwnerRoles,requestCandidateConsent} from '../src/utils/phase12bOwnerRolesClient.mjs';
const invite136='/api/auth/admin/preview-invite',nom136='/api/auth/admin/preview-owner-nomination',obs136='/api/auth/admin/preview-observers';
const id136='a'.repeat(32),tenure136={ownerUid:'futureOwner',epoch:2,changedAt:900};
const pack136={kind:'invite',id:id136,code:'x'.repeat(43),tenure:tenure136};
const im136='preview-owner-invite-tenure-pilot',nm136='preview-owner-nomination-tenure-pilot',om136='preview-google-observer-management';
const candidate136={host:host133,staging:true,paused:true,flag:'true',rolesFlag:'true',package:pack136,prepare:false,getToken:async()=>'candidate-token',isCurrent:()=>true,signal:new AbortController().signal,clock:()=>1000};
test('PR136 distinct default-off Owner and candidate gates; separate isolated Auth, no transfer or persistent secret',()=>{
 assert.equal(ownerRolesEnabled(host133,true,true,'true','true','true'),true);
 assert.equal(ownerRolesEnabled(host133,true,true,'true','true',undefined),false);
 assert.equal(candidateConsentEnabled(host133,true,true,'true','true'),true);
 for(const a of [[host133,true,true,'true',undefined],[host133,true,false,'true','true'],[host133+'.evil',true,true,'true','true']])assert.equal(candidateConsentEnabled(...a),false);
 const ui=read('src/components/Phase12bOwnerRolesPanel.tsx'),c=read('src/components/Phase12bCandidateConsentPanel.tsx');
 assert.match(ui,/send:context.send/);assert.match(ui,/expectedGrantedAt:x.grantedAt/);
 assert.match(c,/inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver/);assert.match(c,/await signOut\(secondary\)/);
 assert.match(c,/await deleteApp\(app\)/);assert.match(c,/type="checkbox" checked=\{consent\}/);
 assert.doesNotMatch(ui+c,/action:'transfer'|localStorage|sessionStorage|console\.log/);
});
test('PR136 exact tenure package and Owner receipt; no authority, wrong epoch or legacy receipt accepted',()=>{
 const d={mode:im136,authorityGranted:false,inviteId:id136,code:pack136.code,tenure:tenure136,state:'pending',ttlSeconds:1800};
 assert.deepEqual(decodeRoleCreated('invite',d,2,'futureOwner'),pack136);
 const {inviteId,...rest}=d;assert.equal(decodeRoleCreated('nomination',{...rest,mode:nm136,nominationId:id136},2,'futureOwner').kind,'nomination');
 for(const x of [{...d,authorityGranted:true},{...d,tenure:{...tenure136,epoch:3}},{...d,proof:'leak'},{...d,mode:'preview-google-observer-invite'}])assert.throws(()=>decodeRoleCreated('invite',x,2,'futureOwner'));
 assert.deepEqual(parseCandidatePackage(JSON.stringify(pack136)),pack136);
 assert.throws(()=>parseCandidatePackage(JSON.stringify({...pack136,proof:'leak'})));
});
test('PR136 strict observer pagination and revoke receipt; accepted nomination is never a grant',()=>{
 const row={uid:'observerA',role:'observer',active:true,grantedAt:950};
 assert.deepEqual(decodeObserverList({mode:om136,observers:[row],nextAfterUid:null}).rows,[{uid:'observerA',active:true,grantedAt:950}]);
 assert.throws(()=>decodeObserverList({mode:om136,observers:[row,row],nextAfterUid:null}));
 assert.throws(()=>decodeObserverList({mode:om136,observers:[row],nextAfterUid:'observerA'}));
 assert.equal(decodeRoleMutation('observer',{action:'revoke',uid:'observerA',expectedGrantedAt:950},{...row,mode:om136,active:false}),true);
 assert.throws(()=>decodeRoleMutation('observer',{action:'revoke',uid:'observerA',expectedGrantedAt:951},{...row,mode:om136,active:false}));
 const status={mode:nm136,authorityGranted:false,nominationId:id136,state:'accepted',candidateUid:'observerA',expiresAt:1200,acceptedAt:980,expired:false};
 assert.equal(decodeRoleStatus('nomination',id136,status).state,'accepted');
 assert.throws(()=>decodeRoleStatus('nomination',id136,{...status,authorityGranted:true}));
});
test('PR136 Owner transport excludes candidate and transfer actions, malformed approval and disabled roles',async()=>{
 const off=mock134([]);await assert.rejects(()=>off.send(invite136,init134({action:'create',email:'a@example.invalid'})));
 const f=mock134([],{rolesEnabled:()=>true});
 for(const [path,body] of [[nom136,{action:'transfer',nominationId:id136}],[invite136,{action:'accept-locked',inviteId:id136}],[invite136,{action:'approve',inviteId:id136,consent:'bad'}],[obs136,{action:'revoke',uid:'observerA'}],[nom136,{action:'create',email:'not an email'}],[invite136,{action:'status',inviteId:id136,proof:'fake'}]])await assert.rejects(()=>f.send(path,init134(body)));
 assert.equal(f.calls.length,0);assert.equal(off.calls.length,0);
 const a=mock134([response134(role133()),response134(proof133),response134({mode:om136,observers:[],nextAfterUid:null}),response134(role133())],{rolesEnabled:()=>true});
 await requestOwnerRoles({kind:'observer',body:{action:'list',afterUid:''},getToken:async()=>'mock-token',isCurrent:()=>true,signal:new AbortController().signal,send:a.send});
 assert.deepEqual(a.calls.map(x=>x.body.action),['inspect-locked-role','issue-locked-owner-proof','list','inspect-locked-role']);
});
test('PR136 candidate exact locked-only action and no Owner proof; signed consent separate and time bounded',async()=>{
 const calls=[],send=async(path,init)=>{const body=JSON.parse(init.body);calls.push({path,body,token:new Headers(init.headers).get('authorization')});return response134(body.action==='prepare-locked-approval'?{mode:im136,authorityGranted:false,inviteId:id136,consent:'signed.consent',expiresAt:1080}:{mode:im136,authorityGranted:false,inviteId:id136,state:'accepted'});};
 assert.equal((await requestCandidateConsent({...candidate136,send})).state,'accepted');
 assert.equal((await requestCandidateConsent({...candidate136,prepare:true,send})).consent,'signed.consent');
 assert.deepEqual(calls.map(x=>x.body.action),['accept-locked','prepare-locked-approval']);
 assert.ok(calls.every(x=>x.token==='Bearer candidate-token'&&!Object.hasOwn(x.body,'proof')));
 await assert.rejects(()=>requestCandidateConsent({...candidate136,prepare:true,package:{...pack136,kind:'nomination'},send}));
 await assert.rejects(()=>requestCandidateConsent({...candidate136,rolesFlag:undefined,send}));
 assert.equal(calls.length,2);
});
test('PR136 never return stale signed consent or unexpected grant; no automatic candidate retry',async()=>{
 for(const response of [{mode:im136,authorityGranted:true,inviteId:id136,state:'accepted'},{mode:im136,authorityGranted:false,inviteId:id136,consent:'signed.consent',expiresAt:1000}]){
  let calls=0;await assert.rejects(()=>requestCandidateConsent({...candidate136,prepare:!!response.consent,send:async()=>{calls++;return response134(response);}}));assert.equal(calls,1);
 }
 let current=true;await assert.rejects(()=>requestCandidateConsent({...candidate136,isCurrent:()=>current,send:async()=>{current=false;return response134({mode:im136,authorityGranted:false,inviteId:id136,state:'accepted'});}}));
});

import {ownerTransferEnabled} from '../src/utils/phase12bOwnerAdminTransport.mjs';
import {validTransferBody,decodeTransferIntent,decodeTransferReceipt,transferBody,requestTransferPreparation,dispatchPreparedTransfer} from '../src/utils/phase12bOwnerTransferClient.mjs';
const prep137={action:'prepare-transfer',nominationId:'a'.repeat(32),operationId:'b'.repeat(32)};
const reply137={mode:'preview-owner-nomination-tenure-pilot',authorityGranted:false,receiptRecorded:false,nominationId:prep137.nominationId,operationId:prep137.operationId,candidateUid:'candidate137',ownerUid:'owner137',authorityEpoch:2,changedAt:900,acceptedAt:980,expiresAt:1100,reservationReady:true};
const intent137=decodeTransferIntent(reply137,prep137,2,'owner137',1000);
const commit137=transferBody(intent137,'TRANSFER_OWNER',1000);
const receipt137={mode:reply137.mode,authorityGranted:false,receiptRecorded:true,checkpointUpdateRequired:true,nominationId:prep137.nominationId,operationId:prep137.operationId,authorityEpoch:3};
test('PR137 explicit transfer gate, isolated Owner panel and no browser checkpoint mutation',()=>{
 assert.equal(ownerTransferEnabled(host133,true,true,'true','true','true','true'),true);
 for(const a of [[host133,true,true,'true','true','true',undefined],[host133,true,true,'true','true',undefined,'true'],[host133,true,false,'true','true','true','true'],[host133+'.evil',true,true,'true','true','true','true']])assert.equal(ownerTransferEnabled(...a),false);
 const panel=read('src/components/Phase12bOwnerTransferPanel.tsx'),parent=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(parent,/transferEnabled\(\)&&<Phase11AdminGroup[^>]+><Phase12bOwnerTransferPanel/);
 assert.match(panel,/sent.current=true;await dispatchPreparedTransfer/);assert.match(panel,/window.confirm/);
 assert.doesNotMatch(panel,/localStorage|sessionStorage|console\.log|PHASE8B_OWNER_CUTOVER_CHECKPOINT|PHASE8B_OWNER_TRANSFER_RESERVATION/);
});
test('PR137 exact intent and receipt contracts; no authority, stale tenure or foreign operation',()=>{
 assert.equal(validTransferBody(prep137),true);assert.equal(validTransferBody(commit137),true);
 assert.deepEqual(decodeTransferReceipt(receipt137,commit137,2),{operationId:prep137.operationId,nominationId:prep137.nominationId,authorityEpoch:3});
 for(const d of [{...reply137,authorityGranted:true},{...reply137,receiptRecorded:true},{...reply137,authorityEpoch:3},{...reply137,ownerUid:'other'},{...reply137,expiresAt:1000},{...reply137,proof:'secret'},{...reply137,operationId:'c'.repeat(32)}])assert.throws(()=>decodeTransferIntent(d,prep137,2,'owner137',1000));
 for(const d of [{...receipt137,authorityGranted:true},{...receipt137,checkpointUpdateRequired:false},{...receipt137,authorityEpoch:2},{...receipt137,operationId:'c'.repeat(32)}])assert.throws(()=>decodeTransferReceipt(d,commit137,2));
 assert.throws(()=>transferBody({...intent137,reservationReady:false},'TRANSFER_OWNER',1000));
 assert.throws(()=>transferBody(intent137,'YES',1000));assert.throws(()=>transferBody(intent137,'TRANSFER_OWNER',1100));
});
test('PR137 transport denies transfer without independent UI gate or exact fields',async()=>{
 const f=mock134([],{rolesEnabled:()=>true});await assert.rejects(()=>f.send(nom136,init134(prep137)));await assert.rejects(()=>f.send(nom136,init134(commit137)));assert.equal(f.calls.length,0);
 const t=mock134([],{rolesEnabled:()=>true,transferEnabled:()=>true});
 for(const body of [{...commit137,confirmation:'YES'},{...commit137,proof:'fake'},{...commit137,checkpoint:'injected'},{...prep137,consent:'bad'},{...commit137,candidateUid:'student_abc'}])await assert.rejects(()=>t.send(nom136,init134(body)));
 assert.equal(t.calls.length,0);
});
test('PR137 preparation retains final role check and does not close session or dispatch commit',async()=>{
 const f=mock134([response134(role133()),response134(proof133),response134(reply137),response134(role133())],{rolesEnabled:()=>true,transferEnabled:()=>true});
 const d=await requestTransferPreparation({body:prep137,getToken:async()=>'mock-token',isCurrent:()=>true,signal:new AbortController().signal,send:f.send});
 assert.equal(decodeTransferIntent(d,prep137,2,'owner137',1000).reservationReady,true);
 assert.deepEqual(f.calls.map(x=>x.body.action),['inspect-locked-role','issue-locked-owner-proof','prepare-transfer','inspect-locked-role']);assert.equal(f.invalidations(),0);
});
test('PR137 successful transfer closes old session without probing old epoch; receipt only, no repeat',async()=>{
 const outcomes=[],f=mock134([response134(role133()),response134(proof133),response134(receipt137)],{rolesEnabled:()=>true,transferEnabled:()=>true,onTransferOutcome:x=>outcomes.push(x)});
 const args={body:commit137,getToken:async()=>'mock-token',isCurrent:()=>true,signal:new AbortController().signal,send:f.send};
 await dispatchPreparedTransfer(args);
 assert.deepEqual(f.calls.map(x=>x.body.action),['inspect-locked-role','issue-locked-owner-proof','transfer']);
 assert.equal(f.invalidations(),1);assert.deepEqual(outcomes,[{status:'recorded',operationId:prep137.operationId,nominationId:prep137.nominationId,authorityEpoch:3}]);
 await assert.rejects(()=>dispatchPreparedTransfer(args));assert.equal(f.calls.length,3);
});
test('PR137 lost, invalid or denied transfer reply closes session and never retries',async()=>{
 for(const result of [()=>{throw Error('lost');},response134({...receipt137,authorityGranted:true}),response134({error:'ADMIN_AUTH_REQUIRED'},403)]){
  const outcomes=[],f=mock134([response134(role133()),response134(proof133),result],{rolesEnabled:()=>true,transferEnabled:()=>true,onTransferOutcome:x=>outcomes.push(x)});
  await assert.rejects(()=>f.send(nom136,init134(commit137)));assert.equal(f.invalidations(),1);assert.equal(f.calls.length,3);
  assert.deepEqual(outcomes,[{status:'unconfirmed',operationId:prep137.operationId,nominationId:prep137.nominationId}]);
  await assert.rejects(()=>f.send(nom136,init134(commit137)));assert.equal(f.calls.length,3);
 }
});

test('release existing Owner report reads require explicit release admission and fresh proof',async()=>{
 const bodies=[{action:'results-page',cursor:null},{action:'results-range',from:1000,to:1001},{action:'publication-page',cursor:null},{action:'publication-get',publicationId:'p9_exam_'+'a'.repeat(32)+':1'}];
 for(const body of bodies){
  const off=mock134([]);await assert.rejects(()=>off.send(exam134,init134(body)),/OWNER_ROUTE_DENIED/);assert.equal(off.calls.length,0);
  const on=mock134([role133(),proof133,{ok:true},role133()].map(x=>response134(x)),{releaseReadsEnabled:()=>true});
  const reply=await on.send(exam134,init134(body));assert.equal(reply.status,200);
  assert.deepEqual(on.calls.map(x=>x.body.action),['inspect-locked-role','issue-locked-owner-proof',body.action,'inspect-locked-role']);
  assert.deepEqual(on.calls[2].body,{...body,proof:'mock.payload'});
  const denied=mock134([response134(role133('observer'))],{releaseReadsEnabled:()=>true});
  await assert.rejects(()=>denied.send(exam134,init134(body)));assert.equal(denied.calls.length,1);
  const stale=mock134([response134(role133()),response134(proof133),response134({ok:true}),response134(role133('owner',3))],{releaseReadsEnabled:()=>true});
  await assert.rejects(()=>stale.send(exam134,init134(body)));assert.equal(stale.invalidations(),1);
 }
 const panel=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(panel,/const releaseReadsEnabled=\(\)=>isCanonicalReleaseUiHost\(config\(\).host\)/);
 for(const flag of ['VITE_PHASE12C_ADMIN_HISTORY_UI','VITE_PHASE12C_ADMIN_RANGE_UI','VITE_PHASE12C_PUBLICATION_HISTORY_UI','VITE_PHASE12C_PUBLICATION_LOOKUP_UI'])assert.ok(panel.includes('releaseReadsEnabled()&&ui(import.meta.env.'+flag+')'));
});


test('PR163 tolerates bounded slow client clock without accepting expired or implausibly future proof',async()=>{
 for(const expiresAt of [1121,1125,1130]){
  const proof={...proof133,expiresAt};
  const f=mock133([role133(),proof,empty133,role133()]);
  assert.equal((await f.run()).role,'owner');assert.equal(f.calls.length,4);
  const a=mock134([role133(),proof,{accounts:[]},role133()].map(x=>response134(x)));
  assert.deepEqual(await (await a.send(bank134,init134({action:'load'}))).json(),{accounts:[]});
  assert.equal(a.calls.length,4);assert.equal(a.invalidations(),0);
 }
 for(const expiresAt of [999,1000,1131,1300]){
  const f=mock133([role133(),{...proof133,expiresAt}]);
  await assert.rejects(f.run);assert.equal(f.calls.length,2);
  const a=mock134([response134(role133()),response134({...proof133,expiresAt})]);
  await assert.rejects(()=>a.send(bank134,init134({action:'save'})));
  assert.equal(a.calls.length,2);assert.equal(a.invalidations(),1);
 }
});
test('PR163 slow response crossing local proof expiry still blocks dispatch or delivery',async()=>{
 let t=1000;
 const f=mock134([response134(role133()),response134({...proof133,expiresAt:1005}),()=>{t=1006;return response134({version:1});},response134(role133())],{clock:()=>t});
 await assert.rejects(()=>f.send(bank134,init134({action:'save'})));
 assert.equal(f.calls.filter(x=>x.body.action==='save').length,1);assert.equal(f.invalidations(),1);
 await assert.rejects(()=>f.send(bank134,init134({action:'save'})));
 assert.equal(f.calls.filter(x=>x.body.action==='save').length,1);
 assert.match(read('src/components/Phase12bOwnerAdminPanel.tsx'),/proofTimeout=window\.setTimeout\(\(\)=>r\.abort\.abort\(\),30000\)/);
 const sessionPanel=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(sessionPanel,/maxAge=release\?86400000:240000/);
 assert.match(sessionPanel,/expires=authAt\+maxAge/);
});

import {readOwnerAdminEntry} from '../src/utils/phase12bOwnerWorkspace.mjs';
test('PR164 lean Admin entry only inspects verified locked role; no proof or bank dependency',async()=>{
 const calls=[];
 const options={host:host133,staging:true,paused:true,flag:'true',getToken:async()=>'mock-token',isCurrent:()=>true,
  send:async(path,init)=>{calls.push({path,body:JSON.parse(init.body)});return response134(role133());}};
 assert.deepEqual(await readOwnerAdminEntry(options),{role:'owner',epoch:2});
 assert.deepEqual(calls,[{path:'/api/auth/admin/preview-role',body:{action:'inspect-locked-role'}}]);
 const panel=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(panel,/releaseReadsEnabled\(\)\?readOwnerAdminEntry:readOwnerWorkspace/);
 assert.match(panel,/createOwnerAdminTransport\(/);
 assert.match(panel,/Mã bước: '\+stage/);
});
test('PR164 Admin entry refuses Observer, unlocked, stale, non-JSON or denied response and changed session',async()=>{
 const opts={host:host133,staging:true,paused:true,flag:'true',getToken:async()=>'mock-token',isCurrent:()=>true};
 for(const response of [()=>response134(role133('observer')),()=>response134({...role133(),cutoverLocked:false}),()=>response134({...role133(),authorityGranted:true}),()=>response134(role133('owner',0)),()=>response134({error:'ADMIN_AUTH_REQUIRED'},403),()=>new Response('<html>access</html>')]){
  await assert.rejects(()=>readOwnerAdminEntry({...opts,send:async()=>response()}));
 }
 let current=true;await assert.rejects(()=>readOwnerAdminEntry({...opts,isCurrent:()=>current,send:async()=>{current=false;return response134(role133());}}));
 await assert.rejects(()=>readOwnerAdminEntry({...opts,flag:'false',send:async()=>{assert.fail('disabled entry must not dispatch');}}));
});

test('Production management renders verification only within active Owner session; separate candidate link',()=>{
 const login=read('src/components/LoginScreen.tsx'),workspace=read('src/components/Phase12bOwnerWorkspace.tsx'),admin=read('src/components/Phase12bOwnerAdminPanel.tsx');
 assert.match(login,/releaseManagement=ownerWorkspace&&typeof window!==/);
 assert.match(login,/managementView=releaseManagement&&candidateOnly/);
 assert.match(login,/\{ownerWorkspace&&<Phase12bOwnerWorkspace/);
 assert.doesNotMatch(login,/setManagementOpen|Đăng nhập quản trị viên/);
 assert.match(workspace,/if\(release\)return candidateOnly\?<Phase12bCandidateConsentPanel disabled=\{disabled\}\/>:<Phase12bOwnerAdminPanel disabled=\{disabled\} ownerPresentation=\{ownerPresentation\} onStartGoogle=\{onStartGoogle\}\/>;/);
 assert.doesNotMatch(workspace,/<details/);
 assert.match(admin,/\{session&&session.context.isCurrent\(\)&&<OwnerPanelContext.Provider/);
 assert.ok(admin.indexOf('aria-label="Xác minh Owner / Observer"')>admin.indexOf('const adminContent='));
 assert.match(admin,/const adminContent=session&&session.context.isCurrent\(\)/);
 assert.match(admin,/if\(session&&session.context.isCurrent\(\)\)return createPortal/);
 assert.match(admin,/if\(release\)\{[\s\S]*?<ReleaseOwnerShell[\s\S]*?Đăng nhập Google Admin/);
 assert.match(admin,/signInWithPopup\(r.secondary,provider\)/);
 assert.match(admin,/createOwnerAdminTransport\(/);
 assert.match(admin,/\?candidate=1/);
 assert.match(admin,/<Phase11AdminWorkspace enabled=\{releaseReadsEnabled\(\)\} official=\{releaseReadsEnabled\(\)\}>/);
});


test('canonical directory read failure never reveals unverified data, but retains shell after new matching role',async()=>{
 const flags={accountsEnabled:()=>true,releaseReadsEnabled:()=>true};
 const init=init134({action:'list'});
 for(const failure of [response134({error:'D1_DIRECTORY_FAILED'},503),response134({error:'ADMIN_AUTH_REQUIRED'},403),()=>{throw Error('network');}]){
  const f=mock134([response134(role133()),response134(proof133),failure,response134(role133()),response134(role133()),response134(proof133),response134({mode:'synthetic-only',accounts:[],truncated:false}),response134(role133())],flags);
  await assert.rejects(()=>f.send(demo135,init),/OWNER_LIST_RETRY_DIRECTORY/);assert.equal(f.invalidations(),0);assert.equal(f.calls.filter(x=>x.body.action==='list').length,1);
  assert.deepEqual(await (await f.send(demo135,init)).json(),{mode:'synthetic-only',accounts:[],truncated:false});assert.equal(f.calls.filter(x=>x.body.action==='list').length,2);
 }
 const proofFail=mock134([response134(role133()),response134({error:'ADMIN_AUTH_REQUIRED'},403),response134(role133())],flags);
 await assert.rejects(()=>proofFail.send(demo135,init),/OWNER_LIST_RETRY_PROOF/);assert.equal(proofFail.invalidations(),0);assert.equal(proofFail.calls.filter(x=>x.body.action==='list').length,0);
 for(const role of [role133('observer'),role133('owner',3)]){
  const revoked=mock134([response134(role133()),response134(proof133),response134({error:'ADMIN_AUTH_REQUIRED'},403),response134(role)],flags);
  await assert.rejects(()=>revoked.send(demo135,init));assert.equal(revoked.invalidations(),1);await assert.rejects(()=>revoked.send(demo135,init));assert.equal(revoked.calls.length,4);
 }
 const write=mock134([response134(role133()),response134(proof133),response134({error:'D1_DIRECTORY_FAILED'},503)],flags);
 await assert.rejects(()=>write.send(demo135,init134({action:'lock',username:dn135,expectedVersion:2})));assert.equal(write.invalidations(),1);assert.equal(write.calls.length,3);
 const preview=mock134([response134(role133()),response134(proof133),response134({error:'D1_DIRECTORY_FAILED'},503)],{accountsEnabled:()=>true});
 await assert.rejects(()=>preview.send(demo135,init));assert.equal(preview.invalidations(),1);assert.equal(preview.calls.length,3);
});
