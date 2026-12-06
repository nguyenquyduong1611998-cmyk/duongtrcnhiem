import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isApprovedPhase4StagingHost,PHASE4_PINNED_STAGING_HOST,PHASE4_PILOT_PREVIEW_HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../functions/_shared/staging-db-binding.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const invPath='tests/fixtures/phase8b-owner-runtime-inventory.json';
const raw=read(invPath),inv=JSON.parse(raw),audit=JSON.parse(read('tests/fixtures/phase12a-release-readiness.json'));
test('release baseline covers the pinned runtime inventory and every endpoint',()=>{
 const bytes=Buffer.from(raw);
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),audit.sourceInventoryBlob);
 const groups={root:0,functions:0,public:0,scripts:0,serverless:0,src:0};
 for(const p of Object.keys(inv.blobs)){const k=p.includes('/')?p.split('/')[0]:'root';assert.ok(Object.hasOwn(groups,k),p);groups[k]++}
 assert.deepEqual(groups,audit.scopeCounts);
 assert.equal(inv.endpoints.length,audit.endpointCount);
 assert.deepEqual(inv.endpoints.map(x=>x.path).sort(),Object.keys(inv.blobs).filter(x=>x.startsWith('functions/api/')).sort());
});
test('unverified release gates never imply production authorization',()=>{
 assert.equal(audit.releaseDecision,'NO_GO');assert.equal(audit.remoteVerified,false);assert.equal(audit.deployAuthorized,false);
 assert.deepEqual(audit.gates.map(g=>g.id).sort(),['AUTH-01','AUTH-02','AUTH-03','CAP-01','DATA-01','DATA-02','DEPLOY-01','E2E-01','OPS-01','PWA-01'].sort());
 for(const g of audit.gates){assert.ok(['BLOCKED','NOT_CHECKED'].includes(g.status));assert.ok(inv.blobs[g.evidence],g.id);assert.ok(g.exit&&g.finding&&g.phase,g.id)}
});
test('Preview host and database isolation remain fail closed',()=>{
 const preview=PHASE4_PILOT_PREVIEW_HOST,canonical=PHASE4_PINNED_STAGING_HOST,other='other.'+canonical;
 const req=h=>new Request('https://'+h+'/api/phase10/session');
 const env={PHASE4_STAGING_HOSTNAME:preview,AUTH_DB:{kind:'canonical'},AUTH_DB_PREVIEW:{kind:'preview'}};
 assert.equal(isApprovedPhase4StagingHost(req(preview),env),false);
 assert.equal(isApprovedPhase4StagingHost(req(preview),{...env,PHASE4_PREVIEW_HOST_OPT_IN:'true'}),true);
 for(const h of [canonical,other,'example.invalid'])assert.equal(isApprovedPhase4StagingHost(req(h),{...env,PHASE4_PREVIEW_HOST_OPT_IN:'true'}),false);
 assert.equal(bindStagingDatabaseForRequest(env,req(preview)).AUTH_DB,env.AUTH_DB_PREVIEW);
 assert.equal(bindStagingDatabaseForRequest({...env,AUTH_DB_PREVIEW:undefined},req(preview)).AUTH_DB,undefined);
 assert.equal(bindStagingDatabaseForRequest(env,req(other)).AUTH_DB,undefined);
});
test('known auth, legacy and production blockers remain visible in reviewed sources',()=>{
 assert.match(read('functions/_shared/auth.mjs'),/NOT standard PBKDF2/);
 assert.match(read('functions/_shared/auth.mjs'),/verifiedGoogleIdentity\(request,ADMIN_UID\)/);
 assert.match(read('src/utils/storage.ts'),/JSON\.stringify\(DEFAULT_ACCOUNTS\)/);
 assert.match(read('src/utils/phase8bLegacyFirestorePause.ts'),/NOT a security boundary/);
 assert.match(read('functions/api/phase10/session.js'),/PHASE4_STAGING_HOSTNAME!==HOST/);
 assert.match(read('functions/api/phase9/admin/exam-drafts.js'),/legacyOwnerRoutesAllowed\(env\)/);
 assert.match(read('functions/_shared/phase10-exam-session.mjs'),/COUNT\(\*\) FROM phase10_exam_sessions\)<2000/);
 assert.match(read('scripts/phase7c-operator-evidence-gate.mjs'),/deployAuthorized:false/);
});
