import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ReleaseOwnerShell,type ReleaseOwnerPresentation} from './ReleaseOwnerShell';
import {initializeApp,deleteApp,type FirebaseApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged,type Auth,type User} from 'firebase/auth';
import stagingConfigBase from '../../firebase-staging-config.json';
import {auth as primaryAuth,IS_FIREBASE_STAGING} from '../firebase';
import {isLegacyFirestorePausedNow} from '../utils/phase8bLegacyFirestorePause';
import {needsPreviewSafariNow,sameOriginPwaConfig} from '../utils/phase8bIosGoogleAuth';
import {readOwnerWorkspace,readOwnerAdminEntry} from '../utils/phase12bOwnerWorkspace.mjs';
import {ownerAdminEnabled,ownerAccountsEnabled,ownerRolesEnabled,ownerTransferEnabled,createOwnerAdminTransport} from '../utils/phase12bOwnerAdminTransport.mjs';
import {OwnerPanelContext,type OwnerPanelContextValue} from '../utils/phase12bOwnerPanelContext';
import {Phase11AdminWorkspace,Phase11AdminGroup} from './Phase11AdminWorkspace';
import {Phase9QuestionBankImportPanel} from './Phase9QuestionBankImportPanel';
import {Phase12bOwnerAccountsPanel} from './Phase12bOwnerAccountsPanel';
import {Phase12bOwnerRolesPanel} from './Phase12bOwnerRolesPanel';
import {Phase12bOwnerTransferPanel} from './Phase12bOwnerTransferPanel';
import {Phase10AdminResultsPanel} from './Phase10AdminResultsPanel';
const stagingConfig=sameOriginPwaConfig(stagingConfigBase,IS_FIREBASE_STAGING);

const config=()=>({host:typeof window==='undefined'?'':window.location.hostname,staging:IS_FIREBASE_STAGING,
 paused:isLegacyFirestorePausedNow(IS_FIREBASE_STAGING),flag:import.meta.env.VITE_PHASE12B_OWNER_WORKSPACE_UI,adminFlag:import.meta.env.VITE_PHASE12B_OWNER_ADMIN_UI});
const enabled=()=>{const c=config();return ownerAdminEnabled(c.host,c.staging,c.paused,c.flag,c.adminFlag);};
const accountsEnabled=()=>{const c=config();return ownerAccountsEnabled(c.host,c.staging,c.paused,c.flag,c.adminFlag,import.meta.env.VITE_PHASE12B_OWNER_ACCOUNTS_UI);};
const rolesEnabled=()=>{const c=config();return ownerRolesEnabled(c.host,c.staging,c.paused,c.flag,c.adminFlag,import.meta.env.VITE_PHASE12B_OWNER_ROLES_UI);};
const transferEnabled=()=>{const c=config();return ownerTransferEnabled(c.host,c.staging,c.paused,c.flag,c.adminFlag,import.meta.env.VITE_PHASE12B_OWNER_ROLES_UI,import.meta.env.VITE_PHASE12B_OWNER_TRANSFER_UI);};
const ui=(flag:unknown)=>flag==='true';
const releaseReadsEnabled=()=>isCanonicalReleaseUiHost(config().host);
type Resources={app:FirebaseApp|null;secondary:Auth|null;abort:AbortController;live:boolean;timer?:number;unsubscribe?:()=>void;unsubscribeSecondary?:()=>void};
type Session={user:User;epoch:number;context:OwnerPanelContextValue};
const lost='Phiên Owner đã đóng. Nếu vừa gửi thao tác ghi, kết quả có thể chưa xác định. Xác minh lại rồi đọc trạng thái D1 trước khi thao tác tiếp.';

