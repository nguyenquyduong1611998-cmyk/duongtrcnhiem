// PR138: independent operator journal; no network, remote writes or secrets.
// Keep DB and latest head in separate trusted storage, outside repo and D1 backups.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {openSync,closeSync,lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {reserveCheckpoint131,recoverCheckpoint131} from './phase12b-owner-checkpoint-recovery.mjs';
import {inspectTransferHistory86} from './phase12b-owner-checkpoint-history.mjs';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,PHASE4_PINNED_STAGING_HOST} from '../functions/_shared/phase4-host-guard.mjs';

const tag='preview-owner-journal-v1',zero='0'.repeat(64);
const hex=(x,n)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
const denied=()=>{throw Error('JOURNAL_DENIED');};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const checkpoint=x=>{
 if(typeof x!=='string'||x.length>256)return null;
 const a=x.split(':'),[e,u,t,h]=a,epoch=Number(e),changedAt=Number(t);
 if(a.length!==4||!pos(epoch)||epoch>100||String(epoch)!==e||!pos(changedAt)||String(changedAt)!==t||
    typeof u!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(u)||u.startsWith('student_')||(epoch===1&&u!==ADMIN_UID)||!hex(h,64))return null;
 return {epoch,uid:u,changedAt};
};
const reservation=(r,cp)=>Array.isArray(r)&&r.length===6&&r[0]==='preview-owner-transfer-reservation-v1'&&r[1]===cp&&hex(r[2],32)&&hex(r[3],32)&&
 typeof r[4]==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(r[4])&&!r[4].startsWith('student_')&&r[4]!==checkpoint(cp)?.uid&&
 pos(r[5])&&r[5]>checkpoint(cp)?.changedAt&&checkpoint(cp)?.epoch<100&&(r[4]!==ADMIN_UID||checkpoint(cp)?.epoch>=2);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const shape=s=>exact(s,'build,checkpoint,phase,reservation')&&hex(s.build,40)&&!!checkpoint(s.checkpoint)&&
 (s.phase==='ready'?s.reservation===null:['reserved','claimed'].includes(s.phase)&&reservation(s.reservation,s.checkpoint));
