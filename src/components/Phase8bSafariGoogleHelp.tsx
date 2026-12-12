import {useRef,useState} from 'react';
import {PREVIEW_SAFARI_URL,IOS_GOOGLE_AUTH_MESSAGE,safariHandoffUrl} from '../utils/phase8bIosGoogleAuth';

// Explicit manual Safari handoff: no token, invitation code, UID or session transfer.
export function Phase8bSafariGoogleHelp({purpose}:{purpose:'admin'|'observer'|'nomination'|'owner-workspace'}){
  const baseUrl=safariHandoffUrl(typeof window==='undefined'?'':window.location.hostname);
  const candidate=baseUrl!==PREVIEW_SAFARI_URL&&typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('candidate')==='1';
  const safariUrl=candidate?baseUrl+'?candidate=1':baseUrl;
  const field=useRef<HTMLInputElement>(null);
  const [notice,setNotice]=useState('');
  const copy=async()=>{
    try{
      await navigator.clipboard.writeText(safariUrl);
      setNotice('Đã sao chép địa chỉ. Hãy tự mở Safari và dán vào thanh địa chỉ.');
    }catch{
      field.current?.focus();field.current?.select();field.current?.setSelectionRange(0,safariUrl.length);
      setNotice('Hãy nhấn giữ địa chỉ bên dưới để sao chép thủ công.');
    }
  };
  return <section className="rounded-lg border border-[#DDE3DC] bg-[#F3F8F4] p-3 space-y-2 text-left">
    <h3 className="text-sm font-semibold">Xác minh Google qua Safari (iPhone/iPad)</h3>
    <p className="text-xs">{safariUrl===PREVIEW_SAFARI_URL?IOS_GOOGLE_AUTH_MESSAGE:'Hãy mở Safari thông thường và truy cập địa chỉ website để xác minh Google.'}</p>
    <input ref={field} aria-label={safariUrl===PREVIEW_SAFARI_URL?"Địa chỉ Preview để mở Safari":"Địa chỉ website để mở Safari"} readOnly value={safariUrl}
      className="w-full rounded border bg-white px-2 py-2 text-xs" onFocus={e=>e.currentTarget.select()}/>
    <button type="button" onClick={()=>void copy()} className="rounded border border-[#1F4D36] px-3 py-2 text-xs font-semibold">Sao chép địa chỉ Safari</button>
    <p className="text-xs">Mở ứng dụng Safari từ màn hình chính (không dùng tab riêng tư), dán địa chỉ trên và {purpose==='owner-workspace'?(baseUrl===PREVIEW_SAFARI_URL?'chọn Xác minh vai trò Owner/Observer.':candidate?'chọn Nhận lời mời / đề cử nhiệm kỳ mới.':'chọn Đăng nhập quản trị viên, sau đó Đăng nhập bằng Google.'):purpose==='admin'?'chọn Đăng nhập Google Admin.':purpose==='nomination'?'chọn Bạn có đề cử tiếp nhận Owner? để xác minh Google và đồng ý tiếp nhận.':'chọn Bạn có lời mời quản trị? để nhận lời mời hoặc kiểm tra vai trò.'}</p>
    <p className="text-xs">Kết quả được máy chủ xác minh trong Safari. Phiên Google không tự chuyển về PWA. Đăng nhập học viên bằng tài khoản và mật khẩu vẫn như cũ.</p>
    {notice&&<p role="status" className="text-xs">{notice}</p>}
  </section>;
}
