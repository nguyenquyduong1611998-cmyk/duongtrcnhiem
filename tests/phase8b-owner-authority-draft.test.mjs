import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {ADMIN_UID} from '../functions/_shared/auth.mjs';
import {inspectBootstrapAuthorityDraft} from '../functions/_shared/phase8b-owner-authority-draft.mjs';

const sql=readFileSync('serverless/d1-phase8b-preview-owner-authority-draft.sql','utf8');
const other='syntheticFutureOwner';
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  const db={prepare(q){return {bind(...args){return {async first(){return sqlite.prepare(q).get(...args)??null;}};}};}};
  return {sqlite,db};
}
test('singleton draft initializes only bootstrap; rerun never changes ownership or epoch',async()=>{
  const {sqlite,db}=fixture();
  try{
    assert.equal(await inspectBootstrapAuthorityDraft(db),null);
    sqlite.exec(sql);
    const baseline=sqlite.prepare('SELECT * FROM preview_owner_authority').get();
    assert.equal(baseline.owner_uid,ADMIN_UID);
    assert.equal(baseline.authority_epoch,1);
    assert.deepEqual(await inspectBootstrapAuthorityDraft(db),{bootstrapConsistent:true,authorityEpoch:1});
    for(const args of [[2,other,1,1],[1,other,1,1],[0,other,1,1]])assert.throws(()=>sqlite.prepare('INSERT INTO preview_owner_authority VALUES (?,?,?,?)').run(...args));
    for(const uid of ['','student_'+'a'.repeat(32),'bad uid','a'.repeat(129)])assert.throws(()=>sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?').run(uid));
    for(const epoch of [0,-1,1.5,9007199254740992])assert.throws(()=>sqlite.prepare('UPDATE preview_owner_authority SET authority_epoch=?').run(epoch));
    assert.throws(()=>sqlite.exec('UPDATE preview_owner_authority SET changed_at=0'));
    sqlite.exec(sql);
    assert.deepEqual(sqlite.prepare('SELECT * FROM preview_owner_authority').get(),baseline);
    // Simulate an altered row OFFLINE; this is not a transfer implementation.
    sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2').run(other);
    const changed=sqlite.prepare('SELECT * FROM preview_owner_authority').get();
    assert.equal(await inspectBootstrapAuthorityDraft(db),null);
    sqlite.exec(sql);
    assert.deepEqual(sqlite.prepare('SELECT * FROM preview_owner_authority').get(),changed);
    sqlite.exec('DELETE FROM preview_owner_authority');
    assert.equal(await inspectBootstrapAuthorityDraft(db),null);
  }finally{sqlite.close();}
});
test('read-only check rejects missing DB, unavailable query and malformed results',async()=>{
  assert.equal(await inspectBootstrapAuthorityDraft(null),null);
  assert.equal(await inspectBootstrapAuthorityDraft({prepare(){throw Error('unavailable');}}),null);
  for(const row of [null,{singleton_id:1,owner_uid:ADMIN_UID,authority_epoch:1,changed_at:0},{singleton_id:1,owner_uid:ADMIN_UID,authority_epoch:'1',changed_at:1},{singleton_id:2,owner_uid:ADMIN_UID,authority_epoch:1,changed_at:1},{singleton_id:1,owner_uid:other,authority_epoch:1,changed_at:1}]){
    assert.equal(await inspectBootstrapAuthorityDraft({prepare(){return {bind(){return {async first(){return row;}};}};}}),null);
  }
});
test('draft leaves existing observer and nomination tables untouched',()=>{
  const {sqlite}=fixture();
  try{
    for(const p of ['google-admin-roles','google-admin-invites','owner-nominations'])sqlite.exec(readFileSync('serverless/d1-phase8b-preview-'+p+'.sql','utf8'));
    sqlite.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',0,?,?)").run(other,ADMIN_UID,1);
    sqlite.prepare("INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at,state,candidate_uid,accepted_at) VALUES (?,?,?,?,?,?,'cancelled',?,?)").run('a'.repeat(32),'b'.repeat(64),'c'.repeat(64),ADMIN_UID,1,1801,other,2);
    const tables=['preview_google_admin_roles','preview_google_admin_invites','preview_owner_nominations'];
    const snapshot=()=>tables.map(t=>({rows:sqlite.prepare('SELECT * FROM '+t).all(),schema:sqlite.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(t)}));
    const before=snapshot();sqlite.exec(sql);assert.deepEqual(snapshot(),before);
  }finally{sqlite.close();}
});
function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]);}
test('offline fixtures stay isolated; only reviewed runtime diagnostic and draft SQL may access authority',()=>{
  for(const p of [...walk('functions'),...walk('src')]){
    if(!/\.(mjs|js|ts|tsx)$/.test(p))continue;
    // Only these exact isolated modules may read the draft authority table.
    // All application/API imports of either remain forbidden.
    if(p===join('functions','_shared','phase8b-owner-runtime-diagnostic.mjs')){
      assert.match(readFileSync(p,'utf8'),/authorityGranted:false/);
      assert.doesNotMatch(readFileSync(p,'utf8'),/\.run\(|\.batch\(|phase8b-owner-authority-shadow|phase8b-owner-fresh-auth|phase8b-owner-account-lookup|phase8b-owner-epoch-fence|phase8b-owner-transfer-atomic/);
      continue;
    }
    if(p===join('functions','_shared','phase8b-owner-authority-draft.mjs')||
       p===join('functions','_shared','phase8b-owner-authority-shadow.mjs'))continue;
    let source=readFileSync(p,'utf8');
    if(p===join('functions','_shared','phase8b-owner-cutover-lock.mjs')){
      assert.equal((source.match(/preview_owner_authority/g)||[]).length,1);
      assert.match(source,/FROM preview_owner_authority a LEFT JOIN preview_owner_transfer_receipts r ON 1=1/);
      assert.match(source,/ORDER BY r.new_epoch LIMIT 101/);
      assert.doesNotMatch(source,/\.run\(|\.batch\(|INSERT INTO|UPDATE preview_owner|DELETE FROM/);
      source=source.replaceAll('preview_owner_authority','reviewed_authority_reference');
    }
    if(p===join('functions','_shared','phase8b-owner-role-discovery.mjs')){
      assert.equal((source.match(/preview_owner_authority/g)||[]).length,1);
      assert.match(source,/SELECT singleton_id,owner_uid,authority_epoch,changed_at FROM preview_owner_authority LIMIT 2/);
      assert.match(source,/authorityGranted:false/);
      assert.doesNotMatch(source,/\.run\(|\.batch\(/);
      source=source.replaceAll('preview_owner_authority','reviewed_authority_reference');
    }
    if(p===join('functions','_shared','phase6-synthetic-admin-drafts.mjs')){
      assert.match(source,/export const OWNER_FENCE=`\(SELECT COUNT\(\*\) FROM preview_owner_authority\)=1/);
      assert.equal((source.match(/\$\{OWNER_FENCE\}/g)||[]).length,3);
      assert.match(source,/WHERE singleton_id=1 AND owner_uid=\? AND authority_epoch=\? AND changed_at=\?/);
      assert.equal((source.match(/preview_owner_authority/g)||[]).length,2);
      source=source.replaceAll('preview_owner_authority','reviewed_authority_reference');
    }
    assert.doesNotMatch(source,/preview_owner_authority|inspectBootstrapAuthorityDraft|phase8b-owner-authority-draft|inspectPreviewOwnerAuthorityShadow|phase8b-owner-authority-shadow|PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED|inspectFreshOwner|phase8b-owner-fresh-auth|lookupOwnerAccount|phase8b-owner-account-lookup|phase8b-owner-epoch-fence|issueOwnerEpochProof|inspectOwnerEpochProof|rehearseFencedOwnerWrite|synthetic_owner_audit|synthetic_owner_data|phase8b-owner-transfer-atomic|rehearseOwnerTransfer|synthetic_owner_transfer_receipts/,p);
  }
  for(const p of ['auth/admin/demo','auth/admin/unit-accounts','demo-quiz/admin','demo-quiz/preflight','phase5/attempts/admin','phase6/admin/drafts','phase6/admin/publish','phase6/results/admin','phase7/preflight']){
    assert.match(readFileSync('functions/api/'+p+'.js','utf8'),/verifiedGoogleAdmin\(request\)/,p);
  }
  assert.match(readFileSync('functions/_shared/auth.mjs','utf8'),/verifiedGoogleIdentity\(request,ADMIN_UID\)/);
});
