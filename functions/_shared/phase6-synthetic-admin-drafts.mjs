// Phase 6B: isolated Google Admin CRUD of synthetic arithmetic drafts only.
// Every DB query is server-only; no Firebase UID, student data, real question,
// answer key, publishing operation or Phase 4/5 table is accepted here.
import {json} from './auth.mjs';

const DRAFT_ID=/^p6_demo_[a-f0-9]{32}$/;
const TITLES=Object.freeze({
  basic:'Toán học DEMO - Cơ bản',
  practice:'Toán học DEMO - Luyện tập',
  challenge:'Toán học DEMO - Thử thách',
});
const TEMPLATES=Object.freeze({
  sum_2_2:{text:'2 + 2 = ?',options:['3','4','5','6'],correctIndex:1},
  sum_3_5:{text:'3 + 5 = ?',options:['6','7','8','9'],correctIndex:2},
  sum_7_8:{text:'7 + 8 = ?',options:['14','15','16','17'],correctIndex:1},
  minus_10_3:{text:'10 - 3 = ?',options:['5','6','7','8'],correctIndex:2},
});
const MARKER='PHASE6_SYNTHETIC_DRAFT';
const MAX_DRAFTS=100,MAX_QUESTIONS=12;
const SQL_LIST='SELECT draft_id,title_code,minutes,templates_json,version,created_at,updated_at,marker FROM phase6_admin_drafts ORDER BY updated_at DESC,draft_id ASC LIMIT 101';
const SQL_GET='SELECT draft_id,title_code,minutes,templates_json,version,created_at,updated_at,marker FROM phase6_admin_drafts WHERE draft_id=? LIMIT 1';
const SQL_INSERT="INSERT INTO phase6_admin_drafts (draft_id,title_code,minutes,templates_json,version,created_at,updated_at,marker) SELECT ?,?,?,'[]',1,?,?,'PHASE6_SYNTHETIC_DRAFT' WHERE (SELECT count(*) FROM phase6_admin_drafts)<100";
const SQL_SAVE='UPDATE phase6_admin_drafts SET title_code=?,minutes=?,templates_json=?,version=version+1,updated_at=? WHERE draft_id=? AND version=?';
const SQL_DELETE='DELETE FROM phase6_admin_drafts WHERE draft_id=? AND version=?';

function exact(raw,keys){
  return raw!==null&&typeof raw==='object'&&!Array.isArray(raw)&&
    Object.keys(raw).sort().join(',')===keys.slice().sort().join(',');
}
function safeMinutes(value){return Number.isSafeInteger(value)&&value>=1&&value<=240;}
function safeVersion(value){return Number.isSafeInteger(value)&&value>=1&&value<=100000;}
function safeTitle(code){return typeof code==='string'&&Object.hasOwn(TITLES,code);}
function safeTemplates(raw){
  return Array.isArray(raw)&&raw.length<=MAX_QUESTIONS&&
    raw.every(code=>typeof code==='string'&&Object.hasOwn(TEMPLATES,code));
}
function validId(id){return typeof id==='string'&&DRAFT_ID.test(id);}
function timestamp(){return Math.floor(Date.now()/1000);}
function publicDraft(row,includeQuestions=false){
  if(!row||!validId(row.draft_id)||!safeTitle(row.title_code)||
     !safeMinutes(row.minutes)||!safeVersion(row.version)||
     !Number.isSafeInteger(row.created_at)||row.created_at<=0||
     !Number.isSafeInteger(row.updated_at)||row.updated_at<row.created_at||
     row.marker!==MARKER)
    throw new Error('PHASE6_DRAFT_ROW_INVALID');
  let templates;
  try{templates=JSON.parse(row.templates_json);}catch{throw new Error('PHASE6_DRAFT_TEMPLATES_INVALID');}
  if(!safeTemplates(templates))throw new Error('PHASE6_DRAFT_TEMPLATES_INVALID');
  const projected={
    draftId:row.draft_id,titleCode:row.title_code,title:TITLES[row.title_code],
    minutes:row.minutes,questionCount:templates.length,version:row.version,
    createdAt:row.created_at,updatedAt:row.updated_at,status:'draft',
  };
  if(includeQuestions){
    projected.templates=templates;
    projected.questions=templates.map((code,index)=>({
      id:'q'+(index+1),templateCode:code,
      text:TEMPLATES[code].text,options:[...TEMPLATES[code].options],
    }));
  }
  return projected;
}
async function findDraft(db,id){
  return db.prepare(SQL_GET).bind(id).first();
}
function changed(result){
  if(result?.success!==true||!Number.isSafeInteger(result.meta?.changes)||
     result.meta.changes<0)
    throw new Error('PHASE6_D1_WRITE_UNCONFIRMED');
  // Cloudflare D1 meta.changes is based on sqlite3_total_changes(): the single
  // draft INSERT/UPDATE/DELETE also writes one audit event via an AFTER trigger.
  // SQLite adapters reporting only direct changes return 1; D1 may return 2.
  // The draft PK + version predicates cap the direct write at exactly one row.
  if(result.meta.changes>2)throw new Error('PHASE6_D1_WRITE_UNEXPECTED');
  return result.meta.changes>=1;
}

