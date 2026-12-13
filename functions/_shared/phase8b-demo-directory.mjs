import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {readOwnerDirectoryRows,ownerReadDenied} from './phase8b-owner-directory-results-read.mjs';
import {json,hashPassword,randomPassword,MANAGED_PASSWORD_MARKER,PROJECT_ID,signJwt,verifyManagedDemoPassword} from './auth.mjs';
// Exact lowercase synthetic identity only; never disclose UID, hash or salt.
const name=/^test_hv_[a-f0-9]{12}$/;
export const validManagedStudentLoginName=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{2,39}$/.test(x)&&!x.startsWith('test_hv_')&&!x.startsWith('test_unit_')&&!['owner','admin','observer'].includes(x);
const synthetic="length(username)=20 AND username GLOB 'test_hv_*' AND substr(username,9) NOT GLOB '*[^a-f0-9]*' AND length(firebase_uid)=40 AND firebase_uid GLOB 'student_*' AND substr(firebase_uid,9) NOT GLOB '*[^a-f0-9]*'";
const noExams=[
  ['synthetic_graded_attempts','firebase_uid'],
  ['phase5_content_attempts','student_uid'],
  ['phase6_exam_sessions','student_uid'],
  ['phase6_exam_submissions','student_uid'],
].map(([table,col])=>`NOT EXISTS (SELECT 1 FROM ${table} WHERE ${col}=demo_students.firebase_uid)`).join(' AND ');
// Managed pilot credentials are never replaced or deleted by the legacy directory.
const managedCredential=`password_salt='${MANAGED_PASSWORD_MARKER}' AND password_hash='${MANAGED_PASSWORD_MARKER}' AND managed_email IS NOT NULL AND credential_version>=1`;
const legacyCredential=`password_salt<>'${MANAGED_PASSWORD_MARKER}' AND password_hash<>'${MANAGED_PASSWORD_MARKER}'`;
const eligible=`username=? AND ${synthetic} AND ${legacyCredential} AND ${noExams}`;
// Locked Owner rollout has the Phase10 schema. Older isolated pilots retain their
// historical schema contract; no missing-table fallback for a locked checkpoint.
const noPhase10="NOT EXISTS (SELECT 1 FROM phase10_exam_sessions WHERE student_uid=demo_students.firebase_uid)";
const noRunningPhase10="NOT EXISTS (SELECT 1 FROM phase10_exam_sessions s WHERE s.student_uid=demo_students.firebase_uid AND s.expires_at>unixepoch() AND NOT EXISTS (SELECT 1 FROM phase10_exam_results r WHERE r.session_id=s.session_id))";
const protectedExams=locked=>noExams+(locked?' AND '+noPhase10:'');
export async function listPreviewDemoAccounts(db,fence,locked=false,release=false){
  const sql=`SELECT username,active,created_at,credential_version${release?',login_name,password_reset_pending':''},(${release?noPhase10:protectedExams(locked)}) AS no_exams${locked?`, (${legacyCredential}) AS legacy_credential`:``} FROM demo_students WHERE ${synthetic}${release?' AND '+managedCredential:''} ORDER BY created_at DESC,username DESC LIMIT 51`;
  const guarded=fence?await readOwnerDirectoryRows(db,sql,[],'created_at DESC,username DESC',fence):null;
  if(fence&&!guarded)return ownerReadDenied();
  const result=fence?{success:true,results:guarded}:await db.prepare(sql).all();
  if(result.success!==true||!Array.isArray(result.results))throw Error('DIRECTORY_READ_FAILED');
  if(result.results.some(row=>!Number.isSafeInteger(row.credential_version)||row.credential_version<0||row.credential_version>2147483647))throw Error('INVALID_CREDENTIAL_VERSION');
  return json({mode:'synthetic-only',truncated:result.results.length>50,accounts:result.results.slice(0,50).map(row=>({
    username:row.username,...(release&&row.login_name!=null?{loginName:row.login_name}:{}),...(release&&row.password_reset_pending===1?{passwordResetPending:true}:{}),active:row.active===1,createdAt:Number(row.created_at),hasExamData:row.no_exams!==1,credentialVersion:row.credential_version,...(locked?{managedCredential:row.legacy_credential!==1}:{}),
  }))});
}
export async function deleteUnusedPreviewDemoAccount(db,username){
  if(typeof username!=='string'||!name.test(username))return json({error:'INVALID_DEMO_USERNAME'},400);
  // D1 batch is transactional. Both predicates evaluated inside the transaction.
  // Do not delete login counters unless the corresponding account is eligible.
  const results=await db.batch([
    db.prepare(`DELETE FROM login_attempts WHERE username=? AND EXISTS (SELECT 1 FROM demo_students WHERE ${eligible})`).bind(username,username),
    db.prepare(`DELETE FROM demo_students WHERE ${eligible}`).bind(username),
  ]);
  if(results.length!==2||results.some(r=>r.success!==true))throw Error('DIRECTORY_DELETE_FAILED');
  if(results[1].meta?.changes!==1)return json({error:'DEMO_DELETE_BLOCKED'},409);
  return json({deleted:true,username});
}

 // Administrative lock is independent of the temporary login failure counter.
 // Preserve UID, credentials, attempts, sessions, submissions and login counters.
 export async function changePreviewDemoAccountStatus(db,username,active){
   if(typeof username!=='string'||!name.test(username)||typeof active!=='boolean')
     return json({error:'INVALID_DEMO_STATUS'},400);
   // Compare-and-set prevents a stale list from changing an already changed row.
   const result=await db.prepare(`UPDATE demo_students SET active=? WHERE username=? AND ${synthetic} AND ${legacyCredential} AND active=?`)
     .bind(active?1:0,username,active?0:1).run();
   if(result.success!==true)throw Error('DEMO_STATUS_WRITE_FAILED');
   if(result.meta?.changes!==1)return json({error:'DEMO_STATUS_CHANGED'},409);
   return json({mode:'synthetic-only',username,active});
 }


