import {ADMIN_UID,verifiedGoogleIdentity} from './auth.mjs';

// Role discovery only. This helper is NOT an authorization grant for any
// existing Admin endpoint, Firestore permission or local Admin shell.
export async function readPreviewGoogleAdminRole(request,db){
  const identity=await verifiedGoogleIdentity(request);
  if(!identity)return null;
  if(identity.uid===ADMIN_UID)return 'owner';
  if(!identity.emailVerified||identity.uid.startsWith('student_')||!db?.prepare)return null;
  const row=await db.prepare(`SELECT role,active FROM preview_google_admin_roles
    WHERE firebase_uid=? AND granted_by=? AND role='observer' AND active=1
      AND NOT EXISTS(SELECT 1 FROM preview_google_admin_invites i WHERE i.candidate_uid=preview_google_admin_roles.firebase_uid AND substr(i.approval_nonce,1,4)='t82_')`)
    .bind(identity.uid,ADMIN_UID).first();
  return row?.role==='observer'&&row.active===1?'observer':null;
}
