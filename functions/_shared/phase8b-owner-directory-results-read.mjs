// PR77: read-only pilot, with an independent opt-in; never grant write access.
import {json} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {verifyOwnerDraftWriteContext} from './phase8b-owner-runtime-diagnostic.mjs';
export const ownerDirectoryResultsPilot=env=>env?.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&
 env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED==='true'&&env.PHASE8B_OWNER_DIRECTORY_RESULTS_ENABLED==='true';

// Only server-owned, fixed SELECT strings and bind parameters are supplied.
// The sentinel distinguishes denied access from an authorized empty result.
// Outer order is explicit; LIMIT/OFFSET are in the original inner query.
export async function readOwnerDirectoryRows(db,sql,params,order,fence){
 const args=ownerDraftFenceBindings(fence);
 if(!args||!db?.prepare)return null;
 const result=await db.prepare('SELECT r.*, a.allowed AS owner_read_allowed FROM (SELECT 1 AS allowed WHERE '+OWNER_FENCE+') a LEFT JOIN ('+sql+') r ON 1=1'+(order?' ORDER BY '+order:'')).bind(...args,...params).all();
 const t=Math.floor(Date.now()/1000);
 if(result?.success!==true||!Array.isArray(result.results)||!result.results.length||t<fence.notBefore||t>fence.deadline)return null;
 const rows=result.results;
 if(rows.some(r=>r.owner_read_allowed!==1))return null;
 const strip=({owner_read_allowed,...row})=>row;
 const clean=rows.map(strip);
 if(clean.length===1&&Object.values(clean[0]).every(v=>v===null))return [];
 return clean;
}
// Exact request shape is checked before issuing any business query.
export async function verifyOwnerDirectoryRead(request,env,data,actions,requireFresh=false){
 if(!ownerDirectoryResultsPilot(env)||!data||typeof data!=='object'||Array.isArray(data))return null;
 const fields=Object.hasOwn(actions,data.action)?actions[data.action]:null;
 if(!fields||Object.keys(data).sort().join(',')!==[...fields,'proof'].sort().join(','))return null;
 const {proof,...payload}=data;
 const fence=await verifyOwnerDraftWriteContext(request,env,proof,requireFresh);
 return fence?{payload,fence}:null;
}
export const ownerReadDenied=()=>json({error:'ADMIN_AUTH_REQUIRED'},403);
