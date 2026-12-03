import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Miniflare} from 'miniflare';

// Test-only synthetic local D1 bindings. No Cloudflare account or live D1 IDs.
const source=readFileSync(new URL('./phase8b-owner-bootstrap-once.sql',import.meta.url),'utf8');
const statements=source.split('\n').filter(line=>!line.trimStart().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);
assert.equal(statements.length,2);
assert.match(statements[0],/^CREATE TABLE preview_owner_authority\s*\(/);
assert.match(statements[1],/^INSERT INTO preview_owner_authority\(/);
const expectedUid='aV2S9WYo4tg8XZQSE9snzjeBU203';
const digest=createHash('sha256').update(source).digest('hex');
const migration='synthetic-owner-bootstrap-v1';
const receiptSQL='INSERT INTO synthetic_migration_receipts (migration_id,script_digest) VALUES (?,?)';
const schema=async db=>Number((await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='preview_owner_authority'").first()).n);
const owner=async db=>(await db.prepare('SELECT * FROM preview_owner_authority ORDER BY singleton_id').all()).results;
const receipts=async db=>(await db.prepare('SELECT * FROM synthetic_migration_receipts ORDER BY migration_id').all()).results;
const unrelated=async db=>(await db.prepare('SELECT * FROM synthetic_existing_data ORDER BY id').all()).results;

async function prepareBaseline(db){
  await db.batch([
    db.prepare('CREATE TABLE synthetic_migration_receipts (migration_id TEXT PRIMARY KEY NOT NULL, script_digest TEXT NOT NULL)'),
    db.prepare('CREATE TABLE synthetic_existing_data (id INTEGER PRIMARY KEY, value TEXT NOT NULL)'),
    db.prepare("INSERT INTO synthetic_existing_data VALUES (1,'unchanged')")
  ]);
}
async function fixture(fn){
  const mf=new Miniflare({
    modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",
    host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',
    d1Persist:false,
    d1Databases:{TARGET:'00000000-0000-4000-8000-000000000065',CONTROL:'00000000-0000-4000-8000-000000000066'}
  });
  try{
    const target=await mf.getD1Database('TARGET'),control=await mf.getD1Database('CONTROL');
    await prepareBaseline(target);await prepareBaseline(control);
    await fn(target,control);
  }finally{await mf.dispose();}
}
// D1 handles the transaction. No explicit BEGIN/COMMIT or remote CLI.
async function apply(db,{insert=statements[1],extra=[]}={}){
  return db.batch([
    db.prepare(statements[0]),
    db.prepare(insert),
    db.prepare(receiptSQL).bind(migration,digest),
    ...extra.map(q=>db.prepare(q))
  ]);
}
async function assertAbsent(db){
  assert.equal(await schema(db),0);
  assert.deepEqual(await receipts(db),[]);
  assert.deepEqual(await unrelated(db),[{id:1,value:'unchanged'}]);
}

test('D1 batch commits schema, singleton epoch one and receipt together; separate binding untouched',async()=>fixture(async(db,control)=>{
  const results=await apply(db);
  assert.equal(results.length,3);
  assert.ok(results.every(r=>r.success===true));
  const rows=await owner(db);
  assert.equal(rows.length,1);
  assert.equal(rows[0].singleton_id,1);
  assert.equal(rows[0].owner_uid,expectedUid);
  assert.equal(rows[0].authority_epoch,1);
  assert.ok(Number.isSafeInteger(rows[0].changed_at)&&rows[0].changed_at>0);
  assert.deepEqual(await receipts(db),[{migration_id:migration,script_digest:digest}]);
  assert.deepEqual(await unrelated(db),[{id:1,value:'unchanged'}]);
  await assertAbsent(control);
}));

test('D1 batch rolls back CREATE when seed violates owner UID constraint',async()=>fixture(async(db)=>{
  const invalid=statements[1].replace(expectedUid,'student_invalid');
  assert.notEqual(invalid,statements[1]);
  await assert.rejects(()=>apply(db,{insert:invalid}));
  await assertAbsent(db);
}));

test('D1 batch rolls back schema, seed, receipt and earlier unrelated write after late error',async()=>fixture(async(db)=>{
  await assert.rejects(()=>apply(db,{extra:[
    "UPDATE synthetic_existing_data SET value='must roll back' WHERE id=1",
    "INSERT INTO synthetic_existing_data VALUES (1,'duplicate key')"
  ]}));
  await assertAbsent(db);
}));

test('D1 batch refuses replay even after Owner epoch changes or row disappears',async()=>fixture(async(db)=>{
  await apply(db);
  const baseline=await owner(db);
  await assert.rejects(()=>apply(db));
  assert.deepEqual(await owner(db),baseline);
  await db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2').bind('syntheticFutureOwner').run();
  const changed=await owner(db);
  await assert.rejects(()=>apply(db));
  assert.deepEqual(await owner(db),changed);
  await db.prepare('DELETE FROM preview_owner_authority').run();
  await assert.rejects(()=>apply(db));
  assert.deepEqual(await owner(db),[]);
  assert.deepEqual(await receipts(db),[{migration_id:migration,script_digest:digest}]);
}));

test('receipt collision rolls back recreated authority table when original table was dropped',async()=>fixture(async(db)=>{
  await apply(db);
  await db.prepare('DROP TABLE preview_owner_authority').run();
  const before=await receipts(db);
  await assert.rejects(()=>apply(db));
  assert.equal(await schema(db),0);
  assert.deepEqual(await receipts(db),before);
  assert.deepEqual(await unrelated(db),[{id:1,value:'unchanged'}]);
}));

test('pre-existing malformed table fails without repair, receipt insertion or unrelated data change',async()=>fixture(async(db)=>{
  await db.batch([db.prepare('CREATE TABLE preview_owner_authority (sentinel TEXT)'),db.prepare("INSERT INTO preview_owner_authority VALUES ('keep')")]);
  await assert.rejects(()=>apply(db));
  assert.deepEqual((await db.prepare('SELECT * FROM preview_owner_authority').all()).results,[{sentinel:'keep'}]);
  assert.deepEqual(await receipts(db),[]);
  assert.deepEqual(await unrelated(db),[{id:1,value:'unchanged'}]);
}));
