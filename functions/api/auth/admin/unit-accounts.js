import {isApprovedPhase4ReleaseHost} from '../../../_shared/phase4-host-guard.mjs';
import {normalizeOwnerRuntimeConfig} from '../../../_shared/phase12b-packed-config.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from '../../../_shared/phase6-synthetic-admin-drafts.mjs';
import {ownerDirectoryResultsPilot,verifyOwnerDirectoryRead,ownerReadDenied,readOwnerDirectoryRows} from '../../../_shared/phase8b-owner-directory-results-read.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse} from '../../../_shared/phase8b-owner-runtime-diagnostic.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {
  requireStaging, json, checkRequest, smallJson, verifiedGoogleAdmin,
  hashPassword, randomPassword, noSecrets, failSafe,
} from '../../../_shared/auth.mjs';

// Phase 2B staging-only D1 test records. No real users, no password inputs,
// and no authentication endpoint accepts these test_unit_ accounts.
const SYNTHETIC_USERNAME = /^test_unit_[a-f0-9]{12}$/;

function isExactFields(data, keys) {
  const received = Object.keys(data).sort();
  return received.length === keys.length &&
    received.every((key, index) => key === [...keys].sort()[index]);
}
function isSyntheticUsername(value) {
  return typeof value === 'string' && SYNTHETIC_USERNAME.test(value);
}
function publicAccount(row) {
  return {
    username: row.username,
    role: 'student',
    active: row.active === 1,
    passwordResetRequired: row.password_reset_required === 1,
    createdAt: Number(row.created_at),
  };
}

export async function handleSyntheticUnitAccountAction(db, data, fence) {
  const action = data.action;
  if (action === 'list') {
    if (!isExactFields(data, ['action'])) return json({error:'INVALID_REQUEST'},400);
    const sql="SELECT username, active, password_reset_required, created_at"+(fence?", auth_version":"")+" FROM unit_accounts " +
      "WHERE username GLOB 'test_unit_*' ORDER BY created_at DESC, username DESC LIMIT 50";
    const guarded=fence?await readOwnerDirectoryRows(db,sql,[],'created_at DESC,username DESC',fence):null;
    if(fence&&!guarded)return ownerReadDenied();
    if(fence&&guarded.some(row=>!isSyntheticUsername(row.username)))return ownerReadDenied();
    const result=fence?{results:guarded}:await db.prepare(sql).all();
    if(fence&&guarded.some(row=>!Number.isSafeInteger(row.auth_version)||row.auth_version<1||row.auth_version>2147483647))return ownerReadDenied();
    return json({accounts:(result.results || []).map(row=>fence?{...publicAccount(row),authVersion:row.auth_version}:publicAccount(row)),mode:'synthetic-only'});
  }
  if(fence)return ownerReadDenied();
  if (action === 'create') {
    if (!isExactFields(data, ['action'])) return json({error:'INVALID_REQUEST'},400);
    const username = 'test_unit_' + crypto.randomUUID().replaceAll('-','').slice(0,12);
    const uid = 'student_' + crypto.randomUUID().replaceAll('-','');
    // A random password is hashed then discarded: NOT delivered to the browser.
    // Reset is required and login is not implemented for these staging records.
    const kdf = await hashPassword(randomPassword());
    const now = Math.floor(Date.now()/1000);
    await db.prepare(
      "INSERT INTO unit_accounts (username,firebase_uid,role,password_salt,password_hash," +
      "kdf_scheme,kdf_iterations,active,password_reset_required,auth_version,created_at,updated_at) " +
      "VALUES (?,?,'student',?,?,'cf-chain-v1',?,0,1,1,?,?)"
    ).bind(username,uid,kdf.salt,kdf.hash,kdf.iterations,now,now).run();
    return json({
      account: publicAccount({username,active:0,password_reset_required:1,created_at:now}),
      mode:'synthetic-only',
    },201);
  }

  if (action === 'reset-password') {
    if (!isExactFields(data, ['action','username']) || !isSyntheticUsername(data.username)) {
      return json({error:'INVALID_ACTION_OR_USERNAME'},400);
    }
    const username = data.username;
    const existing = await db.prepare(
      "SELECT username FROM unit_accounts WHERE username=? AND username GLOB 'test_unit_*'"
    ).bind(username).first();
    if (!existing) return json({error:'SYNTHETIC_ACCOUNT_NOT_FOUND'},404);

    // A fresh temporary credential is returned ONCE to the verified staging
    // Admin only. Never store plaintext or log it. It cannot be used to sign in:
    // the unit_accounts login path is intentionally not enabled yet.
    const temporaryPassword = randomPassword();
    const kdf = await hashPassword(temporaryPassword);
    const now = Math.floor(Date.now()/1000);
    const result = await db.prepare(
      "UPDATE unit_accounts SET password_salt=?,password_hash=?,kdf_iterations=?," +
      "password_reset_required=1,auth_version=auth_version+1,updated_at=?," +
      "password_changed_at=? WHERE username=? AND username GLOB 'test_unit_*'"
    ).bind(kdf.salt,kdf.hash,kdf.iterations,now,now,username).run();
    if (!result.success || !result.meta || result.meta.changes !== 1) {
      return json({error:'SYNTHETIC_ACCOUNT_NOT_FOUND'},404);
    }
    return json({username,temporaryPassword,mode:'synthetic-only',
      note:'CHỈ DỮ LIỆU GIẢ: Mật khẩu tạm hiển thị một lần, vẫn yêu cầu đổi và chưa được phép đăng nhập.'});
  }

  if (!['lock','unlock','delete'].includes(action) ||
      !isExactFields(data, ['action','username']) ||
      !isSyntheticUsername(data.username)) {
    return json({error:'INVALID_ACTION_OR_USERNAME'},400);
  }
  const username=data.username;
  if (action === 'delete') {
    const result = await db.prepare(
      "DELETE FROM unit_accounts WHERE username=? AND username GLOB 'test_unit_*'"
    ).bind(username).run();
    if (!result.success || !result.meta || result.meta.changes !== 1) {
      return json({error:'SYNTHETIC_ACCOUNT_NOT_FOUND'},404);
    }
    return json({deleted:true,username,mode:'synthetic-only'});
  }
  const active = action === 'unlock' ? 1 : 0;
  const now = Math.floor(Date.now()/1000);
  const result = await db.prepare(
    "UPDATE unit_accounts SET active=?,auth_version=auth_version+1,updated_at=?," +
    "disabled_at=? WHERE username=? AND username GLOB 'test_unit_*'"
  ).bind(active,now,active ? null : now,username).run();
  if (!result.success || !result.meta || result.meta.changes !== 1) {
    return json({error:'SYNTHETIC_ACCOUNT_NOT_FOUND'},404);
  }
  // Unlock only changes D1 state; no login endpoint uses unit_accounts yet.
  return json({username,active:active===1,mode:'synthetic-only'});
}