export async function handlePhase6SyntheticAdminDrafts(db,data){
  if(!db?.prepare||!data||typeof data!=='object'||Array.isArray(data))
    return json({error:'INVALID_REQUEST'},400);

  if(exact(data,['action'])&&data.action==='list'){
    const rows=await db.prepare(SQL_LIST).all();
    if(!Array.isArray(rows?.results)||rows.results.length>MAX_DRAFTS)
      throw new Error('PHASE6_DRAFT_LIST_INVALID');
    return json({mode:'phase6-synthetic-admin-drafts',
      drafts:rows.results.map(row=>publicDraft(row))});
  }

  if(exact(data,['action','draftId'])&&data.action==='get'){
    if(!validId(data.draftId))return json({error:'INVALID_REQUEST'},400);
    const row=await findDraft(db,data.draftId);
    return row?json({draft:publicDraft(row,true)}):json({error:'NOT_FOUND'},404);
  }

  if(exact(data,['action','titleCode','minutes'])&&data.action==='create'){
    if(!safeTitle(data.titleCode)||!safeMinutes(data.minutes))
      return json({error:'INVALID_REQUEST'},400);
    const draftId='p6_demo_'+crypto.randomUUID().replaceAll('-','');
    const now=timestamp();
    const inserted=await db.prepare(SQL_INSERT)
      .bind(draftId,data.titleCode,data.minutes,now,now).run();
    if(!changed(inserted))return json({error:'DRAFT_LIMIT_REACHED'},409);
    const row=await findDraft(db,draftId);
    if(!row)throw new Error('PHASE6_DRAFT_NOT_PERSISTED');
    return json({draft:publicDraft(row,true)},201);
  }

  if(exact(data,['action','draftId','version','titleCode','minutes','templates'])&&
     data.action==='save'){
    if(!validId(data.draftId)||!safeVersion(data.version)||
       !safeTitle(data.titleCode)||!safeMinutes(data.minutes)||
       !safeTemplates(data.templates))
      return json({error:'INVALID_REQUEST'},400);
    const updated=await db.prepare(SQL_SAVE)
      .bind(data.titleCode,data.minutes,JSON.stringify(data.templates),
        timestamp(),data.draftId,data.version).run();
    if(!changed(updated))return json({error:'VERSION_CONFLICT'},409);
    const row=await findDraft(db,data.draftId);
    if(!row)throw new Error('PHASE6_DRAFT_NOT_PERSISTED');
    return json({draft:publicDraft(row,true)});
  }

  if(exact(data,['action','draftId','version'])&&data.action==='delete'){
    if(!validId(data.draftId)||!safeVersion(data.version))
      return json({error:'INVALID_REQUEST'},400);
    const removed=await db.prepare(SQL_DELETE)
      .bind(data.draftId,data.version).run();
    if(!changed(removed))return json({error:'VERSION_CONFLICT'},409);
    return json({deleted:true,draftId:data.draftId});
  }

  // Explicitly no "publish", "submit", "import", arbitrary question text,
  // student UID, answer key, correctIndex, or scoring endpoint.
  return json({error:'INVALID_REQUEST'},400);
}

// Server-only Phase 6C adapter: validates DB rows and returns fixed math facts.
export function validatePhase6SyntheticPublishDraft(row) {
  return publicDraft(row,true);
}
export function privatePhase6SyntheticTemplate(code) {
  if(typeof code!=='string'||!Object.hasOwn(TEMPLATES,code))
    throw new Error('PHASE6_TEMPLATE_NOT_ALLOWED');
  const t=TEMPLATES[code];
  return {text:t.text,options:[...t.options],correctIndex:t.correctIndex};
}

export const PHASE6_SYNTHETIC_TITLES=Object.keys(TITLES);
export const PHASE6_SYNTHETIC_TEMPLATES=Object.keys(TEMPLATES);

// PR75: restricted pilot mutations. Fence values come only from fresh
// server verification. Every mutation tests the authority tuple and clock
// inside the same statement as the existing audit trigger.
export const OWNER_FENCE=`(SELECT COUNT(*) FROM preview_owner_authority)=1
    AND EXISTS(SELECT 1 FROM preview_owner_authority
      WHERE singleton_id=1 AND owner_uid=? AND authority_epoch=? AND changed_at=?)
    AND unixepoch() BETWEEN ? AND ?`;
const SQL_FENCED_SAVE=`UPDATE phase6_admin_drafts
  SET title_code=?,minutes=?,templates_json=?,version=version+1,updated_at=unixepoch()
  WHERE draft_id=? AND version=? AND marker='PHASE6_SYNTHETIC_DRAFT'
    AND updated_at<=unixepoch() AND created_at<=unixepoch() AND ${OWNER_FENCE}`;
