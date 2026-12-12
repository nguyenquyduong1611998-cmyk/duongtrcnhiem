// PR72: server-only account status lookup, exact Preview diagnostic mode only.
// Uses separate reader credentials; never reuse the token-minting identity.
import {PROJECT_ID,signJwt} from './auth.mjs';
import {approvedOwnerRuntimeHost,PHASE4_PINNED_STAGING_HOST} from './phase4-host-guard.mjs';
const TOKEN_URL='https://oauth2.googleapis.com/token';
const LOOKUP_URL='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:lookup';
const SCOPE='https://www.googleapis.com/auth/identitytoolkit';
// Leave room for transient Firebase latency; caller's five-second authority fence remains unchanged.
const MAX_BYTES=65536, DEADLINE_MS=4000, MAX_AGE=15;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const bearerOK=x=>typeof x==='string'&&/^[A-Za-z0-9._~+/=-]{1,4096}$/.test(x);
async function readJSON(response){
  if(!response||response.status!==200||response.redirected||
    (response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json')throw Error('LOOKUP_DENIED');
  const declared=response.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BYTES))throw Error('LOOKUP_DENIED');
  if(!response.body)throw Error('LOOKUP_DENIED');
  const reader=response.body.getReader();
  let length=0;
  const chunks=[];
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>MAX_BYTES){void reader.cancel().catch(()=>{});throw Error('LOOKUP_DENIED');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(length);
  let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!record(result)||own(result,'error'))throw Error('LOOKUP_DENIED');
  return result;
}
async function lookup(uid,config,{transport,clock,includeEmail=false,report=()=>{}}){
 let stage='reader-input';
 const deny=()=>{report(stage);return null;};
  if(!uidOK(uid)||config?.projectId!==PROJECT_ID||
    typeof config.serviceAccountEmail!=='string'||
    !/^[a-z][a-z0-9-]{2,62}@duongtrcnhiem-staging\.iam\.gserviceaccount\.com$/.test(config.serviceAccountEmail)||
    typeof config.privateKey!=='string'||!config.privateKey||
    typeof transport!=='function'||typeof clock!=='function')return deny();
  const controller=new AbortController();
  let timer;
  try{
    stage='reader-clock';
    const start=clock();
    if(!positive(start)||!positive(start+300))return deny();
    const send=async(url,headers,body)=>{
      if(controller.signal.aborted)throw Error('LOOKUP_DENIED');
      // Older Pages runtimes do not support redirect:'error'. Manual never follows;
      // readJSON still rejects every non-200 response and any redirected response.
      const r=await transport(url,{method:'POST',headers,body,redirect:'manual',cache:'no-store',signal:controller.signal});
      if(controller.signal.aborted||(r.url&&r.url!==url))throw Error('LOOKUP_DENIED');
      return readJSON(r);
    };
    const work=async()=>{
      stage='reader-key-signing';
      const assertion=await signJwt({FIREBASE_PRIVATE_KEY:config.privateKey},{
        iss:config.serviceAccountEmail,scope:SCOPE,aud:TOKEN_URL,iat:start,exp:start+300
      });
      stage='reader-oauth';
      const token=await send(TOKEN_URL,{'content-type':'application/x-www-form-urlencoded'},
        new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}).toString());
      if(!bearerOK(token.access_token)||typeof token.token_type!=='string'||token.token_type.toLowerCase()!=='bearer'||
        !positive(token.expires_in))return deny();
      stage='reader-oauth-freshness';
      const beforeLookup=clock();
      if(!positive(beforeLookup)||beforeLookup<start||beforeLookup-start>=token.expires_in||beforeLookup-start>MAX_AGE)return deny();
      stage='reader-lookup';
      const data=await send(LOOKUP_URL,{'content-type':'application/json',authorization:'Bearer '+token.access_token},JSON.stringify({localId:[uid]}));
      const end=clock();
      if(!positive(end)||end<beforeLookup||end-start>MAX_AGE||end-start>=token.expires_in||
        !Array.isArray(data.users)||data.users.length!==1)return deny();
      stage='reader-account-shape';
      const u=data.users[0];
      if(!record(u)||u.localId!==uid||own(u,'tenantId')||
        (own(u,'disabled')&&typeof u.disabled!=='boolean')||
        typeof u.validSince!=='string'||! /^[1-9][0-9]{0,15}$/.test(u.validSince))return deny();
      const cutoff=Number(u.validSince);
      if(!positive(cutoff)||cutoff>end)return deny();
      // Firebase Admin SDK treats absent disabled as false; missing validSince
      // deliberately denies. checkedAt is the start of the account lookup.
      stage='reader-email';
      if(includeEmail&&(typeof u.email!=='string'||u.email.length>254||u.emailVerified!==true))return deny();
      return Object.freeze({projectId:PROJECT_ID,uid,disabled:u.disabled===true,validSince:cutoff,checkedAt:beforeLookup,...(includeEmail?{email:u.email,emailVerified:true}:{})});
    };
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();report('reader-timeout');resolve(null);},DEADLINE_MS);});
    return await Promise.race([work(),timeout]);
  }catch{return deny();}finally{clearTimeout(timer);controller.abort();}
}

export async function readRuntimeOwnerAccount(request,env,uid,includeEmail=false){
  const report=stage=>{try{if(env?.PHASE4_RELEASE_HOST_OPT_IN==='true'&&new URL(request.url).hostname===PHASE4_PINNED_STAGING_HOST)console.warn('OWNER_READER_DENIED',stage);}catch{}};
  try{
    if(!['diagnostic-lookup','diagnostic-proof','draft-write-pilot'].includes(env?.PHASE8B_OWNER_AUTHORITY_MODE)||
      (env.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED!=='true')||
      env.PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED!=='true'||
      !approvedOwnerRuntimeHost(request,env)||
      env.STAGING_AUTH_ENABLED!=='true'||env.FIREBASE_PROJECT_ID!==PROJECT_ID||
      env.PHASE8B_OWNER_LOOKUP_PROJECT_ID!==PROJECT_ID||
      !env.FIREBASE_SERVICE_ACCOUNT_EMAIL||!env.FIREBASE_PRIVATE_KEY||
      env.PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL===env.FIREBASE_SERVICE_ACCOUNT_EMAIL||
      env.PHASE8B_OWNER_LOOKUP_PRIVATE_KEY===env.FIREBASE_PRIVATE_KEY){report('reader-runtime-config');return null;}
    return await lookup(uid,{projectId:env.PHASE8B_OWNER_LOOKUP_PROJECT_ID,
      serviceAccountEmail:env.PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL,
      privateKey:env.PHASE8B_OWNER_LOOKUP_PRIVATE_KEY},
      {transport:(url,init)=>fetch(url,init),clock:()=>Math.floor(Date.now()/1000),includeEmail:includeEmail===true,report});
  }catch{return null;}
}
