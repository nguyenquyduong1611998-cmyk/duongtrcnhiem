// Phase 4K — exact, separately opted-in Cloudflare Pages preview alias.
// A git branch preview cannot use the canonical test Pages hostname.
// This is an ALLOWLIST of TWO exact hosts, not a *.pages.dev wildcard.
// Preview branch aliases are lowercased with "/" replaced by "-"; the
// ACTUAL alias confirmed in Cloudflare Pages check for commit 0cc4159.
// Both environments still require requireStaging(), Firebase auth and
// the default-OFF Phase 4 feature flags. No automatic deployment occurs.
export const PHASE4_PINNED_STAGING_HOST='duongtrcnhiem-test.pages.dev';
export const PHASE4_PILOT_PREVIEW_HOST=
  'feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';

export function isApprovedPhase4StagingHost(request,env){
  const desired=env?.PHASE4_STAGING_HOSTNAME;
  if(desired!==PHASE4_PINNED_STAGING_HOST&&
     desired!==PHASE4_PILOT_PREVIEW_HOST)return false;
  // The preview host is NEVER enabled by the normal staging host variable
  // alone, including when the variable is mistakenly copied between
  // production and preview environments.
  if(desired===PHASE4_PILOT_PREVIEW_HOST &&
     env?.PHASE4_PREVIEW_HOST_OPT_IN!=='true')return false;
  try{
    const url=new URL(request.url);
    return url.protocol==='https:'&&
      url.hostname===desired&&url.port===''&&
      url.username===''&&url.password==='';
  }catch{return false;}
}

// Final release candidate: explicit canonical-host opt-in, separate D1.
// Does not enable any other exam, Owner, or legacy route.
export function isApprovedPhase4ReleaseHost(request,env){
  return env?.PHASE4_RELEASE_HOST_OPT_IN==='true' &&
    env.PHASE4_STAGING_HOSTNAME===PHASE4_PINNED_STAGING_HOST &&
    env.PHASE4_PREVIEW_HOST_OPT_IN!=='true' &&
    !!env.AUTH_DB && !env.AUTH_DB_PREVIEW &&
    isApprovedPhase4StagingHost(request,env);
}

// Owner release uses the existing locked authority; no legacy or diagnostic-only
// admission on the canonical host. The independently retained floor is required.
export function approvedOwnerRuntimeHost(request,env){
  if(isApprovedPhase4ReleaseHost(request,env)){
    const checkpoint=env.PHASE8B_OWNER_CUTOVER_CHECKPOINT;
    return env.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot' &&
      env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED==='true' &&
      env.PHASE8B_OWNER_CUTOVER_LOCK==='locked' &&
      typeof checkpoint==='string' && checkpoint.length>0 &&
      env.PHASE12B_OWNER_CHECKPOINT_FLOOR===checkpoint
      ? PHASE4_PINNED_STAGING_HOST : null;
  }
  return env?.PHASE4_STAGING_HOSTNAME===PHASE4_PILOT_PREVIEW_HOST &&
    isApprovedPhase4StagingHost(request,env) ? PHASE4_PILOT_PREVIEW_HOST : null;
}

// Ordinary canonical Owner sessions: up to 24 hours after Google authentication.
// Preview and sensitive transfer operations retain their original fresh-auth window.
export const ownerSessionMaxAge=(request,env)=>approvedOwnerRuntimeHost(request,env)===PHASE4_PINNED_STAGING_HOST?86400:300;
