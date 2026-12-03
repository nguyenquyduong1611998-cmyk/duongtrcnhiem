import {readOwnerDirectoryRows,ownerReadDenied} from './phase8b-owner-directory-results-read.mjs';
import {json,hashPassword,randomPassword} from './auth.mjs';
// Exact lowercase synthetic identity only; never disclose UID, hash or salt.
const name=/^test_hv_[a-f0-9]{12}$/;
const synthetic="length(username)=20 AND username GLOB 'test_hv_*' AND substr(username,9) NOT GLOB '*[^a-f0-9]*' AND length(firebase_uid)=40 AND firebase_uid GLOB 'student_*' AND substr(firebase_uid,9) NOT GLOB '*[^a-f0-9]*'";
const noExams=[
  ['synthetic_graded_attempts','firebase_uid'],
  ['phase5_content_attempts','student_uid'],
  ['phase6_exam_sessions','student_uid'],
  ['phase6_exam_submissions','student_uid'],
].map(([table,col])=>`NOT EXISTS (SELECT 1 FROM ${table} WHERE ${col}=demo_students.firebase_uid)`).join(' AND ');
const eligible=`username=? AND ${synthetic} AND ${noExams}`;
export async function listPreviewDemoAccounts(db,fence){
  const sql=`SELECT username,active,created_at,credential_version,(${noExams}) AS no_exams FROM demo_students WHERE ${synthetic} ORDER BY created_at DESC,username DESC LIMIT 51`;
  const guarded=fence?await readOwnerDirectoryRows(db,sql,[],'created_at DESC,username DESC',fence):null;
  if(fence&&!guarded)return ownerReadDenied();
  const result=fence?{success:true,results:guarded}:await db.prepare(sql).all();
  if(result.success!==true||!Array.isArray(result.results))throw Error('DIRECTORY_READ_FAILED');
  if(result.results.some(row=>!Number.isSafeInteger(row.credential_version)||row.credential_version<0||row.credential_version>2147483647))throw Error('INVALID_CREDENTIAL_VERSION');
  return json({mode:'synthetic-only',truncated:result.results.length>50,accounts:result.results.slice(0,50).map(row=>({
    username:row.username,active:row.active===1,createdAt:Number(row.created_at),hasExamData:row.no_exams!==1,credentialVersion:row.credential_version,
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
   const result=await db.prepare(`UPDATE demo_students SET active=? WHERE username=? AND ${synthetic} AND active=?`)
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
  const eligibleReset=`username=? AND ${synthetic} AND active=1 AND credential_version=? AND ${noRunningExam}`;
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