export async function onRequestPost({request, env}) {
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
  if(isApprovedPhase4ReleaseHost(request,env))return ownerMaintenanceResponse();
  const pilot=ownerDirectoryResultsPilot(env);
  if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
  env=bindStagingDatabaseForRequest(env,request);
  const invalid = checkRequest(request);
  if (invalid) return invalid;
  try { requireStaging(env); } catch { return noSecrets(); }
  // Verify signed Google Firebase ID token and exact bootstrap Admin UID.
  if (!pilot) {
    if (!await verifiedGoogleAdmin(request)) {
      return json({error:'ADMIN_AUTH_REQUIRED'},403);
    }
  }
  let data;
  try { data = await smallJson(request); }
  catch { return json({error:'INVALID_REQUEST'},400); }
  try {
    if(pilot){
      const actions={list:['action']};
      if(env.PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED==='true'){
        Object.assign(actions,{create:['action'],lock:['action','username','expectedVersion'],unlock:['action','username','expectedVersion'],'reset-password':['action','username','expectedVersion'],delete:['action','username','expectedVersion']});
      }
      const verified=await verifyOwnerDirectoryRead(request,env,data,actions);
      if(!verified)return ownerReadDenied();
      if(verified.payload.action==='list')return await handleSyntheticUnitAccountAction(env.AUTH_DB,verified.payload,verified.fence);
      return await mutateOwnerFencedUnitAccount(env.AUTH_DB,verified.payload,verified.fence,env.PHASE8B_OWNER_CUTOVER_LOCK==='locked');
    }
    return await handleSyntheticUnitAccountAction(env.AUTH_DB, data);
  } catch (error) {
    // No passwords, hashes, SQL text or JWTs in client responses/logs.
    console.error('Staging unit account API:',error?.name || 'unknown');
    return failSafe();
  }
}

