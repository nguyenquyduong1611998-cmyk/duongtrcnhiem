// A fresh in-memory proof is tied to the actual Firebase User object and D1 username.
// No proof is saved to localStorage, and no browser identity is sent in the request body.
import type {User} from 'firebase/auth';
export interface PreviewStudentProof {
  user:User;
  username:string;
}
export function hasPreviewStudentProof(proof:PreviewStudentProof|null,user:User|null,current:User|null,id:string,username:string):boolean{
  return !!proof&&!!user&&proof.user===user&&current===user&&user.uid===id&&proof.username===username;
}
export class PreviewStudentCheckError extends Error {}
export async function readPreviewStudentProof(user:User,username:string,signal:AbortSignal):Promise<PreviewStudentProof>{
  const token=await user.getIdToken();
  signal.throwIfAborted();
  const response=await fetch('/api/auth/student/session',{
    method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:'{}',cache:'no-store',credentials:'same-origin',signal,
  });
  if(!response.ok)throw new PreviewStudentCheckError(response.status===401?'Tài khoản DEMO không được máy chủ xác nhận hoặc đã ngừng hoạt động.':'Chưa xác minh được tài khoản DEMO từ D1.');
  const row=await response.json();
  if(row?.mode!=='synthetic-only'||row.active!==true||row.uid!==user.uid||row.username!==username)
    throw new PreviewStudentCheckError('Thông tin phiên DEMO không khớp với D1.');
  return {user,username};
}