export function Phase12bOwnerAdminPanel({disabled,ownerPresentation,onStartGoogle}:{disabled:boolean;ownerPresentation?:ReleaseOwnerPresentation;onStartGoogle?:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),resources=useRef<Resources|null>(null),mounted=useRef(false),pending=useRef(false);
 const [session,setSession]=useState<Session|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const closeResources=(r:Resources)=>{
  if(!r.live)return;
  r.live=false;r.abort.abort();r.unsubscribe?.();r.unsubscribeSecondary?.();
  if(r.timer!==undefined)window.clearTimeout(r.timer);
  if(resources.current===r)resources.current=null;
  const a=r.secondary,app=r.app;
  void (async()=>{if(a)await signOut(a).catch(()=>undefined);if(app)await deleteApp(app).catch(()=>undefined);})();
 };
 const invalidate=(r:Resources,reason?:string)=>{
  if(resources.current!==r)return;
  closeResources(r);if(mounted.current){setSession(null);setNotice(lost+(reason?' Mã kiểm tra: '+reason+'.':''));}
 };
 useEffect(()=>{
  mounted.current=true;
  const stop=()=>{const r=resources.current;if(r)invalidate(r);};
  window.addEventListener('offline',stop);window.addEventListener('pagehide',stop);
  return()=>{mounted.current=false;const r=resources.current;if(r)closeResources(r);
   window.removeEventListener('offline',stop);window.removeEventListener('pagehide',stop);};
 },[]);
 const release=releaseReadsEnabled();
 const onOpenChange=ownerPresentation?.onOpenChange;
 useLayoutEffect(()=>{onOpenChange?.(release&&!!session&&session.context.isCurrent());return()=>onOpenChange?.(false);},[release,session,onOpenChange]);
 const start=async()=>{
  if(disabled||pending.current||resources.current||!enabled()||needsPreviewSafariNow(IS_FIREBASE_STAGING)||navigator.onLine===false||(!release&&!dialog.current))return;
  onStartGoogle?.();
  pending.current=true;setBusy(true);setSession(null);setNotice('');
  const r:Resources={app:null,secondary:null,abort:new AbortController(),live:true};resources.current=r;
  const original=primaryAuth.currentUser;
  let stage='GOOGLE';
  try{
   if(!release)dialog.current!.showModal();
   r.app=initializeApp(stagingConfig,'preview-owner-admin-'+crypto.randomUUID());
   r.secondary=initializeAuth(r.app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
   const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
   const {user}=await signInWithPopup(r.secondary,provider);
   stage='SESSION';
   let expires=Number.POSITIVE_INFINITY;
   const current=()=>Date.now()<expires&&mounted.current&&r.live&&resources.current===r&&enabled()&&!r.abort.signal.aborted&&navigator.onLine!==false&&primaryAuth.currentUser===original&&r.secondary?.currentUser===user;
   if(!current())throw Error('SESSION_CHANGED');
   const token=await user.getIdTokenResult();
   const authAt=Date.parse(token.authTime),now=Date.now();
   const maxAge=release?86400000:240000;
   if(!current()||token.signInProvider!=='google.com'||!Number.isFinite(authAt)||authAt>now+(release?10000:0)||now-authAt>=maxAge)throw Error('SESSION_CHANGED');
   // Bound UI lifetime to fresh Google authentication; server independently rechecks each operation.
   expires=authAt+maxAge;
   r.timer=window.setTimeout(()=>invalidate(r,'SESSION_EXPIRED'),Math.min(maxAge,expires-now));
   const proofTimeout=window.setTimeout(()=>r.abort.abort(),30000);
   let result:Awaited<ReturnType<typeof readOwnerWorkspace>>;
   stage='ROLE';
   try{result=await (releaseReadsEnabled()?readOwnerAdminEntry:readOwnerWorkspace)({...config(),getToken:()=>user.getIdToken(),isCurrent:current,signal:r.abort.signal});}
   finally{window.clearTimeout(proofTimeout);}
   if(!current()||result.role!=='owner')throw Error('ADMIN_AUTH_REQUIRED');
   stage='SESSION_BIND';
   r.unsubscribe=onAuthStateChanged(primaryAuth,u=>{if(u!==original)invalidate(r);});
   r.unsubscribeSecondary=onAuthStateChanged(r.secondary,u=>{if(u!==user)invalidate(r);});
   const send=createOwnerAdminTransport({enabled,accountsEnabled,rolesEnabled,transferEnabled,releaseReadsEnabled,onTransferOutcome:outcome=>{if(mounted.current)setNotice((outcome.status==='recorded'?'Máy chủ đã trả biên nhận ghi chuyển giao. Chưa cấp quyền Owner mới; cần đối chiếu lịch sử và cập nhật checkpoint độc lập.':'Kết quả chuyển giao chưa xác định. Không gửi lại; đối chiếu biên nhận và checkpoint độc lập.')+' Mã thao tác: '+outcome.operationId);},isCurrent:current,getToken:()=>user.getIdToken(),epoch:result.epoch,sessionSignal:r.abort.signal,onInvalidate:reason=>invalidate(r,reason)});
   if(!current())throw Error('SESSION_CHANGED');
   setSession({user,epoch:result.epoch,context:{auth:r.secondary,send,isCurrent:current}});
   setNotice('Đã xác minh Owner. Mỗi thao tác D1 sẽ được xác minh lại.');
  }catch{
   closeResources(r);
   if(mounted.current){setSession(null);setNotice('Không mở được phiên Owner. Không cấp quyền quản trị cũ. Mã bước: '+stage+'.');}
  }finally{pending.current=false;if(mounted.current)setBusy(false);}
 };
 const close=()=>{
  if(pending.current)return;
  if(session&&!window.confirm('Đóng phiên Owner? Bản nháp chưa lưu sẽ mất. Nếu vừa gửi thao tác ghi, cần kiểm tra D1 trước khi thử lại.'))return;
  const r=resources.current;if(r)closeResources(r);
  setSession(null);setNotice('');dialog.current?.close();
 };
 if(!enabled()||needsPreviewSafariNow(IS_FIREBASE_STAGING))return null;
 const adminContent=session&&session.context.isCurrent()&&<>
    <p className="text-xs">Nhiệm kỳ {session.epoch} · Không lưu phiên hoặc proof. Mỗi thao tác xin proof mới. Nếu hết phiên, xác minh lại và đọc dữ liệu trước khi ghi.</p>
    <Phase11AdminWorkspace enabled={releaseReadsEnabled()} official={releaseReadsEnabled()}>
    {ui(import.meta.env.VITE_PHASE9_QUESTION_BANK_IMPORT_UI)&&ui(import.meta.env.VITE_PHASE9_QUESTION_BANK_DRAFT_UI)&&
     <Phase11AdminGroup enabled={releaseReadsEnabled()} kind="bank" title="Ngân hàng câu hỏi và đề thi" description="Nhập câu hỏi, lưu, quản lý và công bố đề thi">
     <Phase9QuestionBankImportPanel polished={releaseReadsEnabled()} draftUser={session.user}
      examPreviewEnabled={ui(import.meta.env.VITE_PHASE9_EXAM_PREVIEW_UI)} examDraftEnabled={ui(import.meta.env.VITE_PHASE9_EXAM_DRAFT_UI)}
      examManageEnabled={ui(import.meta.env.VITE_PHASE9_EXAM_MANAGE_UI)} examPublicationEnabled={ui(import.meta.env.VITE_PHASE9_EXAM_PUBLICATION_UI)}
      examPolicyEnabled={ui(import.meta.env.VITE_PHASE10_EXAM_POLICY_UI)}
      examPublicationHistoryEnabled={releaseReadsEnabled()&&ui(import.meta.env.VITE_PHASE12C_PUBLICATION_HISTORY_UI)} examPublicationLookupEnabled={releaseReadsEnabled()&&ui(import.meta.env.VITE_PHASE12C_PUBLICATION_LOOKUP_UI)}/></Phase11AdminGroup>}
    {releaseReadsEnabled()&&<Phase11AdminGroup enabled kind="roles" title="Quản lý Owner và Observer" description="Vai trò, nhiệm kỳ, lời mời và đề cử"><section className="mt-4 rounded border p-3 space-y-2 text-sm" aria-label="Xác minh Owner / Observer">
     <h3 className="font-bold">Xác minh Owner / Observer</h3>
     <p>Vai trò đã xác minh: <strong>Owner</strong> · Nhiệm kỳ {session.epoch}</p>
     <p className="text-xs">Google và quyền Owner đã được máy chủ xác nhận khi mở phiên. Không cần đăng nhập lại để xem trạng thái này.</p>
     {rolesEnabled()&&<><Phase12bOwnerRolesPanel user={session.user} epoch={session.epoch}/>
      <p className="text-xs">Gửi riêng đường dẫn nhận lời mời cho ứng viên cùng gói lời mời đã tạo:</p>
      <a className="break-all underline" href="https://duongtrcnhiem-test.pages.dev/?candidate=1" target="_blank" rel="noopener noreferrer">https://duongtrcnhiem-test.pages.dev/?candidate=1</a></>}
    </section></Phase11AdminGroup>}
    {!releaseReadsEnabled()&&rolesEnabled()&&<Phase12bOwnerRolesPanel user={session.user} epoch={session.epoch}/>} 
    {transferEnabled()&&<Phase11AdminGroup enabled={releaseReadsEnabled()} kind="roles" title="Chuyển giao quyền Owner" description="Đề cử, tiếp nhận và chuyển giao"><Phase12bOwnerTransferPanel user={session.user} epoch={session.epoch}/></Phase11AdminGroup>}
    {accountsEnabled()&&<Phase11AdminGroup enabled={releaseReadsEnabled()} kind="system" title="Quản lý tài khoản học viên" description="Cấp tài khoản, danh sách, khóa và mở khóa"><Phase12bOwnerAccountsPanel user={session.user}/></Phase11AdminGroup>}
    {ui(import.meta.env.VITE_PHASE10_ADMIN_RESULTS_UI)&&<Phase11AdminGroup enabled={releaseReadsEnabled()} kind="results" title="Kết quả thi" description="Lịch sử, thống kê và xuất CSV"><Phase10AdminResultsPanel polished={releaseReadsEnabled()} user={session.user} historyPageEnabled={releaseReadsEnabled()&&ui(import.meta.env.VITE_PHASE12C_ADMIN_HISTORY_UI)} rangeReportEnabled={releaseReadsEnabled()&&ui(import.meta.env.VITE_PHASE12C_ADMIN_RANGE_UI)}/></Phase11AdminGroup>}
    </Phase11AdminWorkspace>
 </>;
 if(release){
  if(session&&session.context.isCurrent())return createPortal(
   <OwnerPanelContext.Provider value={session.context}>
    <ReleaseOwnerShell user={session.user} onLogout={close} theme={ownerPresentation?.theme} onToggleTheme={ownerPresentation?.onToggleTheme} notice={notice}>{adminContent}</ReleaseOwnerShell>
   </OwnerPanelContext.Provider>,document.body);
  return <section className="mt-5 pt-4 border-t border-[#DDE3DC] space-y-2">
   <button type="button" disabled={disabled||busy} onClick={()=>void start()} className="w-full py-2.5 px-4 border border-[#1F4D36] rounded-lg text-sm font-semibold text-[#1F4D36] disabled:opacity-50">Đăng nhập Google Admin</button>
   <p className="text-xs text-[#526357] text-center">Chỉ dành cho Google Admin đã được máy chủ xác nhận.</p>
   {(busy||notice)&&<p role="status" className="text-sm">{busy?'Đang xác minh Google…':notice}</p>}
  </section>;
 }
 return <section className="mt-4 border-t pt-3 space-y-2">
  <button type="button" disabled={disabled||busy} onClick={()=>void start()} className="w-full rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">Mở quản trị Owner (Preview)</button>
  <p className="text-xs">Phiên quản trị độc lập, tối đa 4 phút từ xác thực Google. Chỉ Preview. Chuyển giao yêu cầu reservation độc lập; không tự kích hoạt.</p>
  <dialog ref={dialog} aria-label="Quản trị Owner tập trung" className="m-auto max-h-[90dvh] w-[calc(100%_-_1rem)] max-w-6xl overflow-y-auto rounded-xl border bg-white p-4 text-left text-[#152019] shadow-xl backdrop:bg-black/55"
   onCancel={e=>{e.preventDefault();close();}} onClose={()=>{const r=resources.current;if(r)closeResources(r);setSession(null);}}>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 className="text-lg font-semibold">Quản trị Owner tập trung</h2>
    <button type="button" disabled={busy} onClick={close} className="rounded border px-3 py-2 text-sm disabled:opacity-50">Đóng phiên</button>
   </div>
   <p role="status" className="my-3 text-sm">{busy?'Đang xác minh Google và checkpoint…':notice}</p>
   {session&&session.context.isCurrent()&&<OwnerPanelContext.Provider value={session.context}>{adminContent}</OwnerPanelContext.Provider>}
  </dialog>
 </section>;
}
