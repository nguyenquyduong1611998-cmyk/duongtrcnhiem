// Test-only cryptographic rehearsal. Never import from runtime or accept browser-supplied
// keys, clock, directory, revocation evidence, or epoch. Not a Firebase SDK replacement.
import {verify} from 'node:crypto';
import {acceptsManagedProof} from './phase12b-managed-password-model.mjs';
const PROJECT='fixture-staging';
const UID=/^fixture_student_[a-z0-9]{12}$/;
const integer=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function bytes(s){
 if(typeof s!=='string'||!s.length||!(/^[A-Za-z0-9_-]+$/).test(s))throw Error('BAD_ENCODING');
 const b=Buffer.from(s,'base64url');
 if(b.toString('base64url')!==s)throw Error('NONCANONICAL_ENCODING');
 return b;
}
function decode(s){
 const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes(s)));
 if(!object(x))throw Error('BAD_JSON');
 return x;
}
export async function verifyFixtureSession(token,{now,keys,lookup,readAccount,expectedUid}={}){
 try{
  if(!integer(now)||typeof token!=='string'||token.length>8192||
     !(keys instanceof Map)||typeof lookup!=='function'||typeof readAccount!=='function')return null;
  const p=token.split('.');if(p.length!==3)return null;
  const h=decode(p[0]),c=decode(p[1]);
  if(h.alg!=='RS256'||typeof h.kid!=='string'||!(/^[a-z0-9-]{1,64}$/).test(h.kid)||
     Object.keys(h).some(k=>!['alg','kid','typ'].includes(k))||
     (h.typ!==undefined&&h.typ!=='JWT'))return null;
  const key=keys.get(h.kid);
  if(key?.type!=='public'||key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails?.modulusLength<2048||
     !verify('RSA-SHA256',Buffer.from(p[0]+'.'+p[1]),key,bytes(p[2])))return null;
  if(c.iss!=='https://securetoken.google.com/'+PROJECT||c.aud!==PROJECT||
     typeof c.sub!=='string'||!UID.test(c.sub)||(expectedUid!==undefined&&c.sub!==expectedUid)||
     (c.user_id!==undefined&&c.user_id!==c.sub)||!object(c.firebase)||c.firebase.sign_in_provider!=='password'||
     !integer(c.auth_time)||!integer(c.iat)||!integer(c.exp)||c.auth_time>c.iat||
     c.iat>now||c.exp<=now||c.exp<=c.iat||c.exp-c.iat>3900||
     (c.nbf!==undefined&&(!integer(c.nbf)||c.nbf>now))||
     !integer(c.fixture_epoch))return null;
  // Separate mock trusted directory read; never use token claims as revocation evidence.
  const d=await lookup(c.sub);
  if(!object(d)||d.uid!==c.sub||d.project!==PROJECT||d.disabled!==false||
     d.provider!=='password'||!integer(d.validAfter)||!integer(d.checkedAt)||
     d.checkedAt!==now||d.validAfter>now||c.auth_time<=d.validAfter)return null;
  const row=await readAccount(c.sub);
  const proof={uid:c.sub,project:PROJECT,provider:'password',epoch:c.fixture_epoch,
   authTime:c.auth_time,issuedAt:c.iat,expiresAt:c.exp,checkedByTrustedAdapter:true,notRevoked:true};
  if(!acceptsManagedProof(row,proof,now))return null;
  return Object.freeze({...proof});
 }catch{return null;}
}
