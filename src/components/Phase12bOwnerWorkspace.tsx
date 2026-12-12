import {useEffect,useRef,useState} from 'react';
import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import {initializeApp,deleteApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut} from 'firebase/auth';
import stagingConfigBase from '../../firebase-staging-config.json';
import {auth,IS_FIREBASE_STAGING} from '../firebase';
import {isLegacyFirestorePausedNow} from '../utils/phase8bLegacyFirestorePause';
import {needsPreviewSafariNow,sameOriginPwaConfig} from '../utils/phase8bIosGoogleAuth';
import {Phase12bCandidateConsentPanel} from './Phase12bCandidateConsentPanel';
import {Phase12bOwnerAdminPanel} from './Phase12bOwnerAdminPanel';
import {Phase8bSafariGoogleHelp} from './Phase8bSafariGoogleHelp';
import {ownerWorkspaceEnabled,readOwnerWorkspace} from '../utils/phase12bOwnerWorkspace.mjs';
const stagingConfig=sameOriginPwaConfig(stagingConfigBase,IS_FIREBASE_STAGING);

const config=()=>({host:typeof window==='undefined'?'':window.location.hostname,staging:IS_FIREBASE_STAGING,
 paused:isLegacyFirestorePausedNow(IS_FIREBASE_STAGING),flag:import.meta.env.VITE_PHASE12B_OWNER_WORKSPACE_UI});
export const isOwnerWorkspaceEnabled=()=>{const c=config();return ownerWorkspaceEnabled(c.host,c.staging,c.paused,c.flag);};
type Snapshot={role:'owner'|'observer';epoch:number;questionCount?:number;version?:number;nomination?:{state:string;expired:boolean;expiresAt:number}|null};

export function Phase12bOwnerWorkspace({disabled}:{disabled:boolean}){
 const [busy,setBusy]=useState(false),[id,setId]=useState(''),[result,setResult]=useState<Snapshot|null>(null),[notice,setNotice]=useState('');
 const alive=useRef(false),pending=useRef(false),controller=useRef<AbortController|null>(null);
 useEffect(()=>{alive.current=true;const clear=()=>{setResult(null);controller.current?.abort();};
  window.addEventListener('offline',clear);window.addEventListener('pagehide',clear);
  return()=>{alive.current=false;controller.current?.abort();window.removeEventListener('offline',clear);window.removeEventListener('pagehide',clear);};
 },[]);
 const run=async()=>{
  if(disabled||pending.current||!isOwnerWorkspaceEnabled()||needsPreviewSafariNow(IS_FIREBASE_STAGING)||
     navigator.onLine===false||(id!==''&&!/^[a-f0-9]{32}$/.test(id)))return;
  pending.current=true;setBusy(true);setResult(null);setNotice('');
  const original=auth.currentUser,abort=new AbortController();controller.current=abort;
  let app:ReturnType<typeof initializeApp>|null=null,secondary:ReturnType<typeof initializeAuth>|null=null;
  let timeout:number|undefined;
  try{
   app=initializeApp(stagingConfig,'preview-owner-workspace-'+crypto.randomUUID());
   secondary=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
   const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
   const {user}=await signInWithPopup(secondary,provider);
   const current=()=>alive.current&&!abort.signal.aborted&&auth.currentUser===original&&secondary?.currentUser===user&&navigator.onLine!==false;
   timeout=window.setTimeout(()=>abort.abort(),15000);
   const data=await readOwnerWorkspace({...config(),getToken:()=>user.getIdToken(),isCurrent:current,nominationId:id,signal:abort.signal});
   if(!current())throw Error('SESSION_CHANGED');
   setResult(data as Snapshot);
   setNotice('Đã đọc ảnh chụp trạng thái từ máy chủ. Không cấp quyền đăng nhập hoặc chuyển giao.');
  }catch{if(alive.current){setResult(null);setNotice('Chưa xác minh được vai trò hoặc dữ liệu. Không mở quyền quản trị cũ. Hãy kiểm tra cấu hình hoặc xác minh lại.');}}
  finally{
   if(timeout!==undefined)window.clearTimeout(timeout);
   if(secondary)await signOut(secondary).catch(()=>undefined);
   if(app)await deleteApp(app).catch(()=>undefined);
   controller.current=null;pending.current=false;if(alive.current)setBusy(false);
  }
 };
 if(!isOwnerWorkspaceEnabled())return null;
 if(needsPreviewSafariNow(IS_FIREBASE_STAGING))return <Phase8bSafariGoogleHelp purpose="owner-workspace"/>;
 const release=isCanonicalReleaseUiHost(config().host);
 const verification=<>
  <h2 className="font-semibold">Xác minh Owner / Observer</h2>
  <p className="text-xs">{release?'Chỉ đọc trạng thái. Không cấp quyền quản trị hoặc chuyển giao.':'Preview · Chỉ đọc trạng thái. Không cấp quyền quản trị hoặc chuyển giao. Học viên đăng nhập như cũ.'}</p>
  <label className="block text-xs">ID đề cử (không bắt buộc)
   <input className="w-full rounded border px-2 py-2 text-sm" value={id} disabled={busy||disabled} autoComplete="off"
     onChange={e=>{setId(e.target.value.trim());setResult(null);setNotice('');}}/>
  </label>
  <button type="button" className="w-full rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50"
    disabled={busy||disabled||(id!==''&&!/^[a-f0-9]{32}$/.test(id))} onClick={()=>void run()}>
    {busy?'Đang xác minh…':'Xác minh vai trò Owner/Observer'}
  </button>
  {result&&<div className="rounded border p-3 text-sm space-y-1">
   <p>Vai trò tại thời điểm kiểm tra: <strong>{result.role==='owner'?'Owner':'Observer'}</strong></p>
   <p>Nhiệm kỳ: {result.epoch}</p>
   {result.role==='owner'&&<><p>Ngân hàng câu hỏi: {result.questionCount} câu · phiên bản {result.version}</p>
    {result.nomination&&<p>Đề cử: {result.nomination.state==='accepted'?'Đã chấp thuận':result.nomination.state==='cancelled'?'Đã hủy':'Đang chờ'}{result.nomination.expired?' (hết hạn)':''}</p>}</>}
   <p className="text-xs">Chỉ là kết quả đọc tại thời điểm xác minh, không phải phiên quản trị. Xác minh lại để cập nhật.</p>
   <button type="button" className="text-xs underline" onClick={()=>{setResult(null);setNotice('');setId('');}}>Xóa kết quả</button>
  </div>}
  {notice&&<p role="status" className="text-xs">{notice}</p>}
 </>;
 return <section className="mt-5 rounded-lg border border-[#DDE3DC] p-4 space-y-3 text-left" aria-label={release?"Khu vực quản trị":"Xác minh Owner Preview"}>
  {release?<>
   <Phase12bOwnerAdminPanel disabled={disabled||busy}/>
   <details className="space-y-3 rounded border p-3">
    <summary className="cursor-pointer text-sm font-semibold">Xác minh vai trò / lời mời</summary>
    {verification}
    <Phase12bCandidateConsentPanel disabled={disabled||busy}/>
   </details>
  </>:<>
   {verification}
   <Phase12bOwnerAdminPanel disabled={disabled||busy}/>
   <Phase12bCandidateConsentPanel disabled={disabled||busy}/>
  </>}
 </section>;
}
