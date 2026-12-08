import {useContext,useEffect,useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import {OwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import {requestOwnerRoles,decodeRoleCreated,decodeRoleStatus,decodeObserverList,decodeRoleMutation,validRoleId,validRoleEmail,validConsent} from '../utils/phase12bOwnerRolesClient.mjs';
import type {InviteKind,CandidatePackage,ObserverRow} from '../utils/phase12bOwnerRolesClient.mjs';
const btn='rounded border px-3 py-2 text-xs font-semibold disabled:opacity-40',field='w-full rounded border p-2 text-sm';
export function Phase12bOwnerRolesPanel({user,epoch}:{user:User;epoch:number}){
 const context=useContext(OwnerPanelContext),lock=useRef<AbortController|null>(null),alive=useRef(false);
 const [kind,setKind]=useState<InviteKind>('invite'),[email,setEmail]=useState(''),[id,setId]=useState(''),[consent,setConsent]=useState('');
 const [receipt,setReceipt]=useState<CandidatePackage|null>(null),[status,setStatus]=useState<ReturnType<typeof decodeRoleStatus>|null>(null);
 const [rows,setRows]=useState<ObserverRow[]|null>(null),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const current=()=>!!context&&context.isCurrent()&&context.auth.currentUser===user&&alive.current;
 const clear=()=>{setReceipt(null);setConsent('');};
 useEffect(()=>{alive.current=true;const hide=()=>{if(document.visibilityState==='hidden')clear();};
  window.addEventListener('offline',clear);window.addEventListener('pagehide',clear);document.addEventListener('visibilitychange',hide);
  return()=>{alive.current=false;lock.current?.abort();lock.current=null;window.removeEventListener('offline',clear);window.removeEventListener('pagehide',clear);document.removeEventListener('visibilitychange',hide);};
 },[context,user,epoch]);
 useEffect(()=>{if(!receipt)return;const timer=window.setTimeout(()=>setReceipt(null),60000);return()=>window.clearTimeout(timer);},[receipt]);
 const run=async(target:InviteKind|'observer',body:Record<string,unknown>)=>{
  if(!context||!current()||lock.current)return;
  const ac=new AbortController();lock.current=ac;setBusy(true);setNotice('');clear();setStatus(null);setRows(null);setCursor(null);
  const active=()=>current()&&lock.current===ac&&!ac.signal.aborted,timer=window.setTimeout(()=>ac.abort(),30000);
  try{
   const d=await requestOwnerRoles({kind:target,body,getToken:()=>user.getIdToken(),isCurrent:active,signal:ac.signal,send:context.send});
   if(!active())return;
   if(target==='observer'&&body.action==='list'){const x=decodeObserverList(d,String(body.afterUid));setRows(x.rows);setCursor(x.nextAfterUid);}
   else if(target!=='observer'&&body.action==='create'){const x=decodeRoleCreated(target,d,epoch,user.uid);setId(x.id);setEmail('');if(document.visibilityState==='visible')setReceipt(x);}
   else if(target!=='observer'&&body.action==='status')setStatus(decodeRoleStatus(target,String(body[target==='invite'?'inviteId':'nominationId']),d));
   else decodeRoleMutation(target,body,d);
   setNotice('Máy chủ đã xác nhận. Đọc lại trạng thái trước thao tác tiếp theo.');
  }catch{if(active())setNotice('Chưa xác nhận được kết quả hoặc quyền đã thay đổi. Không tự gửi lại; xác minh và đọc lại trạng thái máy chủ.');}
  finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(current())setBusy(false);}}
 };
 const idBody=()=>kind==='invite'?{inviteId:id}:{nominationId:id};
 if(!context||!context.isCurrent()||context.auth.currentUser!==user)return null;
 return <section className="mt-4 space-y-3 rounded border p-3 text-sm" aria-label="Quản lý Observer và đề cử Owner">
  <h3 className="font-bold">Observer và đề cử Owner — nhiệm kỳ {epoch}</h3>
  <p className="text-xs">Chỉ quản lý lời mời/quyền trong nhiệm kỳ hiện tại. Đề cử và chấp thuận không chuyển giao Owner. Observer chỉ được cấp sau xác nhận riêng.</p>
  <select aria-label="Loại lời mời" className={field} value={kind} disabled={busy} onChange={e=>{setKind(e.target.value==='nomination'?'nomination':'invite');setId('');setEmail('');setStatus(null);clear();}}>
   <option value="invite">Lời mời Observer</option><option value="nomination">Đề cử Owner</option>
  </select>
  <label className="block">Email Google ứng viên<input type="email" className={field} maxLength={254} autoComplete="off" value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></label>
  <button type="button" className={btn} disabled={busy||!validRoleEmail(email.trim())} onClick={()=>{if(window.confirm('Tạo lời mời/đề cử cho đúng email này? Chưa cấp quyền.'))void run(kind,{action:'create',email:email.trim()});}}>Tạo lời mời / đề cử</button>
  {receipt&&<div className="rounded border p-2 space-y-2"><p>Gửi riêng toàn bộ gói này cho đúng ứng viên qua kênh tin cậy. Mã chỉ hiển thị tối đa 60 giây; không gửi vào chat.</p>
   <textarea aria-label="Gói lời mời bí mật" className={field+' font-mono'} readOnly rows={4} autoComplete="off" value={JSON.stringify(receipt)}/>
   <button className={btn} type="button" onClick={()=>setReceipt(null)}>Ẩn gói bí mật</button>
  </div>}
  <label className="block">ID lời mời / đề cử<input className={field} value={id} maxLength={32} autoComplete="off" disabled={busy} onChange={e=>{setId(e.target.value.trim());setStatus(null);clear();}}/></label>
  <button type="button" className={btn} disabled={busy||!validRoleId(id)} onClick={()=>void run(kind,{action:'status',...idBody()})}>Đọc trạng thái</button>
  {status&&<div className="space-y-2">
   <p>Trạng thái: {status.state==='pending'?'Chờ chấp thuận':status.state==='accepted'?'Đã chấp thuận':status.state==='approved'?'Đã cấp Observer':'Đã hủy'}{status.expired?' · Hết hạn':''}</p>
   {['pending','accepted'].includes(status.state)&&<button type="button" className={btn} disabled={busy} onClick={()=>{if(window.confirm('Hủy lời mời hoặc đề cử '+id+'?'))void run(kind,{action:'cancel',...idBody()});}}>Hủy</button>}
   {kind==='invite'&&status.state==='accepted'&&!status.expired&&<>
    <label className="block">Mã đồng ý có chữ ký từ ứng viên<input type="password" className={field} autoComplete="off" maxLength={2048} value={consent} disabled={busy} onChange={e=>setConsent(e.target.value.trim())}/></label>
    <button type="button" className={btn} disabled={busy||!validConsent(consent)} onClick={()=>{if(window.confirm('Cấp quyền Observer chỉ đọc cho ứng viên đã đồng ý?'))void run('invite',{action:'approve',inviteId:id,consent});}}>Xác nhận cấp Observer</button>
   </>}
  </div>}
  <div className="border-t pt-2 space-y-2"><button className={btn} type="button" disabled={busy} onClick={()=>void run('observer',{action:'list',afterUid:''})}>Đọc danh sách Observer</button>
   {rows&&<><p>{rows.length} Observer trên trang này.</p>{rows.map(x=><div className="rounded border p-2" key={x.uid}><p className="break-all font-mono">{x.uid}</p><p>{x.active?'Đang có quyền':'Đã thu hồi'}</p>
    <button type="button" className={btn} disabled={busy||!x.active} onClick={()=>{if(window.confirm('Thu hồi quyền Observer '+x.uid+'?'))void run('observer',{action:'revoke',uid:x.uid,expectedGrantedAt:x.grantedAt});}}>Thu hồi quyền</button></div>)}
    {cursor&&<button className={btn} type="button" disabled={busy} onClick={()=>void run('observer',{action:'list',afterUid:cursor})}>Trang tiếp</button>}</>}
  </div>
  <p role="status">{busy?'Đang xác minh quyền và xử lý…':notice}</p>
 </section>;
}
