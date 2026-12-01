import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc,query,where,serverTimestamp,Timestamp,writeBatch} from 'firebase/firestore';

// Refuse to run against any real project or a non-loopback emulator.
// No application Firebase config, production credentials or live resources.
const projectId='demo-owner-barrier-pr59';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const oldRules=readFileSync(new URL('./firestore.staging.rules',import.meta.url),'utf8');
const draftRules=readFileSync(new URL('./firestore.owner-barrier.draft.rules',import.meta.url),'utf8');
const oldOwner=/request\.auth\.uid\s*==\s*'([A-Za-z0-9_-]+)'/.exec(oldRules)?.[1];
assert.ok(oldOwner);
const registryAdmin='syntheticRegistryAdmin',candidate='syntheticCandidate',person='syntheticGoogleStudent';
const a='student_'+'a'.repeat(32),b='student_'+'b'.repeat(32);
const google={firebase:{sign_in_provider:'google.com'},email_verified:true,email:'demo@example.invalid'};
const custom={firebase:{sign_in_provider:'custom'}};
const stamp=Timestamp.fromMillis(1000);
const probe=uid=>({ownerUid:uid,marker:'SYNTHETIC_ONLY',resultType:'DEMO_SYNC_PROBE',score:7,createdAt:serverTimestamp()});
const seeded={
  ['admins/'+oldOwner]:{uid:oldOwner},
  ['admins/'+registryAdmin]:{uid:registryAdmin},
  'managed_accounts/account1':{scope:'unit_490',marker:'synthetic'},
  'account_directory/account1':{visibility:'public',marker:'synthetic'},
  'topics/public1':{visibility:'public',title:'Synthetic public topic'},
  'topics/private1':{visibility:'private'},
  'topics/public1/questions/question1':{topicId:'public1',visibility:'public',correctIndex:0},
  'topics/public1/questions/private1':{topicId:'public1',visibility:'private'},
  'attempts/other1':{scope:'unit_490',ownerUid:person,score10:7},
  'honor_entries/other1':{visibility:'public',ownerUid:person,score10:7},
  'sync_probes/probe1':{uid:oldOwner},
  'account_sync_probes/synthetic_student_01':{id:'synthetic_student_01',username:'hocvien_gia_lap_01',role:'student',active:true,marker:'SYNTHETIC_ONLY',createdAt:stamp},
  ['demo_result_probes/'+a]:{...probe(a),createdAt:stamp},
  'authority_mirror/singleton':{uid:candidate,epoch:2},
  'unknown/path':{marker:'synthetic'}
};
async function environment(rules){
  const env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8080,rules}});
  try{
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore(),batch=writeBatch(db);
      for(const [path,data] of Object.entries(seeded))batch.set(doc(db,path),data);
      await batch.commit();
    });
    return env;
  }catch(e){await env.cleanup();throw e;}
}
const auth=(env,uid,claims=google)=>env.authenticatedContext(uid,claims).firestore();

test('legacy positive control: bootstrap and registry really have independent Firestore authority',async()=>{
  const env=await environment(oldRules);
  try{
    for(const uid of [oldOwner,registryAdmin]){
      const db=auth(env,uid);
      await assertSucceeds(getDoc(doc(db,'managed_accounts/account1')));
      await assertSucceeds(getDoc(doc(db,'attempts/other1')));
    }
    await assertSucceeds(getDocs(query(collection(auth(env,oldOwner),'managed_accounts'),where('scope','==','unit_490'))));
    await assertFails(getDoc(doc(auth(env,candidate),'managed_accounts/account1')));
  }finally{await env.cleanup();}
});