// Preview-only DEMO reset. Server-generated password, no caller-supplied secret.
// Preserve administrative lock and login failure counters; reset is not unlock.
// The expected version comes from the confirmed directory row, not a fresh retry.
// One UPDATE atomically replaces credentials and advances the session version.
// Prevent resets while a timed session is unsubmitted and not yet expired.
// Missing required schema fails closed. Already admitted requests are not canceled.
const noRunningExam="NOT EXISTS (SELECT 1 FROM phase6_exam_sessions s WHERE s.student_uid=demo_students.firebase_uid AND s.expires_at>=unixepoch() AND NOT EXISTS (SELECT 1 FROM phase6_exam_submissions a WHERE a.session_id=s.session_id AND a.student_uid=s.student_uid))";
export async function resetPreviewDemoAccountPassword(db,username,expectedVersion){
  if(typeof username!=='string'||!name.test(username)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=2147483647)
    return json({error:'INVALID_DEMO_RESET'},400);
  const eligibleReset=`username=? AND ${synthetic} AND ${legacyCredential} AND active=1 AND credential_version=? AND ${noRunningExam}`;
  const candidate=await db.prepare(`SELECT username FROM demo_students WHERE ${eligibleReset}`).bind(username,expectedVersion).first();
  if(candidate?.username!==username)return json({error:'DEMO_RESET_BLOCKED'},409);
  const password=randomPassword();
  const kdf=await hashPassword(password);
  const result=await db.prepare(`UPDATE demo_students SET password_salt=?,password_hash=?,kdf_iterations=?,credential_version=credential_version+1 WHERE ${eligibleReset}`)
    .bind(kdf.salt,kdf.hash,kdf.iterations,username,expectedVersion).run();
  if(result.success!==true)throw Error('DEMO_RESET_WRITE_FAILED');
  if(result.meta?.changes!==1)return json({error:'DEMO_RESET_BLOCKED'},409);
  return json({mode:'synthetic-only',username,password,credentialVersion:expectedVersion+1});
}

