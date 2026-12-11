// PR139: explicit non-secret flag allowlists; missing pack preserves legacy config.
// Arrays of enabled names avoid duplicate JSON object keys and type coercion.
export const OWNER_PACK='PHASE12B_OWNER_RUNTIME_CONFIG';
export const UI_PACK='VITE_PHASE12B_UI_CONFIG';
export const PHASE12C_UI_PACK='VITE_PHASE12C_UI_CONFIG';
export const OWNER_FLAGS=Object.freeze([
 'PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED',
 'PHASE8B_OWNER_DRAFT_WRITE_ENABLED',
 'PHASE8B_OWNER_DIRECTORY_RESULTS_ENABLED',
 'PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED',
 'PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED',
 'PHASE8B_OWNER_PUBLISH_ENABLED',
 'PHASE8B_OWNER_OBSERVER_MANAGEMENT_PILOT_ENABLED',
 'PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED',
 'PHASE8B_OWNER_ROLE_DISCOVERY_PILOT_ENABLED',
 'PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED',
 'PHASE8B_OWNER_NOMINATION_TENURE_PILOT_ENABLED'
]);
export const UI_FLAGS=Object.freeze([
 'VITE_PHASE9_STUDENT_CATALOG_UI',
 'VITE_PHASE9_QUESTION_BANK_IMPORT_UI',
 'VITE_PHASE9_QUESTION_BANK_DRAFT_UI',
 'VITE_PHASE9_EXAM_PREVIEW_UI',
 'VITE_PHASE9_EXAM_DRAFT_UI',
 'VITE_PHASE9_EXAM_MANAGE_UI',
 'VITE_PHASE9_EXAM_PUBLICATION_UI',
 'VITE_PHASE10_EXAM_SESSION_UI',
 'VITE_PHASE10_EXAM_SUBMISSION_UI',
 'VITE_PHASE10_ADMIN_RESULTS_UI',
 'VITE_PHASE10_EXAM_POLICY_UI',
 'VITE_PHASE12B_OWNER_WORKSPACE_UI',
 'VITE_PHASE12B_OWNER_ADMIN_UI',
 'VITE_PHASE12B_OWNER_ACCOUNTS_UI',
 'VITE_PHASE12B_OWNER_ROLES_UI',
 'VITE_PHASE12B_OWNER_TRANSFER_UI'
]);
// PR151: separate public UI pack; never include runtime flags or credentials.
export const PHASE12C_UI_FLAGS=Object.freeze([
 'VITE_PHASE12C_STUDENT_HISTORY_UI',
 'VITE_PHASE12C_ADMIN_HISTORY_UI',
 'VITE_PHASE12C_ADMIN_RANGE_UI',
 'VITE_PHASE12C_PUBLICATION_HISTORY_UI',
 'VITE_PHASE12C_STUDENT_CATALOG_UI',
 'VITE_PHASE12C_PUBLICATION_LOOKUP_UI',
 'VITE_PWA_GOOGLE_SAME_ORIGIN'
]);
// PR154: non-secret feature switches only, not authority or prerequisite gates.
export const PHASE12C_RUNTIME_PACK='PHASE12C_RUNTIME_CONFIG';
export const PHASE12C_RUNTIME_FLAGS=Object.freeze([
 'PHASE12C_HISTORY_PAGE_ENABLED',
 'PHASE12C_REPORT_RANGE_ENABLED',
 'PHASE12C_PUBLICATION_PAGE_ENABLED',
 'PHASE12C_STUDENT_CATALOG_PAGE_ENABLED',
 'PHASE12C_PUBLICATION_LOOKUP_ENABLED'
]);
export function normalizePhase12cRuntimeConfig(env){
 const expanded=expand(env,PHASE12C_RUNTIME_PACK,PHASE12C_RUNTIME_FLAGS);
 if(expanded===null)return null;
 return env[PHASE12C_RUNTIME_PACK]===undefined?env:{...env,...expanded};
}
function expand(env,key,flags){
 if(!env||typeof env!=='object')return null;
 if(env[key]===undefined)return {};
 try{
  const raw=env[key];
  if(typeof raw!=='string'||!raw||raw.length>4096)return null;
  const names=JSON.parse(raw);
  if(!Array.isArray(names)||names.length>flags.length||names.some(n=>typeof n!=='string'||!flags.includes(n))||new Set(names).size!==names.length)return null;
  const enabled=new Set(names),out={};
  for(const name of flags){
   const value=enabled.has(name)?'true':'false';
   // Identical overlap is allowed only to stage migration without downtime.
   if(env[name]!==undefined&&env[name]!==value)return null;
   out[name]=value;
  }
  return out;
 }catch{return null;}
}
export function normalizeOwnerRuntimeConfig(env){
 const expanded=expand(env,OWNER_PACK,OWNER_FLAGS);
 if(expanded===null)return null;
 // Never mutate bindings or normalize authority mode, lock, checkpoint, floor,
 // transfer pilot/reservation, host, service accounts or secrets.
 return env[OWNER_PACK]===undefined?env:{...env,...expanded};
}
export function packedUiDefines(env){
 const expanded=expand(env,UI_PACK,UI_FLAGS);
 // Fail the build rather than silently enable legacy UI after a bad pack.
 if(expanded===null)throw Error('INVALID_PHASE12B_UI_CONFIG');
 const phase12c=expand(env,PHASE12C_UI_PACK,PHASE12C_UI_FLAGS);
 if(phase12c===null)throw Error('INVALID_PHASE12C_UI_CONFIG');
 return Object.fromEntries(Object.entries({...expanded,...phase12c}).map(([k,v])=>['import.meta.env.'+k,JSON.stringify(v)]));
}