test('deny-first candidate: no direct privileged access, even from old tokens or registry members',async()=>{
  const env=await environment(draftRules);
  try{
    const actors=[auth(env,oldOwner),auth(env,registryAdmin),auth(env,candidate),
      auth(env,oldOwner,{...google,admin:true,owner:true,authority_epoch:1}),
      auth(env,candidate,{...google,admin:true,owner:true,authority_epoch:2}),
      auth(env,oldOwner,custom),auth(env,a,custom),env.unauthenticatedContext().firestore()];
    const privatePaths=['admins/'+oldOwner,'admins/'+registryAdmin,'managed_accounts/account1',
      'account_directory/account1','attempts/other1','honor_entries/other1',
      'sync_probes/probe1','authority_mirror/singleton','unknown/path'];
    const mutablePaths=[...privatePaths,'topics/public1','topics/public1/questions/question1','account_sync_probes/synthetic_student_01'];
    for(const db of actors){
      for(const path of privatePaths)await assertFails(getDoc(doc(db,path)));
      for(const path of ['admins','managed_accounts','account_directory','attempts','honor_entries','sync_probes','authority_mirror','unknown']){
        await assertFails(getDocs(collection(db,path)));
      }
      for(const path of mutablePaths){
        await assertFails(updateDoc(doc(db,path),{marker:'attempted mutation'}));
        await assertFails(deleteDoc(doc(db,path)));
        const parent=path.slice(0,path.lastIndexOf('/'));
        await assertFails(setDoc(doc(db,parent+'/new1'),{marker:'attempted create'}));
      }
      // Explicit privileged queries used by the old browser.
      await assertFails(getDocs(query(collection(db,'managed_accounts'),where('scope','==','unit_490'))));
      await assertFails(getDocs(query(collection(db,'account_directory'),where('visibility','==','public'))));
      await assertFails(getDocs(query(collection(db,'attempts'),where('scope','==','unit_490'))));
      await assertFails(getDocs(query(collection(db,'honor_entries'),where('visibility','==','public'))));
    }
    const db=auth(env,oldOwner);
    const batch=writeBatch(db);batch.delete(doc(db,'topics/public1'));batch.set(doc(db,'admins/new1'),{uid:'new1'});
    await assertFails(batch.commit());
    await env.withSecurityRulesDisabled(async ctx=>{
      for(const path of Object.keys(seeded))assert.equal((await getDoc(doc(ctx.firestore(),path))).exists(),true,path);
    });
  }finally{await env.cleanup();}
});

test('ordinary non-admin public reads, personal history and custom DEMO probes retain narrow access',async()=>{
  const env=await environment(draftRules);
  try{
    const guest=env.unauthenticatedContext().firestore(),student=auth(env,person),da=auth(env,a,custom),db=auth(env,b,custom);
    for(const ctx of [guest,student,da]){
      await assertSucceeds(getDoc(doc(ctx,'topics/public1')));
      await assertSucceeds(getDoc(doc(ctx,'topics/public1/questions/question1')));
      await assertSucceeds(getDocs(query(collection(ctx,'topics'),where('visibility','==','public'))));
      await assertSucceeds(getDocs(query(collection(ctx,'topics/public1/questions'),where('visibility','==','public'))));
      await assertFails(getDoc(doc(ctx,'topics/private1')));
      await assertFails(getDoc(doc(ctx,'topics/public1/questions/private1')));
      await assertSucceeds(getDoc(doc(ctx,'account_sync_probes/synthetic_student_01')));
    }
    for(const path of ['attempts/other1','honor_entries/other1']){
      await assertSucceeds(getDoc(doc(student,path)));
      await assertFails(updateDoc(doc(student,path),{score10:10}));
      await assertFails(deleteDoc(doc(student,path)));
      const parent=path.split('/')[0];
      await assertSucceeds(getDocs(query(collection(student,parent),where('ownerUid','==',person))));
      await assertFails(setDoc(doc(student,parent+'/new1'),{ownerUid:person,score10:10}));
      await assertFails(getDoc(doc(da,path)));
    }
    await assertSucceeds(getDoc(doc(da,'demo_result_probes/'+a)));
    await assertFails(getDoc(doc(db,'demo_result_probes/'+a)));
    await assertFails(deleteDoc(doc(db,'demo_result_probes/'+a)));
    await assertFails(getDocs(collection(da,'demo_result_probes')));
    await assertFails(getDoc(doc(auth(env,a),'demo_result_probes/'+a)));
    await assertFails(setDoc(doc(db,'demo_result_probes/'+b),{...probe(b),score:10}));
    await assertFails(setDoc(doc(db,'demo_result_probes/'+b),{...probe(b),extra:'denied'}));
    await assertSucceeds(setDoc(doc(db,'demo_result_probes/'+b),probe(b)));
    await assertSucceeds(getDoc(doc(db,'demo_result_probes/'+b)));
    await assertFails(updateDoc(doc(db,'demo_result_probes/'+b),{score:10}));
    await assertSucceeds(deleteDoc(doc(db,'demo_result_probes/'+b)));
    await assertSucceeds(getDoc(doc(da,'demo_result_probes/'+a)));
    // Account probe that no longer has the fixed synthetic shape fails closed.
    await env.withSecurityRulesDisabled(async ctx=>updateDoc(doc(ctx.firestore(),'account_sync_probes/synthetic_student_01'),{extra:'synthetic'}));
    await assertFails(getDoc(doc(guest,'account_sync_probes/synthetic_student_01')));
  }finally{await env.cleanup();}
});
