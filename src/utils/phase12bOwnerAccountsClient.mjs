// PR135: exact locked Owner account contracts, never use legacy admin fetch.
const paths={demo:'/api/auth/admin/demo',unit:'/api/auth/admin/unit-accounts'};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
const name=(kind,x)=>typeof x==='string'&&(kind==='demo'?/^test_hv_[a-f0-9]{12}$/:/^test_unit_[a-f0-9]{12}$/).test(x);
const version=(kind,x)=>Number.isSafeInteger(x)&&x>=(kind==='demo'?0:1)&&x<=2147483647;
export const validCustomStudentLoginName=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{2,39}$/.test(x)&&!x.startsWith('test_hv_')&&!x.startsWith('test_unit_')&&!['owner','admin','observer'].includes(x);
export const validCustomStudentPassword=x=>typeof x==='string'&&x.length>=12&&x.length<=128&&x===x.trim()&&!/[\u0000-\u0020\u007f-\u009f]/u.test(x);
const password=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{24}$/.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300799;
const bad=()=>{throw Error('BAD_RESPONSE');};
/** @typedef {'demo'|'unit'} AccountKind */
/** @typedef {{username:string,loginName?:string,passwordResetPending?:boolean,active:boolean,version:number,createdAt:number,managed:boolean,hasExamData:boolean,resetRequired:boolean}} AccountRow */
/** @typedef {{action:'list'|'create'}|{action:'create-custom',password:string}|{action:'create-named',loginName:string,password:string}|{action:'rename',username:string,expectedVersion:number,loginName:string}|{action:'reset-managed-password',username:string,expectedVersion:number,password:string}|{action:'lock'|'unlock'|'reset-password'|'delete',username:string,expectedVersion:number}} AccountAction */
/** @typedef {{username:string,password:string,kind:AccountKind}} Credential */
function row(kind,x){
 if(!name(kind,x?.username)||typeof x.active!=='boolean'||!stamp(x.createdAt))return bad();
 if(kind==='demo'){
  const keys='active,createdAt,credentialVersion,hasExamData'+(Object.hasOwn(x,'loginName')?',loginName':'')+',managedCredential'+(Object.hasOwn(x,'passwordResetPending')?',passwordResetPending':'')+',username';
  if(!exact(x,keys)||(Object.hasOwn(x,'loginName')&&(!validCustomStudentLoginName(x.loginName)||x.managedCredential!==true))||(Object.hasOwn(x,'passwordResetPending')&&(x.passwordResetPending!==true||x.active!==false||x.managedCredential!==true))||!version(kind,x.credentialVersion)||typeof x.hasExamData!=='boolean'||typeof x.managedCredential!=='boolean')return bad();
  return {username:x.username,...(x.loginName?{loginName:x.loginName}:{}),...(x.passwordResetPending?{passwordResetPending:true}:{}),active:x.active,version:x.credentialVersion,createdAt:x.createdAt,managed:x.managedCredential,hasExamData:x.hasExamData,resetRequired:false};
 }
 if(!exact(x,'active,authVersion,createdAt,passwordResetRequired,role,username')||x.role!=='student'||!version(kind,x.authVersion)||typeof x.passwordResetRequired!=='boolean')return bad();
 return {username:x.username,active:x.active,version:x.authVersion,createdAt:x.createdAt,managed:false,hasExamData:false,resetRequired:x.passwordResetRequired};
}
/** @param {AccountKind} kind @param {any} x @returns {{rows:AccountRow[],truncated:boolean}} */
export function decodeOwnerAccounts(kind,x){
 if(!Object.hasOwn(paths,kind)||!exact(x,kind==='demo'?'accounts,mode,truncated':'accounts,mode')||x.mode!=='synthetic-only'||!Array.isArray(x.accounts)||x.accounts.length>50||kind==='demo'&&typeof x.truncated!=='boolean')return bad();
 const rows=x.accounts.map(r=>row(kind,r));
 if(new Set(rows.map(r=>r.username)).size!==rows.length)return bad();
 return {rows,truncated:kind==='demo'?x.truncated:rows.length===50};
}
/** @param {AccountKind} kind @param {AccountAction} body @param {any} x @returns {Credential|null} */
export function decodeOwnerAccountReceipt(kind,body,x){
 if(!Object.hasOwn(paths,kind)||x?.mode!=='synthetic-only')return bad();
 if(body.action==='create-named'){
  if(kind!=='demo'||!exact(x,'credentialVersion,loginName,mode,role,username')||!name(kind,x.username)||x.loginName!==body.loginName||x.role!=='student'||x.credentialVersion!==1)return bad();return null;
 }
 if(body.action==='create-custom'){
  if(kind!=='demo'||!exact(x,'credentialVersion,mode,role,username')||!name(kind,x.username)||x.role!=='student'||x.credentialVersion!==1)return bad();return null;
 }
 if(body.action==='create'){
  if(kind==='unit'){
   if(!exact(x,'account,mode'))return bad();
   const a=row(kind,x.account);if(a.active||!a.resetRequired||a.version!==1)return bad();return null;
  }
  if(!exact(x,'credentialVersion,mode,password,role,username')||!name(kind,x.username)||x.role!=='student'||![0,1].includes(x.credentialVersion)||!password(x.password))return bad();
  return {username:x.username,password:x.password,kind};
 }
 if(!('username' in body)||!name(kind,body.username)||x.username!==body.username||!version(kind,body.expectedVersion)||body.expectedVersion>=2147483647)return bad();
 if(body.action==='reset-managed-password'){if(kind!=='demo'||!exact(x,'active,credentialVersion,mode,username')||typeof x.active!=='boolean'||x.credentialVersion!==body.expectedVersion+1)return bad();return null;}
 if(body.action==='rename'){if(kind!=='demo'||!exact(x,'credentialVersion,loginName,mode,username')||x.loginName!==body.loginName||x.credentialVersion!==body.expectedVersion+1)return bad();return null;}
 if(body.action==='delete'){if(!exact(x,'deleted,mode,username')||x.deleted!==true)return bad();return null;}
 const v=kind==='demo'?x.credentialVersion:x.authVersion;
 if(v!==body.expectedVersion+1)return bad();
 if(body.action==='lock'||body.action==='unlock'){
  if(!exact(x,kind==='demo'?'active,credentialVersion,mode,username':'active,authVersion,mode,username')||x.active!==(body.action==='unlock'))return bad();return null;
 }
 if(body.action!=='reset-password')return bad();
 if(kind==='demo'){
  if(!exact(x,'credentialVersion,mode,password,username')||!password(x.password))return bad();
  return {username:x.username,password:x.password,kind};
 }
 if(!exact(x,'authVersion,mode,note,temporaryPassword,username')||typeof x.note!=='string'||x.note.length>200||!password(x.temporaryPassword))return bad();
 return {username:x.username,password:x.temporaryPassword,kind};
}
/** @param {{kind:AccountKind,body:AccountAction,getToken:()=>Promise<string>,isCurrent:()=>boolean,signal:AbortSignal,send:typeof fetch}} opts */
export async function requestOwnerAccounts({kind,body,getToken,isCurrent,signal,send}){
 const check=()=>{if(!isCurrent()||signal.aborted)throw Error('SESSION_CHANGED');};
 check();
 if(!Object.hasOwn(paths,kind)||typeof send!=='function'||!body||!['list','create','create-custom','create-named','rename','reset-managed-password','lock','unlock','reset-password','delete'].includes(body.action))throw Error('INVALID_REQUEST');
 if(body.action==='create-named'){if(kind!=='demo'||!exact(body,'action,loginName,password')||!validCustomStudentLoginName(body.loginName)||!validCustomStudentPassword(body.password))throw Error('INVALID_REQUEST');}
 else if(body.action==='reset-managed-password'){if(kind!=='demo'||!exact(body,'action,expectedVersion,password,username')||!name(kind,body.username)||!version(kind,body.expectedVersion)||body.expectedVersion>=2147483647||!validCustomStudentPassword(body.password))throw Error('INVALID_REQUEST');}
 else if(body.action==='rename'){if(kind!=='demo'||!exact(body,'action,expectedVersion,loginName,username')||!name(kind,body.username)||!version(kind,body.expectedVersion)||body.expectedVersion>=2147483647||!validCustomStudentLoginName(body.loginName))throw Error('INVALID_REQUEST');}
 else if(body.action==='create-custom'){if(kind!=='demo'||!exact(body,'action,password')||!validCustomStudentPassword(body.password))throw Error('INVALID_REQUEST');}
 else if(body.action==='list'||body.action==='create'){if(!exact(body,'action'))throw Error('INVALID_REQUEST');}
 else if(!exact(body,'action,expectedVersion,username')||!name(kind,body.username)||!version(kind,body.expectedVersion)||body.expectedVersion>=2147483647)throw Error('INVALID_REQUEST');
 const token=await getToken();check();if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const r=await send(paths[kind],{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal});check();
 if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return bad();
 const raw=await r.text();check();if(new TextEncoder().encode(raw).length>65536)return bad();
 let data;try{data=JSON.parse(raw);}catch{return bad();}
 if(!r.ok)throw Error(r.status===422&&data?.error==='MANAGED_RESET_UNCONFIRMED'?'MANAGED_RESET_UNCONFIRMED':r.status===422&&data?.error==='MANAGED_CREATE_PROVIDER_FAILED'?'MANAGED_CREATE_PROVIDER_FAILED':r.status===409?'ACCOUNT_CONFLICT':r.status===403?'ADMIN_AUTH_REQUIRED':'REQUEST_FAILED');
 return data;
}
