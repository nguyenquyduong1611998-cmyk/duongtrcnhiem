import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase11AdminUiEnabled} from '../src/utils/phase11AdminUi.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const read=p=>readFileSync(p,'utf8');
test('Admin polish requires both independent flags, exact Preview and staging',()=>{
 assert.equal(isPhase11AdminUiEnabled(host,'true','true',true),true);
 for(const a of [[host,'false','true',true],[host,'true',undefined,true],[host,'true','false',true],[host,'true','TRUE',true],[host,'true','true',false],[host+'.evil','true','true',true],['feature-phase11c-admin-ui.duongtrcnhiem-test.pages.dev','true','true',true]])assert.equal(isPhase11AdminUiEnabled(...a),false);
});
test('all eight original Admin panel guards, props and actions exactly preserved (normalized PR106 snapshot)',()=>{
 const app=read('src/App.tsx'),a="{activeTab === 'admin' && currentUser.role === 'admin' && directGoogleAdminEnabled";
 const chunk=app.slice(app.indexOf(a),app.indexOf('                    </>',app.indexOf(a)));
 const norm=s=>s.replace(/<\/?Phase11AdminWorkspace[^>]*>/g,'').replace(/<\/?Phase11AdminGroup[^>]*>/g,'').replace(/ polished=\{phase11AdminUi\}/g,'').replace(/\s+/g,'');
 assert.equal(norm(chunk),"{activeTab==='admin'&&currentUser.role==='admin'&&directGoogleAdminEnabled&&adminAccessAllowed&&firebaseUser&&firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID&&isGoogleInviteUiEnabled()&&(<Phase8bOwnerInvitePanelkey={firebaseUser.uid}user={firebaseUser}/>)}{activeTab==='admin'&&currentUser.role==='admin'&&directGoogleAdminEnabled&&adminAccessAllowed&&firebaseUser&&firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID&&isObserverManagementUiEnabled()&&(<Phase8bObserverManagementPanelkey={firebaseUser.uid}user={firebaseUser}/>)}{activeTab==='admin'&&currentUser.role==='admin'&&directGoogleAdminEnabled&&adminAccessAllowed&&firebaseUser&&firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID&&isOwnerNominationUiEnabled()&&(<Phase8bOwnerNominationPanelkey={firebaseUser.uid}user={firebaseUser}/>)}{activeTab==='admin'&&currentUser.role==='admin'&&adminAccessAllowed&&firebaseUser&&isPhase6AdminResultsUiEnabled(typeofwindow!=='undefined'?window.location.hostname:'',import.meta.env.VITE_PHASE6_ADMIN_RESULTS_UI,)&&(<Phase6ResultsPanelkey={firebaseUser.uid}role=\"admin\"user={firebaseUser}/>)}{activeTab==='admin'&&currentUser.role==='admin'&&adminAccessAllowed&&firebaseUser&&firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID&&isPhase7PreviewPreflightUiEnabled(typeofwindow!=='undefined'?window.location.hostname:'',import.meta.env.VITE_PHASE7_PREVIEW_PREFLIGHT_UI,)&&(<Phase7PreviewPreflightPaneluser={firebaseUser}/>)}{activeTab==='admin'&&currentUser.role==='admin'&&legacyFirestorePaused&&adminAccessAllowed&&firebaseUser&&firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID&&isPhase10AdminResultsUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE10_ADMIN_RESULTS_UI,IS_FIREBASE_STAGING)&&<Phase10AdminResultsPanelkey={firebaseUser.uid}user={firebaseUser}historyPageEnabled={isPhase10AdminResultsUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_ADMIN_HISTORY_UI,IS_FIREBASE_STAGING)}rangeReportEnabled={isPhase10AdminResultsUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_ADMIN_RANGE_UI,IS_FIREBASE_STAGING)}/>}{activeTab==='admin'&&currentUser.role==='admin'&&legacyFirestorePaused&&adminAccessAllowed&&firebaseUser&&firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID&&isPhase9ImportPreviewEnabled(typeofwindow!=='undefined'?window.location.hostname:'',import.meta.env.VITE_PHASE9_QUESTION_BANK_IMPORT_UI,IS_FIREBASE_STAGING,)&&(<Phase9QuestionBankImportPanelkey={firebaseUser.uid}draftUser={isPhase9DraftUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_QUESTION_BANK_DRAFT_UI,IS_FIREBASE_STAGING)?firebaseUser:undefined}examPreviewEnabled={isPhase9ExamPreviewEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_EXAM_PREVIEW_UI,IS_FIREBASE_STAGING)}examDraftEnabled={isPhase9ExamDraftUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_EXAM_DRAFT_UI,IS_FIREBASE_STAGING)}examManageEnabled={isPhase9ExamManageUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_EXAM_MANAGE_UI,IS_FIREBASE_STAGING)}examPublicationEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_EXAM_PUBLICATION_UI,IS_FIREBASE_STAGING)}examPolicyEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE10_EXAM_POLICY_UI,IS_FIREBASE_STAGING)}examPublicationHistoryEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_PUBLICATION_HISTORY_UI,IS_FIREBASE_STAGING)}examPublicationLookupEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_PUBLICATION_LOOKUP_UI,IS_FIREBASE_STAGING)}/>)}{activeTab==='admin'&&currentUser.role==='admin'&&adminAccessAllowed&&firebaseUser&&isPhase6AdminDraftsUiEnabled(typeofwindow!=='undefined'?window.location.hostname:'',import.meta.env.VITE_PHASE6_ADMIN_DRAFTS_UI,)&&(<Phase6AdminDraftsPaneluser={firebaseUser}canPublish={import.meta.env.VITE_PHASE6_ADMIN_PUBLISH_UI==='true'}/>)}");
 assert.match(app,/&&activeTab==='admin'&&currentUser\?\.role==='admin'&&adminAccessAllowed&&legacyFirestorePaused/);
 assert.match(app,/onOpenTools=\{\(\)=>setShowCloudModal\(true\)\}/);
 assert.match(app,/<CloudStorageModal\s+polished=\{phase11AdminUi\}/);
});
test('disclosures preserve a single mounted child tree, no new request or persistence',()=>{
 const s=read('src/components/Phase11AdminWorkspace.tsx');
 assert.match(s,/if\(!enabled\)return <>\{children\}<\/>/);
 assert.match(s,/<details open=\{open\} onToggle=\{e=>setOpen\(e.currentTarget.open\)\}/);
 assert.match(s,/<div className="td3-admin-content">\{children\}<\/div>/);
 assert.match(s,/React\.Children\.toArray\(children\)\.sort/);
 assert.doesNotMatch(s,/\b(?:fetch|localStorage|sessionStorage|indexedDB|firebase)\b/);
 assert.doesNotMatch(s,/open\s*&&\s*children/);
 const bank=read('src/components/Phase9QuestionBankImportPanel.tsx');
 assert.equal((bank.match(/<Phase9ExamDraftPanel\b/g)||[]).length,1);
 assert.equal((bank.match(/<Phase9ExamPreviewPanel\b/g)||[]).length,1);
 assert.match(bank,/key=\{version\} questions=\{questions\} version=\{version\}/);
 assert.match(bank,/draftUser&&examPreviewEnabled&&examDraftEnabled&&auth.currentUser===draftUser/);
});
test('mobile and desktop report projections share a single filtered page; export unchanged',()=>{
 const s=read('src/components/Phase10AdminResultsPanel.tsx');
 assert.match(s,/const reportPageRows=rows.slice\(page\*20,page\*20\+20\)/);
 assert.match(s,/const pageRows=history\?\.rows\?\?reportPageRows/);
 assert.equal((s.match(/pageRows\.map\(r=>/g)||[]).length,2);
 assert.match(s,/makeAdminResultsCsv\(rows\)/);
 assert.match(s,/summarizeAdminResults\(rows\)/);
 assert.match(s,/auth\.currentUser!==user/);
 assert.match(s,/window\.confirm\('Xuất /);
 const css=read('src/index.css');
 for(const x of ['.td3-admin-result-cards{display:none}', '.td3-admin-table{display:none}', '.td3-admin-result-cards{display:grid', '.td3-admin-modal','prefers-reduced-motion:reduce'])assert.ok(css.includes(x),x);
});
