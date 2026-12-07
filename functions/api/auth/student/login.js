import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost} from '../../../_shared/phase4-host-guard.mjs';
import {recordLoginFailure} from '../../../_shared/login-failure-counter.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {
  requireStaging,json,checkRequest,smallJson,usernameKey,pbkdf2,equalSecret,
  mintFirebaseToken,GENERIC_LOGIN_ERROR, noSecrets,failSafe,isManagedPasswordRow,verifyManagedDemoPassword,managedDemoDirectoryMode
} from '../../../_shared/auth.mjs';
// Dummy record uses the same versioned KDF path as a real demo record.
const DUMMY_SALT='cf-chain-v1.AAAAAAAAAAAAAAAAAAAAAA';


export async function onRequestPost({request,env}){
  env=bindStagingDatabaseForRequest(env,request);
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  try {requireStaging(env);}catch{return noSecrets();}
  let data;
  try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  const username=usernameKey(data.username);
  const password=data.password;
  if(!username || typeof password!=='string' || password.length>128 || password.length===0)
    return json({error:GENERIC_LOGIN_ERROR},401);
  const preview=new URL(request.url).hostname===PHASE4_PILOT_PREVIEW_HOST;
  // Preview is a synthetic-only pilot. Reject other names before D1/KDF work.
  if(preview&&!/^test_hv_[a-f0-9]{12}$/.test(username))return json({error:GENERIC_LOGIN_ERROR},401);
  try{
    const now=Math.floor(Date.now()/1000);
    const old=await env.AUTH_DB.prepare(
      'SELECT failures, first_failed, locked_until FROM login_attempts WHERE username=?'
    ).bind(username).first();
    if(old && old.locked_until>now) return json({error:GENERIC_LOGIN_ERROR},429);
    const user=await env.AUTH_DB.prepare(
      'SELECT username, firebase_uid, password_salt, password_hash, kdf_iterations, active'+
      (preview?', credential_version':'')+' FROM demo_students WHERE username=?'
    ).bind(username).first();
    // A malformed legacy row must not mint a Preview custom token or create
    // a counter. Use the dummy KDF for absent/ineligible records.
    const eligible=!preview||!!(user&&user.username===username&&
      typeof user.firebase_uid==='string'&&/^student_[a-f0-9]{32}$/.test(user.firebase_uid)&&
      Number.isSafeInteger(user.credential_version)&&user.credential_version>=0&&user.credential_version<=2147483647);
    const candidate=eligible?user:null;
    const managed=isManagedPasswordRow(user);
    // Never fall back to the custom KDF for a marked row, including OFF,
    // partial marker, non-Preview or mismatched operator configuration.
    if(managed&&(!preview||!isApprovedPhase4StagingHost(request,env)||!candidate||
      env.PHASE12_MANAGED_DEMO_ENABLED!=='true'))return json({error:GENERIC_LOGIN_ERROR},401);
    const directory=managed&&managedDemoDirectoryMode(env);
    if(directory){
      // Only marked accounts opt into the additional column; older schema and
      // legacy accounts continue to use their original queries.
      const mapping=await env.AUTH_DB.prepare('SELECT managed_email FROM demo_students WHERE username=? AND firebase_uid=? AND active=1 AND credential_version=? AND password_salt=? AND password_hash=?')
        .bind(username,candidate.firebase_uid,candidate.credential_version,candidate.password_salt,candidate.password_hash).first();
      candidate.managed_email=mapping?.managed_email;
    }
    const passwordOK=managed
      ?await verifyManagedDemoPassword(env,candidate,password)
      :equalSecret(await pbkdf2(password,candidate?.password_salt||DUMMY_SALT,candidate?.kdf_iterations||310000),candidate?.password_hash);
    if(!candidate || candidate.active!==1 || !passwordOK){
      // Unknown Preview names must not grow the login_attempts table.
      // Atomic snapshot fence also prevents a deleted/reset account from
      // being charged a failure from an old in-flight credential check.
      if(!preview||candidate)await recordLoginFailure(env.AUTH_DB,username,now,preview?{
        uid:candidate.firebase_uid,version:candidate.credential_version
      }:undefined);
      return json({error:GENERIC_LOGIN_ERROR},401);
    }
    if(preview){
      // Version from the same credential snapshot that was verified. A reset
      // after this check cannot grant a current-version token to an old password.
      if(!Number.isSafeInteger(user.credential_version)||user.credential_version<0||user.credential_version>2147483647)
        return failSafe();
      const current=await env.AUTH_DB.prepare('SELECT firebase_uid FROM demo_students WHERE username=? AND firebase_uid=? AND active=1 AND credential_version=? AND password_hash=? AND password_salt=?'+(directory?' AND managed_email=?':''))
        .bind(username,user.firebase_uid,user.credential_version,user.password_hash,user.password_salt,...(directory?[candidate.managed_email]:[])).first();
      if(current?.firebase_uid!==user.firebase_uid)return json({error:GENERIC_LOGIN_ERROR},401);
      await env.AUTH_DB.prepare('DELETE FROM login_attempts WHERE username=? AND EXISTS (SELECT 1 FROM demo_students WHERE username=? AND firebase_uid=? AND active=1 AND credential_version=?)')
        .bind(username,username,user.firebase_uid,user.credential_version).run();
    }else{
      await env.AUTH_DB.prepare('DELETE FROM login_attempts WHERE username=?').bind(username).run();
    }
    const token=await mintFirebaseToken(env,user.firebase_uid,preview?user.credential_version:undefined);
    return json({customToken:token,account:{id:user.firebase_uid,username:user.username,role:'student',active:true}});
  }catch(error){
    // Do not log credentials or Firebase key material.
    console.error('Staging login backend error category:',error?.name||'unknown');
    return failSafe();
  }
}