// PR78: synthetic DEMO mutations only. All values in the SQL authority
// predicate come from the server's freshly verified Owner context.
const validVersion=v=>Number.isSafeInteger(v)&&v>=0&&v<2147483647;
const writeConflict=()=>json({error:'OWNER_OR_ACCOUNT_CONFLICT'},409);
function singleWrite(result){
  if(result?.success!==true||![0,1].includes(result.meta?.changes))
    throw Error('OWNER_DEMO_WRITE_UNCONFIRMED');
  return result.meta.changes===1;
}
export async function mutateOwnerFencedDemoAccount(db,data,fence,locked=false,release=false){
  const args=ownerDraftFenceBindings(fence);
  if(!db?.prepare||!args)return ownerReadDenied();
  const exact=(keys)=>data&&Object.keys(data).sort().join(',')===keys.slice().sort().join(',');
  const action=data?.action;
  if(release&&(!locked||!['lock','unlock'].includes(action)))return ownerReadDenied();
  if(action==='create'){
    if(!exact(['action']))return json({error:'INVALID_REQUEST'},400);
    const username='test_hv_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
    const uid='student_'+crypto.randomUUID().replaceAll('-','');
    const password=randomPassword(),kdf=await hashPassword(password);
    const result=await db.prepare(`INSERT INTO demo_students
      (username,firebase_uid,password_salt,password_hash,kdf_iterations,active,created_at,credential_version)
      SELECT ?,?,?,?,?,1,unixepoch(),0 WHERE ${OWNER_FENCE}`)
      .bind(username,uid,kdf.salt,kdf.hash,kdf.iterations,...args).run();
    return singleWrite(result)?json({mode:'synthetic-only',username,password,role:'student',credentialVersion:0},201):writeConflict();
  }
  if(!['lock','unlock','reset-password','delete'].includes(action)||
    !exact(['action','username','expectedVersion'])||typeof data.username!=='string'||
    !name.test(data.username)||!validVersion(data.expectedVersion))
    return json({error:'INVALID_REQUEST'},400);
  const {username,expectedVersion}=data;
  const versioned=`username=? AND ${synthetic} AND ${release?managedCredential:legacyCredential} AND credential_version=?${release?' AND password_reset_pending=0':''}`;
  if(action==='lock'||action==='unlock'){
    const active=action==='unlock'?1:0;
    // Invalidate previously issued student sessions even after unlocking.
    const result=await db.prepare(`UPDATE demo_students SET active=?,credential_version=credential_version+1
      WHERE ${versioned} AND active=? AND ${OWNER_FENCE}`)
      .bind(active,username,expectedVersion,1-active,...args).run();
    return singleWrite(result)?json({mode:'synthetic-only',username,active:active===1,credentialVersion:expectedVersion+1}):writeConflict();
  }
  if(action==='reset-password'){
    const password=randomPassword(),kdf=await hashPassword(password);
    const result=await db.prepare(`UPDATE demo_students SET password_salt=?,password_hash=?,kdf_iterations=?,
      credential_version=credential_version+1 WHERE ${versioned} AND active=1 AND ${noRunningExam} ${locked?'AND '+noRunningPhase10:''} AND ${OWNER_FENCE}`)
      .bind(kdf.salt,kdf.hash,kdf.iterations,username,expectedVersion,...args).run();
    return singleWrite(result)?json({mode:'synthetic-only',username,password,credentialVersion:expectedVersion+1}):writeConflict();
  }
  if(typeof db.batch!=='function')throw Error('OWNER_DEMO_BATCH_REQUIRED');
  // An unused account and its login counter are removed together. A final
  // mandatory SQL assertion aborts the entire batch on no-op or expired fence.
  // JSON is deliberately invalid only on the failing CASE branch.
  const condition=`${versioned} AND ${protectedExams(locked)} AND ${OWNER_FENCE}`;
  const result=await db.batch([
    db.prepare(`DELETE FROM login_attempts WHERE username=? AND EXISTS(SELECT 1 FROM demo_students WHERE ${condition})`)
      .bind(username,username,expectedVersion,...args),
    db.prepare(`DELETE FROM demo_students WHERE ${condition}`).bind(username,expectedVersion,...args),
    db.prepare(`SELECT CASE WHEN changes()=1 AND ${OWNER_FENCE} THEN 1 ELSE json('') END AS deleted`).bind(...args),
  ]);
  if(!Array.isArray(result)||result.length!==3||result.some(r=>r?.success!==true)||
    ![0,1].includes(result[0].meta?.changes)||result[1].meta?.changes!==1||
    result[2].results?.length!==1||result[2].results[0].deleted!==1)throw Error('OWNER_DEMO_DELETE_UNCONFIRMED');
  return json({mode:'synthetic-only',deleted:true,username});
}

