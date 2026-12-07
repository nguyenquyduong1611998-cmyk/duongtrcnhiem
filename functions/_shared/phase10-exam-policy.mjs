// PR104: immutable publication policy; absent/null means original full shuffle.
export function validPolicy(p,n){
 return !!p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).sort().join(',')==='count,shuffleOptions,shuffleQuestions'&&Number.isInteger(n)&&n>=1&&n<=500&&Number.isInteger(p.count)&&p.count>=1&&p.count<=n&&typeof p.shuffleQuestions==='boolean'&&typeof p.shuffleOptions==='boolean';
}
export function canonicalPolicy(p,n){
 if(!validPolicy(p,n))throw Error('INVALID_POLICY');
 return JSON.stringify({count:p.count,shuffleQuestions:p.shuffleQuestions,shuffleOptions:p.shuffleOptions});
}
export function publicationPolicy(row,n){
 const raw=row.session_policy_json;
 if(raw===undefined||raw===null)return {count:n,shuffleQuestions:true,shuffleOptions:true};
 if(typeof raw!=='string'||raw.length>100)throw Error('POLICY_CORRUPT');
 const p=JSON.parse(raw);if(canonicalPolicy(p,n)!==raw)throw Error('POLICY_CORRUPT');return p;
}
export async function policyInstalled(db){
 const r=await db.prepare('PRAGMA table_info(phase9_exam_publications)').all();
 if(r?.success!==true||!Array.isArray(r.results)||!r.results.length)throw Error('SCHEMA_UNAVAILABLE');
 return r.results.some(x=>x.name==='session_policy_json');
}
