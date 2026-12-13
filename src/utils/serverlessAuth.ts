import { signInWithCustomToken } from 'firebase/auth';
import { auth, IS_FIREBASE_STAGING } from '../firebase';

// Only the staging login screen interprets this sentinel; D1 remains authoritative.
export const SYNTHETIC_RESET_REQUIRED = 'STAGING_UNIT_TEMP_PASSWORD_VERIFIED';

interface DemoStudentAccount {
  id: string;
  username: string;
  loginName?: string;
  role: 'student';
  active: boolean;
}
export interface DemoStudentCredentials {
  username: string;
  password: string;
  role: 'student';
}

async function postStaging(path: string, body: Record<string, unknown>, idToken?: string): Promise<Record<string, any>> {
  if (!IS_FIREBASE_STAGING) throw new Error('Chỉ có thể sử dụng trên website staging.');
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(idToken ? {authorization: `Bearer ${idToken}`} : {}),
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const result = await res.json().catch(() => null) as Record<string, any> | null;
  if (!res.ok) {
    if (res.status === 503) {
      const backendCode = result?.error;
      if (backendCode === 'SERVER_NOT_CONFIGURED')
        throw new Error('Cloudflare Functions chưa nhận đủ D1 hoặc Secret Firebase staging.');
      if (backendCode === 'PASSWORD_HASH_UNAVAILABLE')
        throw new Error('Cloudflare không thực hiện được phép băm mật khẩu an toàn của tài khoản thử. Cần kiểm tra giới hạn mã hóa của Workers; không tự giảm độ bảo mật.');
      if (backendCode === 'D1_WRITE_FAILED')
        throw new Error('Máy chủ chưa ghi được tài khoản DEMO vào D1. Cần kiểm tra cấu trúc bảng hoặc nhật ký Functions.');
      if (backendCode === 'D1_DELETE_FAILED')
        throw new Error('Máy chủ chưa xóa được bản ghi DEMO trong D1.');
      throw new Error('Cloudflare Functions gặp lỗi khi xử lý yêu cầu (503). Cần xem nhật ký Functions; không nhất thiết thiếu cấu hình.');
    }
    if (res.status === 409 && result?.error === 'TEMPORARY_PASSWORD_VALID_RESET_REQUIRED')
      throw new Error(SYNTHETIC_RESET_REQUIRED);
    if (res.status === 409 && result?.error === 'PASSWORD_CHANGED_LOGIN_DISABLED')
      throw new Error('Mật khẩu mới đã được D1 xác minh. Đăng nhập tài khoản GIẢ vẫn đang tắt trên staging.');
    if (res.status === 409 && result?.error === 'ACCOUNT_CHANGED_RETRY')
      throw new Error('Mật khẩu tạm đã thay đổi hoặc tài khoản vừa được chỉnh sửa. Hãy yêu cầu Admin cấp mật khẩu tạm mới.');
    if (res.status === 400 && result?.error === 'INVALID_NEW_PASSWORD')
      throw new Error('Mật khẩu mới phải dài 12–128 ký tự, có chữ hoa, chữ thường, số và ký tự đặc biệt, không có khoảng trắng và khác mật khẩu cũ.');
    if (res.status === 409 && result?.error === 'DEMO_RESET_BLOCKED') throw new Error('Không đặt lại: tài khoản đã thay đổi, bị khóa, không tồn tại hoặc còn bài thi đang diễn ra. Hãy tải lại danh sách.');
    if (res.status === 409 && result?.error === 'DEMO_STATUS_CHANGED') throw new Error('Trạng thái đã thay đổi hoặc tài khoản không còn tồn tại. Hãy tải lại danh sách.');
    if (res.status === 409 && result?.error === 'DEMO_DELETE_BLOCKED') throw new Error('Không xóa: tài khoản không còn tồn tại hoặc đã có dữ liệu thi.');
    if (res.status === 403) throw new Error('Google Admin không được máy chủ xác nhận. Hãy kiểm tra tài khoản Google và kết nối lại.');
    if (res.status === 429) throw new Error('Đã thử đăng nhập quá nhiều lần. Hãy đợi 15 phút.');
    if (res.status === 401) throw new Error('Tên tài khoản hoặc mật khẩu không đúng.');
    throw new Error(typeof result?.error === 'string' ? result.error : 'Không thể kết nối API Cloudflare.');
  }
  if (!result || typeof result !== 'object') throw new Error('Dữ liệu API không hợp lệ.');
  return result;
}
export async function testBackendReady(): Promise<boolean> {
  if (!IS_FIREBASE_STAGING) return false;
  try {
    const res = await fetch('/api/auth/status', {cache:'no-store',credentials:'same-origin'});
    if (!res.ok) return false;
    const data = await res.json();
    return data?.ready === true && data?.stage === 'staging-only';
  } catch {
    return false;
  }
}
export async function loginWithStagingUsername(username: string, password: string, release=false): Promise<DemoStudentAccount> {
  if (!IS_FIREBASE_STAGING || !(release?/^[a-z][a-z0-9_]{2,39}$/:/^test_hv_[a-f0-9]{12}$/).test(username.trim().toLowerCase())) {
    throw new Error('Hiện chỉ hỗ trợ tài khoản học viên giả trên Firebase staging.');
  }
  const result = await postStaging('/api/auth/student/login', {username,password});
  if (typeof result.customToken !== 'string' || !result.customToken ||
      !result.account || result.account.role !== 'student' || result.account.active !== true ||
      !/^test_hv_[a-f0-9]{12}$/.test(result.account.username) || (release ? (result.account.loginName??result.account.username) !== username.trim().toLowerCase() : result.account.username !== username.trim().toLowerCase()) ||
      typeof result.account.id !== 'string' || !/^student_[a-f0-9]{32}$/.test(result.account.id))
    throw new Error('Máy chủ không trả về UID học viên hợp lệ.');
  const user = await signInWithCustomToken(auth, result.customToken);
  if (user.user.uid !== result.account.id) {
    await auth.signOut();
    throw new Error('UID Firebase không trùng với tài khoản học viên.');
  }
  return result.account as DemoStudentAccount;
}
export async function provisionDemoStudent(idToken: string): Promise<DemoStudentCredentials> {
  const result = await postStaging('/api/auth/admin/demo', {action:'create'}, idToken);
  if (!/^test_hv_[a-f0-9]{12}$/.test(result.username) || typeof result.password !== 'string' || result.role!=='student') {
    throw new Error('Dữ liệu đăng ký demo từ máy chủ không hợp lệ.');
  }
  return {username:result.username,password:result.password,role:'student'};
}
export interface PreviewDemoAccount {
  username:string;
  active:boolean;
  createdAt:number;
  hasExamData:boolean;
  credentialVersion:number;
}
export async function listPreviewDemoAccounts(idToken:string):Promise<{accounts:PreviewDemoAccount[];truncated:boolean}> {
  const res=await postStaging('/api/auth/admin/demo',{action:'list'},idToken);
  if(res.mode!=='synthetic-only'||typeof res.truncated!=='boolean'||!Array.isArray(res.accounts)||res.accounts.length>50||
    res.accounts.some((r:unknown)=>{
      if(!r||typeof r!=='object')return true;
      const x=r as Record<string,unknown>;
      return typeof x.username!=='string'||!/^test_hv_[a-f0-9]{12}$/.test(x.username)||
        typeof x.active!=='boolean'||typeof x.hasExamData!=='boolean'||
        typeof x.credentialVersion!=='number'||!Number.isSafeInteger(x.credentialVersion)||x.credentialVersion<0||x.credentialVersion>2147483647||
        typeof x.createdAt!=='number'||!Number.isSafeInteger(x.createdAt)||x.createdAt<=0;
    }))throw new Error('Danh sách DEMO không hợp lệ.');
  return {accounts:res.accounts.map((r:PreviewDemoAccount)=>({username:r.username,active:r.active,createdAt:r.createdAt,hasExamData:r.hasExamData,credentialVersion:r.credentialVersion})),truncated:res.truncated};
}
export async function changePreviewDemoAccountStatus(idToken:string,username:string,active:boolean):Promise<void>{
  if(!/^test_hv_[a-f0-9]{12}$/.test(username)||typeof active!=='boolean')throw Error('Tài khoản DEMO hoặc trạng thái không hợp lệ.');
  const res=await postStaging('/api/auth/admin/demo',{action:active?'unlock':'lock',username},idToken);
  if(res.mode!=='synthetic-only'||res.username!==username||res.active!==active)
    throw Error('Máy chủ chưa xác nhận đúng thay đổi trạng thái DEMO.');
}
export interface PreviewDemoResetReceipt {
  username:string;
  password:string;
  credentialVersion:number;
}
export async function resetPreviewDemoAccountPassword(idToken:string,username:string,expectedVersion:number):Promise<PreviewDemoResetReceipt>{
  if(!/^test_hv_[a-f0-9]{12}$/.test(username)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=2147483647)
    throw Error('Tài khoản DEMO hoặc phiên bản không hợp lệ.');
  const res=await postStaging('/api/auth/admin/demo',{action:'reset-password',username,expectedVersion},idToken);
  if(res.mode!=='synthetic-only'||res.username!==username||res.credentialVersion!==expectedVersion+1||
    typeof res.password!=='string'||! /^[A-Za-z0-9_-]{24}$/.test(res.password))
    throw Error('Không xác nhận được mật khẩu mới. Tải lại danh sách trước khi quyết định cấp lại.');
  return {username,password:res.password,credentialVersion:res.credentialVersion};
}
export async function deleteDemoStudent(idToken: string, username: string): Promise<void> {
  if (!/^test_hv_[a-f0-9]{12}$/.test(username)) throw new Error('Không phải tài khoản demo.');
  const res=await postStaging('/api/auth/admin/demo',{action:'delete',username},idToken);
  if (res.deleted!==true) throw new Error('Không nhận được xác nhận xóa demo từ máy chủ.');
}