// Canonical managed provisioning. No browser-supplied credentials or project.
// Provider creation precedes the fenced D1 transaction; failed/uncertain requests
// never expose a password or create an active D1 account. An orphaned Firebase
// identity is possible and must be reconciled by the operator, never auto-retried.
export const validManagedStudentPassword=x=>typeof x==='string'&&x.length>=12&&x.length<=128&&x===x.trim()&&!/[\u0000-\u0020\u007f-\u009f]/u.test(x);
export async function provisionManagedStudent(env,chosenPassword,existing=null){
 let stage='config';
 let reported=false;
 const deny=(status=0,code='UNCLASSIFIED')=>{if(!reported){reported=true;console.warn('MANAGED_CREATE_DENIED',stage,status,code);}return null;};
 // Only fixed, documented error identifiers may reach logs. Never log the
 // full provider message, body, URL, credentials or any interpolated details.
 const allowedCodes=new Set(['INVALID_EMAIL','INVALID_PASSWORD','WEAK_PASSWORD','PASSWORD_DOES_NOT_MEET_REQUIREMENTS','MISSING_EMAIL','MISSING_PASSWORD','INVALID_LOCAL_ID','INVALID_UID','DUPLICATE_LOCAL_ID','EMAIL_EXISTS','UID_ALREADY_EXISTS','ADMIN_ONLY_OPERATION','OPERATION_NOT_ALLOWED','CONFIGURATION_NOT_FOUND','PROJECT_NOT_FOUND','INSUFFICIENT_PERMISSION','PERMISSION_DENIED','INVALID_ARGUMENT','UNAUTHENTICATED','API_KEY_INVALID','INVALID_API_KEY','MISSING_API_KEY','API_KEY_SERVICE_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED','API_KEY_IP_ADDRESS_BLOCKED','SERVICE_DISABLED','QUOTA_EXCEEDED','RESOURCE_EXHAUSTED','TOO_MANY_ATTEMPTS_TRY_LATER','MISSING_RECAPTCHA_TOKEN','CAPTCHA_CHECK_FAILED','INVALID_RECAPTCHA_TOKEN','MISSING_CLIENT_TYPE','MISSING_RECAPTCHA_VERSION','INVALID_RECAPTCHA_VERSION','RECAPTCHA_NOT_ENABLED','INVALID_REQ_TYPE']);
 const providerCode=x=>{
  const raw=typeof x?.error?.message==='string'?x.error.message.split(/\s*:\s*/,1)[0]:'';
  if(allowedCodes.has(raw))return raw;
  const reason=x?.error?.details?.find?.(d=>d?.['@type']==='type.googleapis.com/google.rpc.ErrorInfo')?.reason;
  if(allowedCodes.has(reason))return reason;
  return allowedCodes.has(x?.error?.status)?x.error.status:'UNCLASSIFIED';
 };
 const key=env?.PHASE12_MANAGED_DEMO_API_KEY;
 if(env?.FIREBASE_PROJECT_ID!==PROJECT_ID||typeof key!=='string'||! /^[A-Za-z0-9_-]{20,100}$/.test(key))return deny();
 if(chosenPassword!==undefined&&!validManagedStudentPassword(chosenPassword))return deny();
 const username=existing?.username??('test_hv_'+crypto.randomUUID().replaceAll('-','').slice(0,12)),uid=existing?.firebase_uid??('student_'+crypto.randomUUID().replaceAll('-','')),email=existing?.managed_email??(username+'@example.invalid'),password=chosenPassword??randomPassword();
 if(existing&&(!name.test(username)||!/^student_[a-f0-9]{32}$/.test(uid)||typeof email!=='string'||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email!==email.toLowerCase()||!validManagedStudentPassword(chosenPassword)))return deny();
 const tokenUrl='https://oauth2.googleapis.com/token',now=Math.floor(Date.now()/1000);
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),10000);
 const read=async(url,init)=>{
  if(ac.signal.aborted)throw Error('PROVIDER_TIMEOUT');
  const r=await fetch(url,{...init,method:'POST',redirect:'manual',cache:'no-store',signal:ac.signal});
  if(ac.signal.aborted||r.redirected||(r.url&&r.url!==url)||!r.body||!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))throw Error('PROVIDER_DENIED');
  const reader=r.body.getReader(),chunks=[];let total=0;
  try{while(true){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>65536)throw Error('PROVIDER_LIMIT');chunks.push(part.value);}}finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
  const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{deny(r.status);throw Error('PROVIDER_DENIED');}
  if(r.status!==200){deny(r.status,providerCode(data));throw Error('PROVIDER_DENIED');}
  return data;
 };
 try{
  stage='oauth-sign';
  const assertion=await signJwt(env,{iss:env.FIREBASE_SERVICE_ACCOUNT_EMAIL,aud:tokenUrl,scope:'https://www.googleapis.com/auth/identitytoolkit',iat:now,exp:now+300});
  stage='oauth-exchange';
  const token=await read(tokenUrl,{headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}).toString()});
  if(typeof token?.access_token!=='string'||!token.access_token||token.access_token.length>8192||typeof token.token_type!=='string'||token.token_type.toLowerCase()!=='bearer'||!Number.isFinite(token.expires_in)||token.expires_in<30)return deny();
  stage=existing?'firebase-update':'firebase-create';
  const response=await read('https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+(existing?'/accounts:update':'/accounts'),{headers:{'content-type':'application/json',authorization:'Bearer '+token.access_token},body:JSON.stringify(existing?{localId:uid,password}:{localId:uid,email,password})});
  stage=existing?'firebase-update-response':'firebase-create-response';
  if(response?.localId!==uid||(response.email!==undefined&&response.email!==email))return deny();
  stage='firebase-password-verify';
  if(!await verifyManagedDemoPassword(env,{username,firebase_uid:uid,managed_email:email,credential_version:existing?.credential_version??1,active:1,password_salt:MANAGED_PASSWORD_MARKER,password_hash:MANAGED_PASSWORD_MARKER},password))return deny();
  return {username,uid,email,password};
 }catch{return deny();}finally{clearTimeout(timer);ac.abort();}
}
export async function commitManagedStudent(db,account,fence,custom=false,loginName=null){
 const args=ownerDraftFenceBindings(fence);
 if(!args||!account||(loginName!==null&&!validManagedStudentLoginName(loginName))||!name.test(account.username)||!/^student_[a-f0-9]{32}$/.test(account.uid)||account.email!==account.username+'@example.invalid'||!(custom?validManagedStudentPassword(account.password):/^[A-Za-z0-9_-]{24}$/.test(account.password))||typeof db.batch!=='function')return ownerReadDenied();
 const result=await db.batch([
  db.prepare(`INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,kdf_iterations,active,created_at,credential_version,managed_email,login_name)
   SELECT ?,?,?,?,310000,0,unixepoch(),1,?,? WHERE ${OWNER_FENCE}`).bind(account.username,account.uid,MANAGED_PASSWORD_MARKER,MANAGED_PASSWORD_MARKER,account.email,loginName,...args),
  db.prepare(`UPDATE demo_students SET active=1 WHERE username=? AND firebase_uid=? AND managed_email=? AND active=0 AND credential_version=1 AND changes()=1 AND ${OWNER_FENCE}`).bind(account.username,account.uid,account.email,...args),
  db.prepare(`SELECT CASE WHEN changes()=1 AND ${OWNER_FENCE} THEN 1 ELSE json('') END AS activated`).bind(...args)
 ]);
 if(!Array.isArray(result)||result.length!==3||result.some(r=>r?.success!==true)||result[0].meta?.changes!==1||result[1].meta?.changes!==1||result[2].results?.[0]?.activated!==1)throw Error('MANAGED_CREATE_UNCONFIRMED');
 return json({mode:'synthetic-only',username:account.username,...(loginName===null?{}:{loginName}),...(custom?{}:{password:account.password}),role:'student',credentialVersion:1},201);
}

