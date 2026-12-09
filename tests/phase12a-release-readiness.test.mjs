import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isApprovedPhase4StagingHost,PHASE4_PINNED_STAGING_HOST,PHASE4_PILOT_PREVIEW_HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../functions/_shared/staging-db-binding.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const invPath='tests/fixtures/phase8b-owner-runtime-inventory.json';
const raw=read(invPath),inv=JSON.parse(raw),audit=JSON.parse(read('tests/fixtures/phase12a-release-readiness.json'));
test('release baseline covers the pinned runtime inventory and every endpoint',()=>{
 const bytes=Buffer.from(raw);
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),audit.sourceInventoryBlob);
 const groups={root:0,functions:0,public:0,scripts:0,serverless:0,src:0};
 for(const p of Object.keys(inv.blobs)){const k=p.includes('/')?p.split('/')[0]:'root';assert.ok(Object.hasOwn(groups,k),p);groups[k]++}
 assert.deepEqual(groups,audit.scopeCounts);
 assert.equal(inv.endpoints.length,audit.endpointCount);
 assert.deepEqual(inv.endpoints.map(x=>x.path).sort(),Object.keys(inv.blobs).filter(x=>x.startsWith('functions/api/')).sort());
});
test('unverified release gates never imply production authorization',()=>{
 assert.equal(audit.releaseDecision,'NO_GO');assert.equal(audit.remoteVerified,false);assert.equal(audit.deployAuthorized,false);
 assert.deepEqual(audit.gates.map(g=>g.id).sort(),['AUTH-01','AUTH-02','AUTH-03','CAP-01','DATA-01','DATA-02','DEPLOY-01','E2E-01','OPS-01','PWA-01'].sort());
 for(const g of audit.gates){assert.ok(['BLOCKED','NOT_CHECKED'].includes(g.status));assert.ok(inv.blobs[g.evidence],g.id);assert.ok(g.exit&&g.finding&&g.phase,g.id)}
});
test('Preview host and database isolation remain fail closed',()=>{
 const preview=PHASE4_PILOT_PREVIEW_HOST,canonical=PHASE4_PINNED_STAGING_HOST,other='other.'+canonical;
 const req=h=>new Request('https://'+h+'/api/phase10/session');
 const env={PHASE4_STAGING_HOSTNAME:preview,AUTH_DB:{kind:'canonical'},AUTH_DB_PREVIEW:{kind:'preview'}};
 assert.equal(isApprovedPhase4StagingHost(req(preview),env),false);
 assert.equal(isApprovedPhase4StagingHost(req(preview),{...env,PHASE4_PREVIEW_HOST_OPT_IN:'true'}),true);
 for(const h of [canonical,other,'example.invalid'])assert.equal(isApprovedPhase4StagingHost(req(h),{...env,PHASE4_PREVIEW_HOST_OPT_IN:'true'}),false);
 assert.equal(bindStagingDatabaseForRequest(env,req(preview)).AUTH_DB,env.AUTH_DB_PREVIEW);
 assert.equal(bindStagingDatabaseForRequest({...env,AUTH_DB_PREVIEW:undefined},req(preview)).AUTH_DB,undefined);
 assert.equal(bindStagingDatabaseForRequest(env,req(other)).AUTH_DB,undefined);
});
test('known auth, legacy and production blockers remain visible in reviewed sources',()=>{
 assert.match(read('functions/_shared/auth.mjs'),/NOT standard PBKDF2/);
 assert.match(read('functions/_shared/auth.mjs'),/verifiedGoogleIdentity\(request,ADMIN_UID\)/);
 assert.match(read('src/utils/storage.ts'),/JSON\.stringify\(DEFAULT_ACCOUNTS\)/);
 assert.match(read('src/utils/phase8bLegacyFirestorePause.ts'),/NOT a security boundary/);
 assert.match(read('functions/api/phase10/session.js'),/PHASE4_STAGING_HOSTNAME!==HOST/);
 assert.match(read('functions/api/phase9/admin/exam-drafts.js'),/legacyOwnerRoutesAllowed\(env\)/);
 assert.match(read('functions/_shared/phase10-exam-session.mjs'),/COUNT\(\*\) FROM phase10_exam_sessions\)<2000/);
 assert.match(read('scripts/phase7c-operator-evidence-gate.mjs'),/deployAuthorized:false/);
});