export interface SyntheticD1Account {
  username: string;
  role: 'student';
  active: boolean;
  passwordResetRequired: boolean;
  createdAt: number;
}
const SYNTHETIC_D1_USERNAME = /^test_unit_[a-f0-9]{12}$/;
function parseSyntheticD1Account(raw: unknown): SyntheticD1Account {
  if (!raw || typeof raw !== 'object') throw new Error('Dữ liệu tài khoản thử nghiệm không hợp lệ.');
  const row = raw as Record<string, unknown>;
  if (typeof row.username !== 'string' || !SYNTHETIC_D1_USERNAME.test(row.username) ||
      row.role !== 'student' || typeof row.active !== 'boolean' ||
      typeof row.passwordResetRequired !== 'boolean' ||
      typeof row.createdAt !== 'number' || !Number.isFinite(row.createdAt)) {
    throw new Error('D1 trả về thông tin tài khoản giả không hợp lệ.');
  }
  return row as unknown as SyntheticD1Account;
}
export async function listSyntheticD1Accounts(idToken: string): Promise<SyntheticD1Account[]> {
  const result = await postStaging('/api/auth/admin/unit-accounts',{action:'list'},idToken);
  if (result.mode !== 'synthetic-only' || !Array.isArray(result.accounts) || result.accounts.length > 50) {
    throw new Error('Máy chủ trả về danh sách tài khoản thử nghiệm không hợp lệ.');
  }
  return result.accounts.map(parseSyntheticD1Account);
}
export async function createSyntheticD1Account(idToken: string): Promise<SyntheticD1Account> {
  const result = await postStaging('/api/auth/admin/unit-accounts',{action:'create'},idToken);
  if (result.mode !== 'synthetic-only') throw new Error('Máy chủ chưa xác nhận môi trường thử nghiệm.');
  return parseSyntheticD1Account(result.account);
}
export async function changeSyntheticD1AccountStatus(
  idToken: string, username: string, active: boolean,
): Promise<void> {
  if (!SYNTHETIC_D1_USERNAME.test(username)) throw new Error('Chỉ hỗ trợ tài khoản test_unit_ giả.');
  const result = await postStaging('/api/auth/admin/unit-accounts',{
    action: active ? 'unlock' : 'lock', username,
  },idToken);
  if (result.mode !== 'synthetic-only' || result.username !== username || result.active !== active) {
    throw new Error('Không nhận được xác nhận thay đổi trạng thái từ máy chủ.');
  }
}
export async function deleteSyntheticD1Account(idToken: string, username: string): Promise<void> {
  if (!SYNTHETIC_D1_USERNAME.test(username)) throw new Error('Chỉ hỗ trợ tài khoản test_unit_ giả.');
  const result = await postStaging('/api/auth/admin/unit-accounts',{action:'delete',username},idToken);
  if (result.mode !== 'synthetic-only' || result.deleted !== true || result.username !== username) {
    throw new Error('Máy chủ không xác nhận xóa tài khoản thử nghiệm.');
  }
}