const transition=(a,b)=>{
 if(!shape(b))return false;
 if(!a)return b.phase==='ready';
 if(a.phase==='ready'&&b.phase==='ready')return a.checkpoint===b.checkpoint&&a.build!==b.build;
 if(a.build!==b.build)return false;
 if(a.phase==='ready'&&b.phase==='reserved')return a.checkpoint===b.checkpoint;
 if(a.phase==='reserved'&&b.phase==='claimed')return a.checkpoint===b.checkpoint&&same(a.reservation,b.reservation);
 if(a.phase==='claimed'&&b.phase==='ready'){
  const p=checkpoint(a.checkpoint),n=checkpoint(b.checkpoint);
  return n.epoch===p.epoch+1&&n.uid===a.reservation[4]&&n.changedAt>p.changedAt&&n.changedAt>=a.reservation[5];
 }
 return false;
};
const validHost=host=>host===HOST||host===PHASE4_PINNED_STAGING_HOST;
const anchor=(seq,head,host)=>({format:tag,project:PROJECT_ID,host,seq,head});
const anchorOK=a=>exact(a,'format,head,host,project,seq')&&a.format===tag&&a.project===PROJECT_ID&&validHost(a.host)&&pos(a.seq)&&hex(a.head,64);
const chainHash=(seq,prev,state,host)=>digest([tag,PROJECT_ID,host,seq,prev,state.phase,state.checkpoint,state.build,state.reservation]);
const cpOf=async (rows,host)=>{
 if(!Array.isArray(rows)||rows.length<1||rows.length>99)return null;
 const h=await inspectTransferHistory86({prepare(){return {async all(){return {success:true,results:rows};}}}},{host});
 if(!h||h.changedAt>=Math.floor(Date.now()/1000))return null;
 return [h.epoch,h.uid,h.changedAt,h.historyDigest].join(':');
};
function open(path){
 const st=lstatSync(path);if(!st.isFile()||st.size>16*1024*1024)denied();
 const db=new DatabaseSync(path);
 try{db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;');return db;}
 catch(e){db.close();throw e;}
}
function load(db,expected){
 if(!anchorOK(expected))denied();
 const rows=db.prepare('SELECT seq,prev,state,head FROM journal ORDER BY seq LIMIT 401').all();
 if(!rows.length||rows.length>400)denied();
 let prev=zero,state=null;
 for(let i=0;i<rows.length;i++){
  const row=rows[i],next=JSON.parse(row.state);
  if(row.seq!==i+1||row.prev!==prev||!transition(state,next)||row.head!==chainHash(row.seq,prev,next,expected.host))denied();
  state=next;prev=row.head;
 }
 const a=anchor(rows.length,prev,expected.host);
 if(!same(a,anchor(expected.seq,expected.head,expected.host)))denied();
 return {anchor:a,state};
}
function append(db,previous,state,host=previous?.anchor.host){
 if(!validHost(host)||(previous&&previous.anchor.host!==host))denied();
 const seq=previous?previous.anchor.seq+1:1,prev=previous?previous.anchor.head:zero;
 if(seq>400||!transition(previous?.state??null,state))denied();
 const head=chainHash(seq,prev,state,host);
 db.prepare('INSERT INTO journal(seq,prev,state,head) VALUES(?,?,?,?)').run(seq,prev,JSON.stringify(state),head);
 return {anchor:anchor(seq,head,host),state,authorityGranted:false,configurationChanged:false};
}
const transaction=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const x=fn();db.exec('COMMIT');return x;}catch(e){db.exec('ROLLBACK');throw e;}};
export async function initJournal138(path,{checkpoint:cp,build,confirmation,host=HOST},rows){
 if(!validHost(host)||confirmation!=='INITIALIZE_INDEPENDENT_JOURNAL'||!checkpoint(cp)||!hex(build,40)||await cpOf(rows,host)!==cp)denied();
 // Exclusive creation. An interrupted initialization is not silently reused.
 const fd=openSync(path,'wx',0o600);closeSync(fd);
 const db=open(path);
 try{return transaction(db,()=>{
  db.exec('CREATE TABLE journal(seq INTEGER PRIMARY KEY CHECK(seq>0),prev TEXT NOT NULL,state TEXT NOT NULL,head TEXT NOT NULL UNIQUE); CREATE TRIGGER journal_no_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT,\'append only\'); END; CREATE TRIGGER journal_no_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT,\'append only\'); END;');
  return append(db,null,{phase:'ready',checkpoint:cp,build,reservation:null},host);
 });}finally{db.close();}
}
export function readJournal138(path,expected){
 const db=open(path);try{return load(db,expected);}finally{db.close();}
}
async function mutate(path,expected,make){
 const old=readJournal138(path,expected),next=await make(old.state);
 if(!next)denied();
 const db=open(path);try{return transaction(db,()=>append(db,load(db,expected),next));}finally{db.close();}
}
export async function reserveJournal138(path,expected,intent,rows){
 return mutate(path,expected,async s=>{
  if(s.phase!=='ready'||intent?.checkpoint!==s.checkpoint)return null;
  const r=await reserveCheckpoint131(intent,rows,expected.host);return r?{...s,phase:'reserved',reservation:r}:null;
 });
}
const configOK=(s,c,transfer,host)=>exact(c,'authorityMode,build,checkpoint,floor,host,lock,pilot,reservation')&&
 c.host===host&&c.build===s.build&&c.authorityMode==='draft-write-pilot'&&c.lock==='locked'&&c.checkpoint===s.checkpoint&&c.floor===s.checkpoint&&
 (transfer?c.pilot==='true'&&c.reservation===JSON.stringify(s.reservation):c.pilot==='false'&&c.reservation===null);
