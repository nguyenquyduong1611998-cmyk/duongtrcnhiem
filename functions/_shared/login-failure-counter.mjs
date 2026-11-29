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
export async function recordLoginFailure(db,username,now){
  const result=await db.prepare(RECORD_LOGIN_FAILURE_SQL).bind(username,1,now,0).run();
  if(result?.success!==true)throw new Error('LOGIN_ATTEMPT_WRITE_FAILED');
}