const SQL_FENCED_CREATE=`INSERT INTO phase6_admin_drafts
  (draft_id,title_code,minutes,templates_json,version,created_at,updated_at,marker)
  SELECT ?,?,?,'[]',1,unixepoch(),unixepoch(),'PHASE6_SYNTHETIC_DRAFT'
  WHERE (SELECT COUNT(*) FROM phase6_admin_drafts)<100
    AND NOT EXISTS(SELECT 1 FROM phase6_admin_drafts WHERE draft_id=?)
    AND NOT EXISTS(SELECT 1 FROM phase6_admin_draft_events WHERE draft_id=?)
    AND ${OWNER_FENCE}`;
const SQL_FENCED_DELETE=`DELETE FROM phase6_admin_drafts
  WHERE draft_id=? AND version=? AND marker='PHASE6_SYNTHETIC_DRAFT'
    AND updated_at<=unixepoch() AND created_at<=unixepoch() AND ${OWNER_FENCE}`;
export function ownerDraftFenceBindings(fence){
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  if(!fence||typeof fence.uid!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(fence.uid)||fence.uid.startsWith('student_')||
    ![fence.epoch,fence.changedAt,fence.notBefore,fence.deadline].every(positive)||
    fence.changedAt>=fence.notBefore||fence.deadline<fence.notBefore||
    fence.deadline-fence.notBefore>5)return null;
  return [fence.uid,fence.epoch,fence.changedAt,fence.notBefore,fence.deadline];
}
// One SELECT with a sentinel row distinguishes an authorized empty result
// from a failed authority predicate. Never read unguarded then filter in JS.
export async function readOwnerFencedDraftRows(db,fence,id){
  const args=ownerDraftFenceBindings(fence);
  if(!db?.prepare||!args||(id!==undefined&&!validId(id)))return null;
  const query=id===undefined?SQL_LIST:SQL_GET;
  const r=await db.prepare('SELECT d.* FROM (SELECT 1 AS allowed WHERE '+OWNER_FENCE+') a LEFT JOIN ('+query+') d ON 1=1 ORDER BY d.updated_at DESC,d.draft_id ASC')
    .bind(...args,...(id===undefined?[]:[id])).all();
  const t=timestamp();
  if(r?.success!==true||!Array.isArray(r.results)||!r.results.length||t<fence.notBefore||t>fence.deadline)return null;
  if(r.results.length===1&&r.results[0].draft_id===null)return [];
  if(r.results.length>(id===undefined?MAX_DRAFTS:1)||r.results.some(row=>!validId(row.draft_id)))return null;
  return r.results;
}
export async function readOwnerFencedSyntheticDraft(db,data,fence){
  const list=exact(data,['action'])&&data.action==='list';
  const get=exact(data,['action','draftId'])&&data.action==='get'&&validId(data.draftId);
  if(!list&&!get)return json({error:'INVALID_REQUEST'},400);
  const rows=await readOwnerFencedDraftRows(db,fence,list?undefined:data.draftId);
  if(!rows)return json({error:'ADMIN_AUTH_REQUIRED'},403);
  if(list)return json({mode:'phase6-synthetic-admin-drafts',drafts:rows.map(row=>publicDraft(row))});
  return rows.length?json({draft:publicDraft(rows[0],true)}):json({error:'NOT_FOUND'},404);
}
export async function mutateOwnerFencedSyntheticDraft(db,data,fence){
  const args=ownerDraftFenceBindings(fence);
  if(!db?.prepare||!args)return json({error:'ADMIN_AUTH_REQUIRED'},403);
  const conflict=()=>json({error:'OWNER_OR_VERSION_CONFLICT'},409);
  const invalid=()=>json({error:'INVALID_REQUEST'},400);
  if(!validId(data?.draftId))return invalid();
  if(exact(data,['action','draftId','titleCode','minutes'])&&data.action==='create'){
    if(!safeTitle(data.titleCode)||!safeMinutes(data.minutes))return invalid();
    // Client-generated draft ID is stable across retries. Never recreate an
    // ID with existing audit history, including after deletion.
    const result=await db.prepare(SQL_FENCED_CREATE).bind(data.draftId,data.titleCode,data.minutes,
      data.draftId,data.draftId,...args).run();
    return changed(result)?json({mode:'owner-draft-write-pilot',created:true,draftId:data.draftId,version:1},201):conflict();
  }
  if(exact(data,['action','draftId','version','titleCode','minutes','templates'])&&data.action==='save'){
    if(!safeVersion(data.version)||data.version>=100000||!safeTitle(data.titleCode)||
      !safeMinutes(data.minutes)||!safeTemplates(data.templates))return invalid();
    const result=await db.prepare(SQL_FENCED_SAVE).bind(data.titleCode,data.minutes,JSON.stringify(data.templates),
      data.draftId,data.version,...args).run();
    return changed(result)?json({mode:'owner-draft-write-pilot',saved:true,draftId:data.draftId,version:data.version+1}):conflict();
  }
  if(exact(data,['action','draftId','version'])&&data.action==='delete'){
    if(!safeVersion(data.version))return invalid();
    const result=await db.prepare(SQL_FENCED_DELETE).bind(data.draftId,data.version,...args).run();
    return changed(result)?json({mode:'owner-draft-write-pilot',deleted:true,draftId:data.draftId}):conflict();
  }
  return invalid();
}