export async function claimJournal138(path,expected,config,rows,confirmation){
 return mutate(path,expected,async s=>{
  if(s.phase!=='reserved'||confirmation!=='CLAIM_ONE_TRANSFER'||!configOK(s,config,true,expected.host)||await cpOf(rows,expected.host)!==s.checkpoint)return null;
  return {...s,phase:'claimed'};
 });
}
export async function recoverJournal138(path,expected,rows,confirmation){
 return mutate(path,expected,async s=>{
  if(s.phase!=='claimed'||confirmation!=='RECONCILE_EXACT_RECEIPT')return null;
  const r=await recoverCheckpoint131(s.reservation,rows,expected.host);
  if(!r||r.previousCheckpoint!==s.checkpoint||await cpOf(rows,expected.host)!==r.nextCheckpoint)return null;
  return {...s,phase:'ready',checkpoint:r.nextCheckpoint,reservation:null};
 });
}
// This is an external operator gate, NOT proof of deployed configuration.
// Evidence must come from the actual target and independently reviewed build.
export async function checkJournal138(path,expected,config,rows){
 try{
  const a=readJournal138(path,expected);
  if(a.state.phase!=='ready'||!configOK(a.state,config,false,expected.host)||await cpOf(rows,expected.host)!==a.state.checkpoint)return false;
  const b=readJournal138(path,expected);
  return same(a,b);
 }catch{return false;}
}
export async function approveBuild138(path,expected,build,repo,rows,confirmation){
 return mutate(path,expected,async s=>{
  if(s.phase!=='ready'||!hex(build,40)||build===s.build||confirmation!=='APPROVE_REVIEWED_DESCENDANT'||await cpOf(rows,expected.host)!==s.checkpoint)return null;
  try{
   const opts={cwd:repo,encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']};
   // No tag/ref resolution or shallow/missing history fallback.
   if(execFileSync('git',['rev-parse','--verify',build+'^{commit}'],opts).trim()!==build)return null;
   execFileSync('git',['merge-base','--is-ancestor',s.build,build],opts);
  }catch{return null;}
  return {...s,build};
 });
}
function json(path){
 const st=lstatSync(path);if(!st.isFile()||st.size>1024*1024)denied();
 return JSON.parse(readFileSync(path,'utf8'));
}
async function main(){
 const [action,db,input,snapshot,output,...extra]=process.argv.slice(2);
 if(extra.length||!['init','reserve','claim','recover','check','approve-build'].includes(action)||!db||!input||!snapshot||!output||
 new Set([db,input,snapshot,output].map(x=>resolve(x))).size!==4)denied();
 const p=json(input),rows=json(snapshot);
 // Reserve the output path BEFORE mutation, never overwrite a trusted anchor.
 const fd=openSync(output,'wx',0o600);
 try{
  let result;
  if(action==='init')result=await initJournal138(db,p,rows);
  else if(action==='reserve')result=await reserveJournal138(db,p.anchor,p.intent,rows);
  else if(action==='claim')result=await claimJournal138(db,p.anchor,p.config,rows,p.confirmation);
  else if(action==='recover')result=await recoverJournal138(db,p.anchor,rows,p.confirmation);
  else if(action==='approve-build')result=await approveBuild138(db,p.anchor,p.build,p.repo,rows,p.confirmation);
  else {if(!await checkJournal138(db,p.anchor,p.config,rows))denied();result={consistent:true,authorityGranted:false,configurationChanged:false};}
  writeFileSync(fd,JSON.stringify(result)+'\n',{flush:true});
 }finally{closeSync(fd);}
 console.log('Independent evidence written; retain latest anchor separately. No remote action performed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Journal denied or incomplete. Stop; preserve evidence. Do not replay or overwrite.');process.exitCode=1;});
