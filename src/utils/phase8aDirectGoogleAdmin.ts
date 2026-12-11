import {isCanonicalReleaseUiHost} from './releaseUiHost.mjs';
// Preview-only direct Admin login. UI identity is not server authorization.
import type {UserAccount} from '../types';
const HOST='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
export function isDirectGoogleAdminEnabled(staging:boolean,host:string):boolean{
  return staging&&(host===HOST||isCanonicalReleaseUiHost(host));
}
interface GoogleIdentity {
  uid:string;
  getIdTokenResult:()=>Promise<{signInProvider:string|null}>;
}
export async function verifyDirectGoogleAdmin<T extends GoogleIdentity>(
  user:T,expectedUid:string,currentUid:()=>string|null,
  verifyServer:(user:T)=>Promise<unknown>,
):Promise<void>{
  const denied=()=>new Error('Tài khoản Google không được xác nhận là Admin thử nghiệm.');
  if(!expectedUid||user.uid!==expectedUid||currentUid()!==user.uid)throw denied();
  const token=await user.getIdTokenResult();
  if(token.signInProvider!=='google.com'||currentUid()!==user.uid)throw denied();
  await verifyServer(user);
  if(currentUid()!==user.uid)throw denied();
}
export function findDirectAdminAccount(accounts:readonly UserAccount[]):UserAccount|null{
  // Use existing Admin shell identity only after server verification.
  const roots=accounts.filter(a=>a.username.trim().toLowerCase()==='admin');
  return roots.length===1&&roots[0].role==='admin'&&roots[0].active?roots[0]:null;
}
