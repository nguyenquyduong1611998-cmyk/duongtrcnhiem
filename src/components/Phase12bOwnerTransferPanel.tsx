import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import {useContext,useEffect,useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import {OwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import {requestTransferPreparation,decodeTransferIntent,transferBody,dispatchPreparedTransfer} from '../utils/phase12bOwnerTransferClient.mjs';
import type {TransferIntent} from '../utils/phase12bOwnerTransferClient.mjs';
const id=(s:string)=>/^[a-f0-9]{32}$/.test(s);
const now=()=>Math.floor(Date.now()/1000);
const btn='rounded border px-3 py-2 text-xs font-semibold disabled:opacity-40',field='w-full rounded border p-2 text-sm';
export function Phase12bOwnerTransferPanel({user,epoch}:{user:User;epoch:number}){
 const context=useContext(OwnerPanelContext),alive=useRef(false),lock=useRef<AbortController|null>(null),sent=useRef(false);
 const [nominationId,setNominationId]=useState(''),[operationId,setOperationId]=useState(''),[intent,setIntent]=useState<TransferIntent|null>(null),[confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const current=()=>!!context&&context.isCurrent()&&context.auth.currentUser===user&&alive.current;
 const clear=()=>{setIntent(null);setConfirmation('');};
 useEffect(()=>{alive.current=true;
  const stop=()=>{lock.current?.abort();clear();};
  window.addEventListener('offline',stop);window.addEventListener('pagehide',stop);
  return()=>{alive.current=false;lock.current?.abort();window.removeEventListener('offline',stop);window.removeEventListener('pagehide',stop);};
 },[context,user,epoch]);
 useEffect(()=>{if(!intent)return;const timer=window.setTimeout(clear,Math.max(0,intent.expiresAt*1000-Date.now()));return()=>window.clearTimeout(timer);},[intent]);
 const run=async(commit:boolean)=>{
  if(!context||!current()||lock.current||sent.current||!id(nominationId)||!id(operationId))return;
  let body:Record<string,unknown>;
  try{
   if(commit){
    if(!intent||intent.nominationId!==nominationId||intent.operationId!==operationId||intent.ownerUid!==user.uid||intent.authorityEpoch!==epoch)return;
    body=transferBody(intent,confirmation,now());
    if(!window.confirm('Xác nhận ghi chuyển giao Owner cho UID '+intent.candidateUid+'? Phiên hiện tại sẽ đóng. Cần đối chiếu và cập nhật checkpoint độc lập trước khi Owner mới có quyền. Không gửi lại nếu mất phản hồi.'))return;
   }else body={action:'prepare-transfer',nominationId,operationId};
  }catch{clear();setNotice('Hồ sơ chưa sẵn sàng hoặc đã hết hạn. Chỉ kiểm tra lại, không chuyển giao.');return;}
  const ac=new AbortController();lock.current=ac;setBusy(true);clear();setNotice('');
  const active=()=>current()&&lock.current===ac&&!ac.signal.aborted,timer=window.setTimeout(()=>ac.abort(),30000);
  const args={body,getToken:()=>user.getIdToken(),isCurrent:active,signal:ac.signal,send:context.send};
  try{
   // Transfer preparation and commit require a recent Google sign-in even in the longer Owner session.
   const token=await user.getIdTokenResult();
   if(!active())return;
   const authAt=Date.parse(token.authTime),age=Date.now()-authAt;
   if(token.signInProvider!=='google.com'||!Number.isFinite(authAt)||age<0||age>=240000){setNotice('Chuyển giao Owner cần xác thực Google mới. Lưu bản nháp, đăng xuất rồi đăng nhập lại trước khi chuẩn bị hoặc xác nhận.');return;}
   if(commit){
    // One dispatch in this session, even on failure. Parent transport closes
    // the old session and reports only recorded/unconfirmed evidence.
    sent.current=true;await dispatchPreparedTransfer(args);return;
   }
   const d=await requestTransferPreparation(args);
   if(!active())return;
   const x=decodeTransferIntent(d,body,epoch,user.uid,now());
   setIntent(x);setNotice(x.reservationReady?'Reservation cấu hình đã khớp. Chỉ xác nhận nếu hồ sơ độc lập đã được kiểm tra.':'Chưa có reservation khớp hoặc pilot chưa bật. Chỉ lập hồ sơ, không chuyển giao.');
  }catch{if(active())setNotice(commit?'Không xác nhận được chuyển giao. Không gửi lại. Đối chiếu biên nhận và checkpoint độc lập.':'Không xác minh được đề cử đã chấp thuận. Đọc lại trạng thái.');}
  finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(current())setBusy(false);}}
 };
 if(!context||!context.isCurrent()||context.auth.currentUser!==user||epoch>=100)return null;
 const disabled=busy||sent.current;
 return <section className="mt-4 space-y-3 rounded border p-3 text-sm" aria-label="Chuẩn bị và xác nhận chuyển giao Owner">
  <h3 className="font-bold">Chuyển giao Owner — kiểm soát độc lập</h3>
  <p className="text-xs">{typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname)?'Chuyển giao cần xác nhận độc lập.':'Chỉ Preview.'} Không tự tạo reservation, không đọc hoặc cập nhật checkpoint từ trình duyệt. Không dùng hồ sơ này thay cho checkpoint lưu độc lập.</p>
  <label className="block">ID đề cử đã chấp thuận<input className={field} value={nominationId} disabled={disabled} maxLength={32} autoComplete="off" onChange={e=>{setNominationId(e.target.value.trim());clear();}}/></label>
  <label className="block">ID thao tác (giữ nguyên khi kiểm tra lại)<input className={field} value={operationId} disabled={disabled} maxLength={32} autoComplete="off" onChange={e=>{setOperationId(e.target.value.trim());clear();}}/></label>
  <button type="button" className={btn} disabled={disabled||!!operationId} onClick={()=>{setOperationId(crypto.randomUUID().replaceAll('-',''));clear();}}>Tạo ID thao tác mới</button>{' '}
  <button type="button" className={btn} disabled={disabled||!id(nominationId)||!id(operationId)} onClick={()=>void run(false)}>Kiểm tra hồ sơ chuyển giao (chỉ đọc)</button>
  {intent&&<div className="space-y-2 rounded border p-2">
   <p>Nhiệm kỳ hiện tại: {intent.authorityEpoch} → {intent.authorityEpoch+1} (dự kiến)</p>
   <p>UID ứng viên: <span className="break-all font-mono">{intent.candidateUid}</span></p>
   <p>Hạn chấp thuận: {new Date(intent.expiresAt*1000).toLocaleString()}</p>
   <p>Đối chiếu reservation: {intent.reservationReady?'Đã khớp cấu hình':'Chưa khớp — không được chuyển giao'}</p>
   <p className="text-xs">Lưu riêng các trường hồ sơ này và đối chiếu với checkpoint đã giữ độc lập bằng công cụ operator. Không gửi vào chat. Đây không phải biên nhận hoặc quyền truy cập.</p>
   <textarea aria-label="Hồ sơ chuẩn bị chuyển giao" readOnly className={field+' font-mono'} rows={5} value={JSON.stringify({operationId:intent.operationId,nominationId:intent.nominationId,candidateUid:intent.candidateUid,acceptedAt:intent.acceptedAt,ownerUid:intent.ownerUid,authorityEpoch:intent.authorityEpoch,changedAt:intent.changedAt})}/>
   {intent.reservationReady&&<><label className="block">Sau khi đối chiếu độc lập, nhập TRANSFER_OWNER<input className={field} autoComplete="off" value={confirmation} disabled={disabled} onChange={e=>setConfirmation(e.target.value)}/></label>
    <button type="button" className={btn+' text-red-700'} disabled={disabled||confirmation!=='TRANSFER_OWNER'} onClick={()=>void run(true)}>Xác nhận chuyển giao một lần</button></>}
  </div>}
  <p role="status">{busy?'Đang xác minh…':notice}</p>
 </section>;
}
