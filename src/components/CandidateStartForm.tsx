import React,{useState} from 'react';
export type CandidateIdentity={candidateName:string;unitName:string};
const normalize=(s:string)=>s.trim().normalize('NFC');
const valid=(s:string)=>s.length>=1&&s.length<=120&&!/[\u0000-\u001f\u007f-\u009f]/u.test(s);
export function CandidateStartForm({title,busy,onCancel,onStart}:{title:string;busy:boolean;onCancel:()=>void;onStart:(identity:CandidateIdentity)=>void}){
 const [name,setName]=useState(''),[unit,setUnit]=useState('');
 const candidateName=normalize(name),unitName=normalize(unit);
 return <form aria-label="Thông tin thí sinh" className="max-w-2xl w-full mx-auto bg-white border border-[#DDE3DC] rounded-xl p-6 space-y-5" onSubmit={e=>{e.preventDefault();if(!busy&&valid(candidateName)&&valid(unitName))onStart({candidateName,unitName});}}>
  <div className="border-b border-[#DDE3DC] pb-4"><p className="text-xs font-semibold uppercase text-[#8C6516]">Thông tin trước khi làm bài</p><h3 className="text-xl font-bold break-words">{title}</h3></div>
  <label className="block space-y-2"><span className="font-semibold">Họ và tên thí sinh *</span><input className="block w-full rounded-lg border border-[#CFD8CE] bg-white px-3 py-2" value={name} onChange={e=>setName(e.target.value)} required maxLength={120} autoComplete="name"/></label>
  <label className="block space-y-2"><span className="font-semibold">Đơn vị công tác *</span><input className="block w-full rounded-lg border border-[#CFD8CE] bg-white px-3 py-2" value={unit} onChange={e=>setUnit(e.target.value)} required maxLength={120} autoComplete="organization"/></label>
  <p className="text-sm">Cả hai thông tin đều bắt buộc. Thời gian chỉ bắt đầu khi máy chủ tạo phiên thi.</p>
  <div className="flex flex-wrap gap-3 justify-end"><button type="button" disabled={busy} onClick={onCancel} className="border rounded-lg px-4 py-2">Quay lại</button><button type="submit" disabled={busy||!valid(candidateName)||!valid(unitName)} className="td3-student-primary bg-[#1F4D36] text-white rounded-lg px-4 py-2 font-semibold disabled:opacity-40">Bắt đầu làm bài</button></div>
 </form>;
}
