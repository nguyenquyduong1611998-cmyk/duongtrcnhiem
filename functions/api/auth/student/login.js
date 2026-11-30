import {PHASE4_PILOT_PREVIEW_HOST} from '../../../_shared/phase4-host-guard.mjs';
import {recordLoginFailure} from '../../../_shared/login-failure-counter.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {
  requireStaging,json,checkRequest,smallJson,usernameKey,pbkdf2,equalSecret,
  mintFirebaseToken,GENERIC_LOGIN_ERROR, noSecrets,failSafe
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
  try{
    const now=Math.floor(Date.now()/1000);
    const old=await env.AUTH_DB.prepare(
      'SELECT failures, first_failed, locked_until FROM login_attempts WHERE username=?'
    ).bind(username).first();
    if(old && old.locked_until>now) return json({error:GENERIC_LOGIN_ERROR},429);
    const preview=new URL(request.url).hostname===PHASE4_PILOT_PREVIEW_HOST;
    const user=await env.AUTH_DB.prepare(
      'SELECT username, firebase_uid, password_salt, password_hash, kdf_iterations, active'+
      (preview?', credential_version':'')+' FROM demo_students WHERE username=?'
    ).bind(username).first();
    const hash=await pbkdf2(password,user?.password_salt||DUMMY_SALT,user?.kdf_iterations||310000);
    if(!user || user.active!==1 || !equalSecret(hash,user.password_hash)){
      await recordLoginFailure(env.AUTH_DB,username,now);
      return json({error:GENERIC_LOGIN_ERROR},401);
    }
    if(preview){
      // Version from the same credential snapshot that was verified. A reset
      // after this check cannot grant a current-version token to an old password.
      if(!Number.isSafeInteger(user.credential_version)||user.credential_version<0||user.credential_version>2147483647)
        return failSafe();
      const current=await env.AUTH_DB.prepare('SELECT firebase_uid FROM demo_students WHERE username=? AND firebase_uid=? AND active=1 AND credential_version=? AND password_hash=? AND password_salt=?')
        .bind(username,user.firebase_uid,user.credential_version,user.password_hash,user.password_salt).first();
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
