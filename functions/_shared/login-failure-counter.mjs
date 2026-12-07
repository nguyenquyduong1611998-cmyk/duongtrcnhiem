// Phase 8B.1: count failed attempts atomically in D1 rather than using stale reads.
export const LOGIN_FAILURE_WINDOW_SECONDS=900;
export const LOGIN_MAX_FAILURES=5;
const windowSeconds=LOGIN_FAILURE_WINDOW_SECONDS;
const maxFailures=LOGIN_MAX_FAILURES;
const activeLock='login_attempts.locked_until > excluded.first_failed';
const newWindow=`(login_attempts.locked_until > 0 OR login_attempts.first_failed < excluded.first_failed - ${windowSeconds})`;
export const RECORD_LOGIN_FAILURE_SQL=
  'INSERT INTO login_attempts (username, failures, first_failed, locked_until) VALUES (?, ?, ?, ?) '+
  'ON CONFLICT(username) DO UPDATE SET '+
  `failures=CASE WHEN ${activeLock} THEN login_attempts.failures WHEN ${newWindow} THEN 1 ELSE MIN(${maxFailures},login_attempts.failures+1) END, `+
  `first_failed=CASE WHEN ${activeLock} THEN login_attempts.first_failed WHEN ${newWindow} THEN excluded.first_failed ELSE login_attempts.first_failed END, `+
  `locked_until=CASE WHEN ${activeLock} THEN login_attempts.locked_until WHEN ${newWindow} THEN 0 WHEN login_attempts.failures+1>=${maxFailures} THEN excluded.first_failed+${windowSeconds} ELSE 0 END`;
// Preview only: existence + credential version are checked in the same SQL
// statement as the UPSERT, never by a separate racy lookup.
export const RECORD_PREVIEW_DEMO_LOGIN_FAILURE_SQL=RECORD_LOGIN_FAILURE_SQL.replace(
  'VALUES (?, ?, ?, ?) ',
  'SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM demo_students WHERE username=? AND firebase_uid=? AND credential_version=?) '
);
export async function recordLoginFailure(db,username,now,demoSnapshot){
  if(demoSnapshot!==undefined&&(!/^test_hv_[a-f0-9]{12}$/.test(username)||
    typeof demoSnapshot?.uid!=='string'||!/^student_[a-f0-9]{32}$/.test(demoSnapshot.uid)||
    !Number.isSafeInteger(demoSnapshot.version)||demoSnapshot.version<0||demoSnapshot.version>2147483647))
    throw Error('INVALID_DEMO_LOGIN_SNAPSHOT');
  const result=demoSnapshot===undefined
    ?await db.prepare(RECORD_LOGIN_FAILURE_SQL).bind(username,1,now,0).run()
    :await db.prepare(RECORD_PREVIEW_DEMO_LOGIN_FAILURE_SQL).bind(username,1,now,0,username,demoSnapshot.uid,demoSnapshot.version).run();
  if(result?.success!==true)throw new Error('LOGIN_ATTEMPT_WRITE_FAILED');
}
