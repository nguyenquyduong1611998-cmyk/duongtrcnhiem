// @ts-expect-error Bun runtime test imports aren't in browser TS declarations.
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {isLegacyFirestorePaused as paused,requireLegacyFirestoreEnabled as requireEnabled,hasPausedPreviewAdminSession as admin,runLegacyFirestoreConnectionProbe as probe} from '../src/utils/phase8bLegacyFirestorePause';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
test('exact staging Preview and exact build opt-in; default OFF',()=>{
  expect(paused(true,host,'true')).toBe(true);
  for(const flag of [undefined,null,false,true,'false','TRUE',' true','true '])expect(paused(true,host,flag)).toBe(false);
  for(const other of ['','localhost','duongtrcnhiem-test.pages.dev','other.duongtrcnhiem-test.pages.dev',host+'.evil.invalid',host.toUpperCase()])expect(paused(true,other,'true')).toBe(false);
  expect(paused(false,host,'true')).toBe(false);
  expect(()=>requireEnabled(true)).toThrow();
  expect(()=>requireEnabled(false)).not.toThrow();
});
test('only matching verified current Owner session opens paused D1 shell',()=>{
  const root='syntheticBootstrap',other='syntheticOther';
  expect(admin('admin',true,root,root,root,root,true)).toBe(true);
  expect(admin('admin',true,root,root,root,null,true)).toBe(false);
  expect(admin('admin',true,root,root,root,other,true)).toBe(false);
  expect(admin('admin',true,root,other,root,root,true)).toBe(false);
  expect(admin('admin',true,root,root,other,root,true)).toBe(false);
  expect(admin('admin',true,root,root,root,root,false)).toBe(false);
  expect(admin('admin',false,root,root,root,root,true)).toBe(false);
  expect(admin('student',true,root,root,root,root,true)).toBe(false);
  expect(admin('admin',true,'','','','',true)).toBe(false);
});
const app=readFileSync('src/App.tsx','utf8'),sync=readFileSync('src/utils/firebaseSync.ts','utf8');
test('source: paused build does not start legacy registry lookup, subscriptions, merge or queue',()=>{
  expect(app).toContain('isAdmin = legacyFirestorePaused ? false : await checkIsCloudAdmin(user)');
  expect(app).toContain('if (legacyFirestorePaused || cloudState.connected)');
  expect(app).toContain('if (legacyFirestorePaused || !cloudState.authReady || !cloudState.connected || !firebaseUser)');
  expect(app).toContain('if(legacyFirestorePaused)return Promise.resolve()');
  expect(app).toContain('isCloudAdmin:!legacyFirestorePaused');
  expect(app).toContain('await verifyDirectGoogleAdmin(user, BOOTSTRAPPED_ADMIN_UID');
  expect(app).toContain('readPhase6AdminSummary');
  expect(sync).toContain('if(isLegacyFirestorePausedNow(IS_FIREBASE_STAGING))return false;');
  for(const name of ['testStagingAdminWrite','createStagingTestTopic','readStagingTestTopic','deleteStagingTestTopic','createStagingAccountProbe','readStagingAccountProbe','deleteStagingAccountProbe','subscribeToPublicUnitData','subscribeToCloudData','syncAccountsToFirestore','syncSingleTopicToFirestore','syncTopicsToFirestore','saveSingleAttemptToFirestore','syncAttemptsDiffToFirestore','mergeAndSyncOnConnect','pushAllLocalDataToFirestore']){
    const part=sync.split('function '+name+'(')[1].split('export ')[0];
    expect(part.indexOf('assertLegacySyncEnabled();')).toBeGreaterThan(0);
    const sdk=part.search(/\b(?:getDoc|getDocs|onSnapshot|setDoc|updateDoc|deleteDoc|writeBatch)\(/);
    if(sdk>=0)expect(part.indexOf('assertLegacySyncEnabled();')).toBeLessThan(sdk);
  }
});
test('source: legacy views and probes hidden, D1 panels and own DEMO probe remain',()=>{
  for(const tab of ['topics','history','honor','admin'])expect(app).toContain("!legacyFirestorePaused && activeTab === '"+tab+"'");
  for(const prop of ['onTestWrite','onCreateTestTopic','onReadTestTopic','onDeleteTestTopic','onCreateTestAccount','onReadTestAccount','onDeleteTestAccount'])expect(app).toContain(prop+'={!legacyFirestorePaused && IS_FIREBASE_STAGING');
  for(const name of ['handleUpdateAccounts','handleUpdateTopics','handleUpdateAttempts','handleCompleteAttempt','handleSyncCloudNow']){
    const part=app.slice(app.indexOf('const '+name+' ='));
    expect(part.slice(0,200)).toContain('if(legacyFirestorePaused)return;');
  }
  expect(app).toContain('onListPreviewDemoAccounts={directGoogleAdminEnabled && adminAccessAllowed');
  expect(app).toContain('onProvisionDemoStudent={IS_FIREBASE_STAGING && (legacyFirestorePaused ? adminAccessAllowed : cloudState.isCloudAdmin)');
  expect(app).toContain('onDeleteDemoStudent={IS_FIREBASE_STAGING && (legacyFirestorePaused ? adminAccessAllowed : cloudState.isCloudAdmin)');
  expect(app).toContain('<Phase6StudentExamPanel key={firebaseUser.uid}');
  expect(app).toContain('<Phase6ResultsPanel key={firebaseUser.uid} role="student"');
  expect(app).toContain('<Phase6ResultsPanel key={firebaseUser.uid} role="admin"');
  expect(app).toContain('<Phase8bOwnerNominationPanel key={firebaseUser.uid}');
  expect(app).toContain('onReadDemoResultProbe={IS_FIREBASE_STAGING');
  const modal=readFileSync('src/components/CloudStorageModal.tsx','utf8');
  expect(modal).toContain('Đã xác thực Firebase (không đồng bộ Firestore)');
  expect(modal).toContain('disabled={legacyFirestorePaused || cloud.syncing || disableBulkSync}');
});

test('PR61: paused Preview never invokes the startup read callback; OFF retains it',async()=>{
  let reads=0,reports=0;
  const read=async()=>{reads++;return {};};
  const report=()=>{reports++;};
  await probe(paused(true,host,'true'),read,report);
  expect(reads).toBe(0);
  expect(reports).toBe(0);
  for(const [staging,hostname,flag] of [
    [true,host,undefined],[true,host,'false'],[true,host,'TRUE'],
    [true,'duongtrcnhiem-test.pages.dev','true'],[false,host,'true'],
  ] as const){
    await probe(paused(staging,hostname,flag),read,report);
  }
  expect(reads).toBe(5);
  expect(reports).toBe(0);
});
test('PR61: preserve old offline reporting only when a connection check is allowed',async()=>{
  let reads=0,reports=0;
  const offline=async()=>{reads++;throw Error('the client is offline');};
  const report=()=>{reports++;};
  await probe(true,offline,report);
  expect(reads).toBe(0);
  expect(reports).toBe(0);
  await probe(false,offline,report);
  expect(reads).toBe(1);
  expect(reports).toBe(1);
  await probe(false,async()=>{throw Error('permission-denied');},report);
  expect(reports).toBe(1);
});
test('PR61 source: startup and explicit connection checks share the existing pause policy',()=>{
  const firebase=readFileSync('src/firebase.ts','utf8');
  const start=firebase.indexOf('export async function testConnection()');
  const end=firebase.indexOf('export async function signInWithGoogleCloud()',start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const body=firebase.slice(start,end);
  expect(body).toMatch(/await runLegacyFirestoreConnectionProbe\(\s*isLegacyFirestorePausedNow\(IS_FIREBASE_STAGING\),\s*\(\) => getDocFromServer\(doc\(db, 'test', 'connection'\)\)/);
  expect(body).toMatch(/if \(!isLegacyFirestorePausedNow\(IS_FIREBASE_STAGING\)\) \{\s*void testConnection\(\);\s*\}/);
  expect((firebase.match(/\bgetDocFromServer\(/g)||[]).length).toBe(1);
  expect((firebase.match(/\bvoid testConnection\(\)/g)||[]).length).toBe(1);
  expect(firebase).toContain('export const auth = getAuth(app);');
  expect(firebase).toContain('await signInWithPopup(auth, googleProvider)');
  expect(firebase).toContain('return signOut(auth)');
});
