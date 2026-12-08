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