export interface SyntheticTemporaryCredential {
  username: string;
  temporaryPassword: string;
}
export async function resetSyntheticD1AccountPassword(
  idToken: string, username: string,
): Promise<SyntheticTemporaryCredential> {
  if (!SYNTHETIC_D1_USERNAME.test(username)) throw new Error('Chỉ hỗ trợ tài khoản test_unit_ giả.');
  const result = await postStaging('/api/auth/admin/unit-accounts',{
    action:'reset-password',username,
  },idToken);
  if (result.mode !== 'synthetic-only' || result.username !== username ||
      typeof result.temporaryPassword !== 'string' ||
      !/^[A-Za-z0-9_-]{20,32}$/.test(result.temporaryPassword)) {
    throw new Error('Không nhận được mật khẩu tạm hợp lệ từ D1 staging.');
  }
  return {username,temporaryPassword:result.temporaryPassword};
}

/**
 * STAGING ONLY: verifies a synthetic temporary password on the Cloudflare
 * backend. Does not grant access, save the password, or sign in to Firebase.
 */
export async function verifySyntheticD1TemporaryPassword(
  username: string, password: string,
): Promise<void> {
  if (!IS_FIREBASE_STAGING || !SYNTHETIC_D1_USERNAME.test(username.trim().toLowerCase())) {
    throw new Error('Chỉ hỗ trợ tài khoản giả test_unit_ trên staging.');
  }
  await postStaging('/api/auth/student/unit-verify',{
    username:username.trim().toLowerCase(),password,
  });
  throw new Error('Chức năng đăng nhập tài khoản tập trung chưa được kích hoạt.');
}

