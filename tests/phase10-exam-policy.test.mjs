import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validPolicy,canonicalPolicy,publicationPolicy} from '../functions/_shared/phase10-exam-policy.mjs';
import {buildSessionMapping,validSessionMapping,gradeSessionAnswers} from '../functions/_shared/phase10-exam-session.mjs';
import {prepareExamPolicy,decodeAdminPublications,decodeStudentCatalog,isPhase10ExamPolicyUiEnabled} from '../src/utils/phase9ExamPublicationClient.mjs';
const fixed={count:2,shuffleQuestions:false,shuffleOptions:false};
test('bounded random subset, independent order switches, fixed source ordering and grading denominator',()=>{
 for(const n of [1,2,3,500])for(const count of [...new Set([1,n,Math.max(1,n-1)])])for(const shuffleQuestions of [true,false])for(const shuffleOptions of [true,false]){
  const p={count,shuffleQuestions,shuffleOptions},m=buildSessionMapping(n,()=>0,p);
  assert.equal(validSessionMapping(m,n,p),true);assert.equal(m.length,count);
  if(!shuffleQuestions)assert.deepEqual(m.map(x=>x[0]),m.map(x=>x[0]).sort((a,b)=>a-b));
  if(!shuffleOptions)assert.ok(m.every(x=>JSON.stringify(x.slice(1))==='[0,1,2,3]'));
  const q=Array.from({length:n},(_,i)=>({correctIndex:i%4})),a=m.map(([i,...opts])=>opts.indexOf(q[i].correctIndex));
  assert.deepEqual(gradeSessionAnswers(q,m,a,p),{answered:count,correct:count,scoreTenths:100});
  assert.deepEqual(gradeSessionAnswers(q,m,a.map(()=>null),p),{answered:0,correct:0,scoreTenths:0});
 }
 assert.deepEqual(buildSessionMapping(3,()=>0,fixed),[[1,0,1,2,3],[2,0,1,2,3]]);
 assert.deepEqual(buildSessionMapping(3,()=>0,{...fixed,shuffleQuestions:true}),[[1,0,1,2,3],[2,0,1,2,3]]);
 assert.deepEqual(buildSessionMapping(3,()=>0,{...fixed,shuffleOptions:true}),[[1,1,2,3,0],[2,1,2,3,0]]);
 assert.deepEqual(gradeSessionAnswers([{correctIndex:0},{correctIndex:1},{correctIndex:2}],[[1,0,1,2,3],[2,0,1,2,3]],[1,null],fixed),{answered:1,correct:1,scoreTenths:50});
 for(const m of [[[0,0,1,2,3],[0,0,1,2,3]],[[2,0,1,2,3],[1,0,1,2,3]],[[0,1,0,2,3],[1,0,1,2,3]],[[0,0,1,2,3],[3,0,1,2,3]]])assert.equal(validSessionMapping(m,3,fixed),false);
});
test('strict canonical policy, legacy compatibility and client projection',()=>{
 assert.deepEqual(publicationPolicy({},3),{count:3,shuffleQuestions:true,shuffleOptions:true});
 assert.deepEqual(publicationPolicy({session_policy_json:null},3),{count:3,shuffleQuestions:true,shuffleOptions:true});
 assert.deepEqual(publicationPolicy({session_policy_json:canonicalPolicy(fixed,3)},3),fixed);
 for(const p of [{...fixed,count:0},{...fixed,count:4},{...fixed,count:1.5},{...fixed,shuffleOptions:0},{...fixed,extra:true}])assert.equal(validPolicy(p,3),false);
 assert.throws(()=>publicationPolicy({session_policy_json:'{}'},3));
 assert.deepEqual(prepareExamPolicy('2',false,false,3),fixed);
 for(const s of ['','0','4','1.5','2e0',' 2'])assert.throws(()=>prepareExamPolicy(s,false,false,3));
 const pub={publicationId:'p9_exam_'+'a'.repeat(32)+':1',title:'DEMO',minutes:1,publishedAt:1000,questionCount:2,withdrawnAt:null,policy:{...fixed,sourceCount:3}};
 assert.deepEqual(decodeAdminPublications({publications:[pub]}),[pub]);
 for(const p of [{...pub.policy,sourceCount:1},{...pub.policy,count:1},{...pub.policy,extra:true}])assert.throws(()=>decodeAdminPublications({publications:[{...pub,policy:p}]}));
 const {withdrawnAt,...student}=pub;assert.throws(()=>decodeStudentCatalog({publications:[student]}));
 assert.equal(isPhase10ExamPolicyUiEnabled('feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev','true',true),true);
 assert.equal(isPhase10ExamPolicyUiEnabled('feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev','true',false),false);
 assert.match(readFileSync('src/App.tsx','utf8'),/VITE_PHASE10_EXAM_POLICY_UI/);
});
