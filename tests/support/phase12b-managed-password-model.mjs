// OFFLINE POLICY MODEL ONLY. Not a JWT verifier, provider client, or runtime authorization.
// All evidence in tests is fabricated. A real adapter must authenticate the provider and
// verify signature, claims and revocation independently; never accept evidence from a browser.
const project='fixture-staging';
const uidPattern=/^fixture_student_[a-z0-9]{12}$/;
const validInt=n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
const validRow=r=>r&&r.role==='student'&&uidPattern.test(r.uid||'')&&
  r.project===project&&validInt(r.revision)&&validInt(r.epoch)&&validInt(r.cutoff)&&
  ['legacy','frozen','managed','quarantined'].includes(r.mode)&&typeof r.active==='boolean';
const next=(r,fields)=>({...r,...fields,revision:r.revision+1});
export function transition(row,command){
 if(!validRow(row)||!command||command.expectedRevision!==row.revision||
    row.revision===2147483647||!validInt(command.now)||command.now<row.cutoff)return null;
 if(command.action==='freeze'&&row.mode==='legacy'&&row.active&&row.epoch<2147483647)
   return next(row,{mode:'frozen',epoch:row.epoch+1,cutoff:command.now});
 if(command.action==='activate'&&row.mode==='frozen'&&row.active){
   const p=command.providerEvidence;
   if(!p||p.uid!==row.uid||p.project!==row.project||p.provider!=='password'||
      p.checkedByTrustedAdapter!==true||p.disabled!==false||p.passwordResetConfirmed!==true||
      p.oldSessionsRevoked!==true||!validInt(p.resetAt)||p.resetAt<=row.cutoff||p.resetAt>command.now)
     return null;
   return next(row,{mode:'managed',cutoff:command.now});
 }
 // An uncertain external outcome or incident never reopens the legacy credential.
 if(command.action==='quarantine'&&['frozen','managed'].includes(row.mode)&&row.epoch<2147483647)
   return next(row,{mode:'quarantined',active:false,epoch:row.epoch+1,cutoff:command.now});
 return null;
}
// Models only the additional D1 policy after independent, fresh server verification.
// Returns a policy decision, never a token or permission to call a real endpoint.
export function acceptsManagedProof(row,proof,now){
 return !!(validRow(row)&&row.active&&row.mode==='managed'&&validInt(now)&&proof&&
   proof.checkedByTrustedAdapter===true&&proof.notRevoked===true&&
   proof.project===row.project&&proof.uid===row.uid&&proof.provider==='password'&&
   proof.epoch===row.epoch&&validInt(proof.authTime)&&proof.authTime>row.cutoff&&
   proof.authTime<=now&&validInt(proof.issuedAt)&&proof.issuedAt>=proof.authTime&&
   proof.issuedAt<=now&&validInt(proof.expiresAt)&&proof.expiresAt>now);
}
