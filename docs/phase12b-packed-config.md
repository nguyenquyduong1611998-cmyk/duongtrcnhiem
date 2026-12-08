# PR139 — optional compact Preview configuration

No changes to Cloudflare, Firebase or D1. No migration, secret transfer or activation. Individual legacy flags continue unchanged if the relevant pack is absent. Workers Free has a documented 64 text+secret variables per Worker limit; each pack is bounded to 4096 characters, below the 5 KB value limit. Count actual Preview variables before changes.

## Format
Two optional Text variables, each a JSON **array of exact enabled flag names**. The allowlists live in functions/_shared/phase12b-packed-config.mjs. Omitted allowlisted flags within a present pack resolve to the string "false". Identical old individual values may coexist for migration, but conflicting values deny requests (backend 503) or fail build (UI). Unknown names, wrong types, duplicate entries, invalid JSON or overlength inputs are rejected. A missing pack preserves individual behavior. Do not set an empty value; remove the variable if unused.

PHASE12B_OWNER_RUNTIME_CONFIG: 11 allowlisted preflight/Owner feature flags. Normalized into a fresh request-local environment before the original guards in all 15 Owner endpoints. No binding, mode, lock, checkpoint, floor, transfer pilot/reservation, Firebase identity/credentials or secret can be packed. Keep these separate. Existing feature-specific Phase4/5/6/8B/9/10 backend flags unchanged. No student routes changed.

VITE_PHASE12B_UI_CONFIG: 11 existing Phase9/10 UI flags plus 5 new Owner UI flags. Vite resolves via loadEnv and defines only the exact public flag strings at build time. All existing UI host, staging, paused legacy and nested gate checks retained. No credentials or backend values in VITE variables. This pack is public. Redeploy after approved config change.

## Migration (not executed by this PR)
1. Keep current deployed Preview and all current settings; record exact names and non-secret flag values privately. Do not copy secrets into screenshots, VITE variables or source. Merge after tests and retain independently approved build per PR138.
2. For UI only, use pack containing exactly the currently true allowlisted Phase9/10 flags (11 in current operator report; verify actual names). Keep new Owner flags omitted initially. Allow identical overlap while checking if within quota. Otherwise stage removing the redundant individual UI flags together with setting the equivalent pack in one approved settings save; do not redeploy midway. Check final count and exact UI parity on PC and iPhone. This replaces 11 entries with one (10 saved); later enabling five Owner UI features in pack uses no extra entries. Do not remove any flags outside this allowlist.
3. Separately review required runtime settings, independent lookup service account, proof/consent keys, current checkpoint/floor and journal head. Add the runtime pack only with approval, keeping actual transfer pilot false and reservation absent. The pack never activates a transfer on its own. If all 11 runtime flags enabled, they occupy one variable rather than eleven.
4. The estimated 58 existing vars becomes 48 after UI compaction; final count must include all required independent vars and reserved space for reservation before activation. Actual count and live config are not verified. Do not upgrade or delete unrelated settings to fit.
5. Use current build and checkpoint for normal operator gate; verify no regressions and actual role denial. No rollback to pre-cutover binaries as a recovery method.

Six new tests cover no-pack identity, strict allowlist, conflicts on all 15 actual routes, packed-only signed HTTP reads, public UI definitions, transfer remains separately gated. AUTH-02 BLOCKED, NO_GO until live evidence and operator approval.
