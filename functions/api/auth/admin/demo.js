import {normalizeOwnerRuntimeConfig} from '../../../_shared/phase12b-packed-config.mjs';
import {ownerDirectoryResultsPilot,verifyOwnerDirectoryRead,ownerReadDenied} from '../../../_shared/phase8b-owner-directory-results-read.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse} from '../../../_shared/phase8b-owner-runtime-diagnostic.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost,isApprovedPhase4ReleaseHost} from '../../../_shared/phase4-host-guard.mjs';
import {listPreviewDemoAccounts,deleteUnusedPreviewDemoAccount,changePreviewDemoAccountStatus,resetPreviewDemoAccountPassword,mutateOwnerFencedDemoAccount,provisionManagedStudent,commitManagedStudent,validManagedStudentPassword,validManagedStudentLoginName,renameManagedStudent,reserveManagedReset,finishManagedReset} from '../../../_shared/phase8b-demo-directory.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {
  requireStaging,json,checkRequest,smallJson,verifiedGoogleAdmin,
  usernameKey,hashPassword,randomPassword,noSecrets,managedDemoDirectoryMode
} from '../../../_shared/auth.mjs';

export async function onRequestPost({request,env}){
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
  const pilot=ownerDirectoryResultsPilot(env);
  if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
  const release=isApprovedPhase4ReleaseHost(request,env);
  if(release&&(env.PHASE12_MANAGED_DEMO_ENABLED!=='true'||!managedDemoDirectoryMode(env)))return ownerMaintenanceResponse();
  env=bindStagingDatabaseForRequest(env,request);
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  try{requireStaging(env);}catch{return noSecrets();}
  if (!pilot&&!await verifiedGoogleAdmin(request))return json({error:'ADMIN_AUTH_REQUIRED'},403);
  let data;
  try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  if(pilot){
    try{
      const actions={list:['action']};
      if(env.PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED==='true'){
        Object.assign(actions,{lock:['action','username','expectedVersion'],unlock:['action','username','expectedVersion']});
        if(release)Object.assign(actions,{create:['action'],'create-custom':['action','password'],'create-named':['action','loginName','password'],rename:['action','username','expectedVersion','loginName'],'reset-managed-password':['action','username','expectedVersion','password']});
        if(!release)Object.assign(actions,{create:['action'],'reset-password':['action','username','expectedVersion'],delete:['action','username','expectedVersion']});
      }
      const verified=await verifyOwnerDirectoryRead(request,env,data,actions);
      if(!verified)return ownerReadDenied();
      const locked=env.PHASE8B_OWNER_CUTOVER_LOCK==='locked';
      if(verified.payload.action==='list')return await listPreviewDemoAccounts(env.AUTH_DB,verified.fence,locked,release);
      if(release&&verified.payload.action==='reset-managed-password'){
        if(!locked)return ownerReadDenied();
        if(!validManagedStudentPassword(verified.payload.password))return json({error:'INVALID_REQUEST'},400);
        const reserved=await reserveManagedReset(env.AUTH_DB,verified.payload,verified.fence);
        if(!reserved)return json({error:'ACCOUNT_CONFLICT'},409);
        const changed=await provisionManagedStudent(env,verified.payload.password,reserved);
        if(!changed)return json({error:'MANAGED_RESET_UNCONFIRMED'},422);
        const renewed=await verifyOwnerDirectoryRead(request,env,data,actions);
        if(!renewed)return ownerReadDenied();
        return await finishManagedReset(env.AUTH_DB,reserved,renewed.fence);
      }
      if(release&&verified.payload.action==='rename')return locked?await renameManagedStudent(env.AUTH_DB,verified.payload,verified.fence):ownerReadDenied();
      if(release&&['create','create-custom','create-named'].includes(verified.payload.action)){
        const custom=verified.payload.action!=='create';
        const loginName=verified.payload.action==='create-named'?verified.payload.loginName:null;
        if(verified.payload.action==='create-named'&&!validManagedStudentLoginName(loginName))return json({error:'INVALID_REQUEST'},400);
        if(custom&&!validManagedStudentPassword(verified.payload.password))return json({error:'INVALID_REQUEST'},400);
        if(!locked)return ownerReadDenied();
        if(loginName!==null&&await env.AUTH_DB.prepare('SELECT 1 AS used FROM demo_students WHERE login_name=?').bind(loginName).first())return json({error:'ACCOUNT_CONFLICT'},409);
        const account=await provisionManagedStudent(env,custom?verified.payload.password:undefined);
        if(!account)return json({error:'MANAGED_CREATE_PROVIDER_FAILED'},422);
        // Provider work may outlive the five-second D1 fence; revalidate the same proof.
        const renewed=await verifyOwnerDirectoryRead(request,env,data,actions);
        if(!renewed)return ownerReadDenied();
        return await commitManagedStudent(env.AUTH_DB,account,renewed.fence,custom,loginName);
      }
      return await mutateOwnerFencedDemoAccount(env.AUTH_DB,verified.payload,verified.fence,locked,release);
    }catch(error){console.warn('OWNER_DIRECTORY_FAILED',error?.name||'unknown');return json({error:'D1_DIRECTORY_FAILED'},503);}
  }
  const action=data.action;
  const preview=new URL(request.url).hostname===PHASE4_PILOT_PREVIEW_HOST;
  if(action==='list'||action==='lock'||action==='unlock'||action==='reset-password'||(preview&&action==='delete')){
    if(!preview||!isApprovedPhase4StagingHost(request,env))return json({error:'PREVIEW_ONLY'},403);
    if(Object.keys(data).sort().join(',')!==(action==='list'?'action':action==='reset-password'?'action,expectedVersion,username':'action,username'))return json({error:'INVALID_REQUEST'},400);
    try{
      if(action==='list')return await listPreviewDemoAccounts(env.AUTH_DB);
      if(action==='reset-password')return await resetPreviewDemoAccountPassword(env.AUTH_DB,data.username,data.expectedVersion);
      if(action==='lock'||action==='unlock')return await changePreviewDemoAccountStatus(env.AUTH_DB,data.username,action==='unlock');
      return await deleteUnusedPreviewDemoAccount(env.AUTH_DB,data.username);
    }catch(error){
      console.error('Preview DEMO directory category:',error?.name||'unknown');
      return json({error:action==='list'?'D1_DIRECTORY_FAILED':action==='delete'?'D1_DELETE_FAILED':action==='reset-password'?'D1_RESET_FAILED':'D1_STATUS_FAILED'},503);
    }
  }
  if(action!=='create' && action!=='delete')return json({error:'INVALID_ACTION'},400);
  let phase = 'unknown';
  try{
    if(action==='create'){
      // Only synthetic username/password. Do not accept a real username or password.
      const suffix=crypto.randomUUID().replaceAll('-','').slice(0,12);
      const username='test_hv_'+suffix;
      const uid='student_'+crypto.randomUUID().replaceAll('-','');
      const password=randomPassword();
      phase='password-hash';
      const kdf=await hashPassword(password);
      phase='d1-write';
      await env.AUTH_DB.prepare(
        'INSERT INTO demo_students (username,firebase_uid,password_salt,password_hash,kdf_iterations,active,created_at) VALUES (?,?,?,?,?,1,?)'
      ).bind(username,uid,kdf.salt,kdf.hash,kdf.iterations,Math.floor(Date.now()/1000)).run();
      return json({username,password,role:'student',note:'TÀI KHOẢN GIẢ: mật khẩu chỉ hiển thị một lần'});
    }
    const username=usernameKey(data.username);
    if(!username||!username.startsWith('test_hv_'))return json({error:'INVALID_DEMO_USERNAME'},400);
    phase='d1-delete';
    await env.AUTH_DB.prepare('DELETE FROM demo_students WHERE username=?').bind(username).run();
    await env.AUTH_DB.prepare('DELETE FROM login_attempts WHERE username=?').bind(username).run();
    return json({deleted:true,username});
  }catch(error){
    // Expose only the failed subsystem; do not reveal SQL statements, secrets, tokens,
    // exception messages, or browser-supplied data.
    console.error('Staging demo provisioning failure:', phase, error?.name || 'unknown');
    const errorCode = phase === 'password-hash' ? 'PASSWORD_HASH_UNAVAILABLE' :
      phase === 'd1-write' ? 'D1_WRITE_FAILED' :
      phase === 'd1-delete' ? 'D1_DELETE_FAILED' : 'SERVER_UNAVAILABLE';
    return json({error:errorCode},503);
  }
}