// PR79: only the isolated synthetic unit-account table, never student login.
const UNIT_SYNTHETIC="length(username)=22 AND username GLOB 'test_unit_*' AND substr(username,11) NOT GLOB '*[^a-f0-9]*' AND length(firebase_uid)=40 AND firebase_uid GLOB 'student_*' AND substr(firebase_uid,9) NOT GLOB '*[^a-f0-9]*' AND role='student' AND kdf_scheme='cf-chain-v1'";
const UNIT_UNLINKED=[
  "NOT EXISTS(SELECT 1 FROM demo_students d WHERE d.firebase_uid=unit_accounts.firebase_uid OR d.username=unit_accounts.username)",
  ...[['synthetic_graded_attempts','firebase_uid'],['phase5_content_attempts','student_uid'],['phase6_exam_sessions','student_uid'],['phase6_exam_submissions','student_uid']].map(([table,col])=>`NOT EXISTS(SELECT 1 FROM ${table} t WHERE t.${col}=unit_accounts.firebase_uid)`),
].join(' AND ');
const unitConflict=()=>json({error:'OWNER_OR_ACCOUNT_CONFLICT'},409);
function unitChanged(result){
  if(result?.success!==true||![0,1].includes(result.meta?.changes))throw Error('UNIT_WRITE_UNCONFIRMED');
  return result.meta.changes===1;
}
async function mutateOwnerFencedUnitAccount(db,data,fence,locked=false){
  const args=ownerDraftFenceBindings(fence);
  if(!db?.prepare||!args)return ownerReadDenied();
  const action=data.action;
  if(action==='create'){
    if(!isExactFields(data,['action']))return json({error:'INVALID_REQUEST'},400);
    const username='test_unit_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
    const uid='student_'+crypto.randomUUID().replaceAll('-','');
    const kdf=await hashPassword(randomPassword());
    const now=Math.floor(Date.now()/1000);
    const result=await db.prepare(`INSERT INTO unit_accounts
      (username,firebase_uid,role,password_salt,password_hash,kdf_scheme,kdf_iterations,active,password_reset_required,auth_version,created_at,updated_at)
      SELECT ?,?,'student',?,?,'cf-chain-v1',?,0,1,1,?,?
      WHERE NOT EXISTS(SELECT 1 FROM demo_students WHERE firebase_uid=? OR username=?) AND ${OWNER_FENCE}`)
      .bind(username,uid,kdf.salt,kdf.hash,kdf.iterations,now,now,uid,username,...args).run();
    return unitChanged(result)?json({account:{...publicAccount({username,active:0,password_reset_required:1,created_at:now}),authVersion:1},mode:'synthetic-only'},201):unitConflict();
  }
  if(!['lock','unlock','reset-password','delete'].includes(action)||
    !isExactFields(data,['action','username','expectedVersion'])||!isSyntheticUsername(data.username)||
    !Number.isSafeInteger(data.expectedVersion)||data.expectedVersion<1||data.expectedVersion>=2147483647)
    return json({error:'INVALID_REQUEST'},400);
  const {username,expectedVersion}=data;
  const where=`username=? AND ${UNIT_SYNTHETIC} AND auth_version=? AND ${UNIT_UNLINKED} ${locked?'AND NOT EXISTS(SELECT 1 FROM phase10_exam_sessions WHERE student_uid=unit_accounts.firebase_uid)':''} AND ${OWNER_FENCE}`;
  if(action==='delete'){
    const result=await db.prepare(`DELETE FROM unit_accounts WHERE ${where}`).bind(username,expectedVersion,...args).run();
    return unitChanged(result)?json({deleted:true,username,mode:'synthetic-only'}):unitConflict();
  }
  if(action==='reset-password'){
    const temporaryPassword=randomPassword(),kdf=await hashPassword(temporaryPassword);
    const result=await db.prepare(`UPDATE unit_accounts SET password_salt=?,password_hash=?,kdf_iterations=?,
      password_reset_required=1,auth_version=auth_version+1,updated_at=unixepoch(),password_changed_at=unixepoch() WHERE ${where}`)
      .bind(kdf.salt,kdf.hash,kdf.iterations,username,expectedVersion,...args).run();
    return unitChanged(result)?json({username,temporaryPassword,authVersion:expectedVersion+1,mode:'synthetic-only',note:'CHỈ DỮ LIỆU GIẢ: Mật khẩu tạm chưa được phép đăng nhập.'}):unitConflict();
  }
  const active=action==='unlock'?1:0;
  const result=await db.prepare(`UPDATE unit_accounts SET active=?,auth_version=auth_version+1,updated_at=unixepoch(),
    disabled_at=CASE WHEN ?=1 THEN NULL ELSE unixepoch() END WHERE active=? AND ${where}`)
    .bind(active,active,1-active,username,expectedVersion,...args).run();
  return unitChanged(result)?json({username,active:active===1,authVersion:expectedVersion+1,mode:'synthetic-only'}):unitConflict();
}
