// Real local SQLite executes the same UPSERT as D1. No external traffic or real credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {recordLoginFailure,RECORD_LOGIN_FAILURE_SQL} from '../functions/_shared/login-failure-counter.mjs';
function setup(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
  const db={prepare(sql){return {bind(...args){return {async run(){sqlite.prepare(sql).run(...args);return {success:true};}};}};}};
  const read=username=>({...sqlite.prepare('SELECT failures,first_failed,locked_until FROM login_attempts WHERE username=?').get(username)});
  return {sqlite,db,read};
}
test('five failed writes without prior reads are counted and lock the account; later writes cannot shorten or extend active lock',async()=>{
  const {sqlite,db,read}=setup();
  try{
    const now=1800000000,username='test_unit_aabbccddeeff';
    await Promise.all(Array.from({length:20},()=>recordLoginFailure(db,username,now)));
    assert.deepEqual(read(username),{failures:5,first_failed:now,locked_until:now+900});
    await recordLoginFailure(db,username,now+100);
    assert.deepEqual(read(username),{failures:5,first_failed:now,locked_until:now+900});
    await recordLoginFailure(db,username,now+900);
    assert.deepEqual(read(username),{failures:1,first_failed:now+900,locked_until:0});
  }finally{sqlite.close();}
});
test('window expiry and separate usernames are independent; later success clearing remains supported',async()=>{
  const {sqlite,db,read}=setup();
  try{
    const now=1800000000,a='test_hv_aaaaaaaaaaaa',b='test_hv_bbbbbbbbbbbb';
    await recordLoginFailure(db,a,now);
    await recordLoginFailure(db,a,now+900);
    await recordLoginFailure(db,b,now+900);
    assert.equal(read(a).failures,2);
    assert.equal(read(b).failures,1);
    await recordLoginFailure(db,a,now+901);
    assert.deepEqual(read(a),{failures:1,first_failed:now+901,locked_until:0});
    sqlite.prepare('DELETE FROM login_attempts WHERE username=?').run(a);
    await recordLoginFailure(db,a,now+902);
    assert.equal(read(a).failures,1);
    assert.equal(read(b).failures,1);
  }finally{sqlite.close();}
});
test('all three routes use shared atomic SQL; failure to persist throws',async()=>{
  for(const name of ['login','unit-verify','unit-change-password']){
    const source=readFileSync('functions/api/auth/student/'+name+'.js','utf8');
    assert.match(source,/await recordLoginFailure\(/);
    assert.doesNotMatch(source,/failures=excluded.failures/);
  }
  assert.match(RECORD_LOGIN_FAILURE_SQL,/ON CONFLICT\(username\) DO UPDATE/);
  await assert.rejects(recordLoginFailure({prepare(){return {bind(){return {async run(){return {success:false};}};}};}},'test_hv_aaaaaaaaaaaa',1800000000),/LOGIN_ATTEMPT_WRITE_FAILED/);
});