export async function renameManagedStudent(db,data,fence){
 const args=ownerDraftFenceBindings(fence);
 if(!args||!name.test(data?.username??'')||!validVersion(data.expectedVersion)||!validManagedStudentLoginName(data.loginName))return json({error:'INVALID_REQUEST'},400);
 const result=await db.prepare(`UPDATE demo_students SET login_name=?,credential_version=credential_version+1
 WHERE username=? AND ${synthetic} AND ${managedCredential} AND credential_version=? AND password_reset_pending=0 AND ${noRunningPhase10}
 AND NOT EXISTS (SELECT 1 FROM demo_students other WHERE other.login_name=? AND other.username<>?)
 AND ${OWNER_FENCE}`).bind(data.loginName,data.username,data.expectedVersion,data.loginName,data.username,...args).run();
 return singleWrite(result)?json({mode:'synthetic-only',username:data.username,loginName:data.loginName,credentialVersion:data.expectedVersion+1}):writeConflict();
}

// Reserve/reset/verify/finish. No provider mutation before a versioned D1 lock.
// If the provider outcome or Owner proof is uncertain, leave the account locked
// with its pending marker; never auto-retry or silently reactivate it.
export async function reserveManagedReset(db,data,fence){
 const args=ownerDraftFenceBindings(fence);
 if(!args||!name.test(data?.username??'')||!validVersion(data.expectedVersion)||!validManagedStudentPassword(data.password))return null;
 const condition=`username=? AND ${synthetic} AND ${managedCredential} AND credential_version=? AND password_reset_pending=0 AND ${noRunningPhase10} AND ${OWNER_FENCE}`;
 const row=await db.prepare('SELECT username,firebase_uid,managed_email,active,credential_version FROM demo_students WHERE '+condition).bind(data.username,data.expectedVersion,...args).first();
 if(!row||![0,1].includes(row.active))return null;
 const result=await db.prepare('UPDATE demo_students SET active=0,password_reset_pending=1,credential_version=credential_version+1 WHERE active=? AND firebase_uid=? AND managed_email=? AND '+condition).bind(row.active,row.firebase_uid,row.managed_email,data.username,data.expectedVersion,...args).run();
 return singleWrite(result)?{...row,credential_version:row.credential_version+1}:null;
}
export async function finishManagedReset(db,row,fence){
 const args=ownerDraftFenceBindings(fence);
 if(!args||!row||typeof db.batch!=='function')return ownerReadDenied();
 const result=await db.batch([
  db.prepare(`UPDATE demo_students SET password_reset_pending=0,active=? WHERE username=? AND firebase_uid=? AND managed_email=? AND credential_version=? AND password_reset_pending=1 AND active=0 AND ${managedCredential} AND ${OWNER_FENCE}`).bind(row.active,row.username,row.firebase_uid,row.managed_email,row.credential_version,...args),
  db.prepare(`SELECT CASE WHEN changes()=1 AND ${OWNER_FENCE} THEN 1 ELSE json('') END AS reset`).bind(...args),
  db.prepare('DELETE FROM login_attempts WHERE username=?').bind(row.username)
 ]);
 if(!Array.isArray(result)||result.length!==3||result.some(r=>r?.success!==true)||result[0].meta?.changes!==1||result[1].results?.[0]?.reset!==1)throw Error('MANAGED_RESET_UNCONFIRMED');
 return json({mode:'synthetic-only',username:row.username,credentialVersion:row.credential_version,active:row.active===1});
}