test('Phase 12C candidate history keyset queries preserve 2121 synthetic receipts beyond old caps, offline only',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON');
  for(const file of ['d1-phase9c-exam-publication.sql','d1-phase10a-exam-sessions.sql','d1-phase10b-exam-results.sql'])db.exec(read('serverless/'+file));
  // Candidate indexes are NOT deployed migrations. Use actual immutable table schemas.
  db.exec('CREATE INDEX local_candidate_admin ON phase10_exam_sessions(started_at DESC,session_id ASC); CREATE INDEX local_candidate_student ON phase10_exam_sessions(student_uid,started_at DESC,session_id ASC);');
  const base=1700000000,uid=i=>'student_'+i.toString(16).padStart(32,'0'),sid=i=>'p10_session_'+i.toString(16).padStart(32,'0'),eid=i=>'p9_exam_'+i.toString(16).padStart(32,'0');
  const pub=db.prepare("INSERT INTO phase9_exam_publications VALUES(?,?,1,1,'DEMO',1,'manual','[0]',?, ?, ?,NULL)");
  const session=db.prepare("INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,1,?,?, '[[0,0,1,2,3]]','[null]')");
  const result=db.prepare("INSERT INTO phase10_exam_results VALUES(?,1,'[null]',1,0,0,0,'expired',?)");
  db.exec('BEGIN');
  for(let i=1;i<=101;i++){
   pub.run(eid(i)+':1',eid(i),'[{"text":"2+2?","options":["1","2","3","4"],"correctIndex":3,"explanation":"DEMO"}]',base-100,base-60);
   for(let j=1;j<=21;j++){
    const id=sid((i-1)*21+j),t=base+Math.floor(i/3);
    session.run(id,uid(j),eid(i)+':1',t,t+60);
    result.run(id,t+60);
   }
  }
  db.exec('COMMIT');
  const columns='s.session_id,s.publication_id,s.started_at,r.score_tenths,r.submitted_at';
  const from=' FROM phase10_exam_sessions s LEFT JOIN phase10_exam_results r ON r.session_id=s.session_id';
  const order=' ORDER BY s.started_at DESC,s.session_id ASC';
  function traverse(student){
   const all=[],seen=new Set();
   let cursor=null,pages=0;
   do{
    const where=[],args=[];
    if(student!==null){where.push('s.student_uid=?');args.push(student);}
    if(cursor){where.push('(s.started_at<? OR (s.started_at=? AND s.session_id>?))');args.push(cursor.started_at,cursor.started_at,cursor.session_id);}
    const rows=db.prepare('SELECT '+columns+from+(where.length?' WHERE '+where.join(' AND '):'')+order+' LIMIT 51').all(...args);
    const page=rows.slice(0,50);
    assert.ok(page.length<=50);
    for(const row of page){
     assert.deepEqual(Object.keys(row),['session_id','publication_id','started_at','score_tenths','submitted_at']);
     assert.ok(!seen.has(row.session_id));seen.add(row.session_id);all.push(row);
    }
    cursor=rows.length>50?page.at(-1):null;
    assert.ok(++pages<=50);
   }while(cursor);
   return all;
  }
  // A stable synthetic dataset: exact ordering, ties across page boundaries,
  // no skipped/duplicate receipts; SQL scoping is NOT live role authentication.
  const admin=traverse(null),mine=traverse(uid(1));
  assert.equal(admin.length,2121);assert.equal(mine.length,101);
  assert.deepEqual(admin,db.prepare('SELECT '+columns+from+order).all());
  assert.deepEqual(mine,db.prepare('SELECT '+columns+from+' WHERE s.student_uid=?'+order).all(uid(1)));
  assert.equal(traverse(uid(999)).length,0);
  assert.ok(mine.every(x=>(parseInt(x.session_id.slice(12),16)-1)%21===0));
  assert.equal(db.prepare('SELECT count(*) n FROM phase10_exam_results').get().n,2121);
  assert.equal(db.prepare('SELECT count(*) n FROM phase9_exam_publications').get().n,101);
  assert.throws(()=>db.prepare('DELETE FROM phase10_exam_results WHERE session_id=?').run(sid(1)));
  assert.throws(()=>db.prepare('DELETE FROM phase10_exam_sessions WHERE session_id=?').run(sid(1)));
  assert.equal(db.prepare('SELECT count(*) n FROM phase10_exam_sessions').get().n,2121);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 }finally{db.close();}
});