/** One-time forced password change for STAGING synthetic accounts only.
 *  Does not sign in the user, issue a Firebase token or persist the password.
 */
export async function changeSyntheticD1Password(
  username: string, temporaryPassword: string, newPassword: string,
): Promise<void> {
  if (!IS_FIREBASE_STAGING || !SYNTHETIC_D1_USERNAME.test(username.trim().toLowerCase())) {
    throw new Error('Chỉ hỗ trợ tài khoản giả test_unit_ trên staging.');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 12 ||
      newPassword.length > 128 || !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword) ||
      !/[^a-zA-Z0-9]/.test(newPassword) || /\s/.test(newPassword) ||
      temporaryPassword === newPassword) {
    throw new Error('Mật khẩu mới phải dài 12–128 ký tự, gồm chữ hoa, chữ thường, số, ký tự đặc biệt, không có khoảng trắng và khác mật khẩu cũ.');
  }
  const result = await postStaging('/api/auth/student/unit-change-password',{
    username:username.trim().toLowerCase(),temporaryPassword,newPassword,
  });
  if (result.mode!=='synthetic-only' || result.username!==username.trim().toLowerCase() ||
      result.passwordChanged!==true || result.loginEnabled!==false) {
    throw new Error('Không nhận được xác nhận đổi mật khẩu từ Cloudflare D1.');
  }
}
