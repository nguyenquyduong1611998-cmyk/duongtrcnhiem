// @ts-expect-error Bun runtime test imports aren't in browser TS declarations.
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {UserAccount} from '../src/types';
import {selectPreviewSession as select,legacyPasswordBlocked} from '../src/utils/phase8aPreviewSession';
const uid='student_'+'a'.repeat(32),adminUid='synthetic-admin';
const demo:UserAccount={id:uid,username:'test_hv_'+'a'.repeat(12),role:'student',active:true,password:'',
  fullName:'Synthetic',defaultUnit:'Synthetic',createdAt:'2026-01-01',updatedAt:'2026-01-01'};
const legacy:UserAccount={...demo,id:'local-student',username:'legacy-student'};
const admin:UserAccount={...legacy,id:'local-admin',username:'admin',role:'admin'};
test('strict Preview denies legacy students and cached Admin without server verified memory',()=>{
  expect(select(legacy,true,true,true,null,null,adminUid,null)).toBeNull();
  expect(select(legacy,true,true,true,uid,uid,adminUid,null)).toBeNull();
  expect(select(admin,true,true,true,null,null,adminUid,null)).toBeNull();
  expect(select(admin,true,true,true,adminUid,adminUid,adminUid,null)).toBeNull();
  expect(select(admin,true,true,false,adminUid,adminUid,adminUid,adminUid)).toBeNull();
  expect(select(admin,true,true,true,adminUid,uid,adminUid,adminUid)).toBeNull();
  expect(select(admin,true,true,true,uid,adminUid,adminUid,adminUid)).toBeNull();
  expect(select(admin,true,true,true,adminUid,adminUid,adminUid,adminUid)).toEqual(admin);
  expect(select({...admin,username:'other'},true,true,true,adminUid,adminUid,adminUid,adminUid)).toBeNull();
  expect(select({...admin,active:false},true,true,true,adminUid,adminUid,adminUid,adminUid)).toBeNull();
});
test('DEMO requires current matching Auth; forged local role and bad IDs denied',()=>{
  expect(select(demo,true,true,true,uid,uid,adminUid,null)).toEqual(demo);
  expect(select(demo,true,true,false,uid,uid,adminUid,null)).toBeNull();
  expect(select(demo,true,true,true,uid,null,adminUid,null)).toBeNull();
  expect(select(demo,true,true,true,adminUid,adminUid,adminUid,adminUid)).toBeNull();
  expect(select({...demo,role:'admin'},true,true,true,adminUid,adminUid,adminUid,adminUid)).toBeNull();
});
test('legacy outside strict Preview intentionally unchanged',()=>{
  expect(legacyPasswordBlocked(true)).toBe(true);
  expect(legacyPasswordBlocked(false)).toBe(false);
  expect(select(legacy,false,false,true,null,null,adminUid,null)).toEqual(legacy);
  expect(select(admin,false,true,true,null,null,adminUid,null)).toEqual(admin);
});
test('integration denies legacy passwords before lookup, stores Admin verification only in memory, clears on signout',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const handler=app.slice(app.indexOf('const handleLogin ='),app.indexOf('const handleLogout ='));
  expect(handler.indexOf('legacyPasswordBlocked(directGoogleAdminEnabled)')).toBeGreaterThan(handler.indexOf('loginWithStagingUsername('));
  expect(handler.indexOf('legacyPasswordBlocked(directGoogleAdminEnabled)')).toBeLessThan(handler.indexOf('const matched ='));
  expect(app).toContain('const [verifiedAdminUid, setVerifiedAdminUid] = useState<string | null>(null)');
  expect(app).toContain('BOOTSTRAPPED_ADMIN_UID, verifiedAdminUid,');
  expect(app).toContain('if (user?.uid !== BOOTSTRAPPED_ADMIN_UID) setVerifiedAdminUid(null)');
  expect(app).toContain('const handleLogout = () => {\n    setVerifiedAdminUid(null);');
  expect(app).toContain('const handleDisconnectCloud = useCallback(async () => {\n    setVerifiedAdminUid(null);');
  const direct=app.slice(app.indexOf('const handleDirectGoogleAdmin ='),app.indexOf('const handleLogin ='));
  expect(direct.indexOf('await verifyDirectGoogleAdmin')).toBeLessThan(direct.indexOf('setVerifiedAdminUid(user.uid)'));
});
