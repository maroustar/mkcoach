import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeServer,createQuota,generate,validInput,payload,uidKey} from '../coach.mjs';
const sample={situation:'Je veux avancer dans mon projet.',lens:'grow',profile:{goal:'Développer mon activité',budget:'limited',minutes:15}};
const answer={title:'Clarté',reflection:'Commence par choisir une action précise.',action:'Travaille dix minutes.'};
const token='a.b.c';
async function withServer(options,fn){
  const server=makeServer({verifyToken:async t=>{if(t!==token)throw Error();return {uid:'u1',firebase:{sign_in_provider:'google.com'}};},reserveQuota:async()=>true,generateAnswer:async()=>answer,...options});
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const url='http://127.0.0.1:'+server.address().port;
  try{await fn((body=sample,authorization='Bearer '+token)=>fetch(url+'/coach',{method:'POST',headers:{'Content-Type':'application/json',Authorization:authorization},body:JSON.stringify(body)}),url);}
  finally{await new Promise(ok=>server.close(ok));}
}
test('validates 13 existing approaches and optional profile',()=>{
  for(const lens of ['sto','tao','tra','str','com','grow','smart','solution','roue','epi','soc','prag','kaizen'])assert.equal(validInput({...sample,lens}),true);
  assert.equal(validInput({...sample,profile:{goal:'x',minutes:7,budget:'x'}}),false);
  assert.equal(validInput({...sample,situation:'short'}),false);
  assert.match(payload(sample,'test').messages[0].content,/modèle GROW/);
});
test('health is public; coach rejects old shared token, missing and forged JWT before quota / AI',async()=>{
  let calls=0;await withServer({reserveQuota:async()=>{calls++;return true;},generateAnswer:async()=>{calls++;return answer;}},async(post,url)=>{
    assert.equal((await fetch(url+'/healthz')).status,200);
    for(const h of ['','Bearer old_shared_token_no_longer_valid','Bearer f.a.k'])assert.equal((await post(sample,h)).status,401);
    assert.equal(calls,0);
  });
});
test('verified non-Google provider is denied',async()=>withServer({verifyToken:async()=>({uid:'u1',firebase:{sign_in_provider:'password'}})},async post=>assert.equal((await post()).status,401)));
test('valid Google user receives answer',async()=>withServer({},async post=>{const r=await post();assert.equal(r.status,200);assert.deepEqual(await r.json(),answer);}));
test('malformed request and invalid profile are denied before quota',async()=>{
  let used=false;await withServer({reserveQuota:async()=>{used=true;return true;}},async post=>{assert.equal((await post({...sample,situation:'x'})).status,400);assert.equal((await post({...sample,profile:{}})).status,400);assert.equal(used,false);});
});
test('non-entitled user and capped user are not charged AI',async()=>{
  let called=false;const generateAnswer=async()=>{called=true;return answer;};
  await withServer({canAccess:async()=>false,generateAnswer},async post=>assert.equal((await post()).status,403));
  await withServer({reserveQuota:async()=>false,generateAnswer},async post=>assert.equal((await post()).status,429));
  assert.equal(called,false);
});
test('database error fails closed',async()=>withServer({reserveQuota:async()=>{throw Error();}},async post=>assert.equal((await post()).status,503)));
test('same account cannot consume simultaneous requests',async()=>{
  let release,started;const gate=new Promise(r=>release=r),began=new Promise(r=>started=r);
  await withServer({generateAnswer:async()=>{started();await gate;return answer;}},async post=>{
    const first=post();await began;assert.equal((await post()).status,429);release();assert.equal((await first).status,200);
  });
});
test('persistent quota separates users, enforces total, resets on UTC day',async()=>{
  const data=new Map();let tail=Promise.resolve();
  const db={collection:()=>({doc:id=>id}),runTransaction:cb=>{const p=tail.then(async()=>{const writes=new Map();const result=await cb({get:async key=>({data:()=>data.get(key)}),set:(key,v)=>writes.set(key,v)});for(const [k,v] of writes)data.set(k,v);return result;});tail=p.catch(()=>{});return p;}};
  const reserve=createQuota(db,{daily:2,globalDaily:3,perMinute:1}),t=Date.UTC(2026,11,14);
  assert.equal(await reserve('a',t),true);
  assert.equal(await reserve('a',t),false);
  assert.equal(await reserve('b',t),true);
  assert.equal(await reserve('a',t+60000),true);
  assert.equal(await reserve('c',t+60000),false);
  assert.equal(await reserve('a',t+86400000),true);
  assert.equal(data.get(uidKey('a')).count,1);
});
test('Groq key stays in upstream auth header and output is validated',async()=>{
  const r=await generate(sample,{key:'server-only',model:'test',fetcher:async(url,opts)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(opts.headers.Authorization,'Bearer server-only');
    assert.equal(opts.body.includes('server-only'),false);
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(answer)}}]})};
  }});assert.deepEqual(r,answer);
});
import {betaAccess} from '../coach.mjs';
test('health variants only',()=>withServer({},async(_,url)=>{
 for(const p of ['/healthz','/healthz/','/healthz?t=1','/healthz/?t=1']){
   assert.deepEqual(await (await fetch(url+p)).json(),{status:'ok'});
   assert.equal((await fetch(url+p,{method:'HEAD'})).status,200);
 }
 assert.equal((await fetch(url+'/healthzz')).status,404);
 assert.equal((await fetch(url+'/healthz',{method:'POST'})).status,404);
}));
test('beta fails closed',async()=>{
 for(const raw of [undefined,'',' , ','pending','other']){
  await withServer({canAccess:betaAccess(raw)},async post=>assert.equal((await post()).status,403));
 }
 assert.equal(betaAccess('pending')('pending'),false);
});
test('13 HTTP requests with mock Google, database and Groq',async()=>{
 const prompts=new Set();
 await withServer({canAccess:betaAccess(' u1 '),generateAnswer:x=>generate(x,{key:'mock',model:'mock',fetcher:async(_,opts)=>{
  prompts.add(JSON.parse(opts.body).messages[0].content);
  return Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
 }})},async post=>{
  for(const lens of 'sto tao tra str com epi soc pra kai grow smart sol wheel'.split(' ')){
   const r=await post({...sample,lens});assert.equal(r.status,200);assert.deepEqual(await r.json(),answer);
  }
 });
 assert.equal(prompts.size,13);
});
test('Groq retries only JSON failures within one timeout',async()=>{
 const seen=[];
 const out=await generate(sample,{key:'mock',model:'mock',fetcher:async(_,opts)=>{
  seen.push(opts);
  return seen.length===1?Response.json({error:{code:'json_validate_failed'}},{status:400}):Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
 }});
 assert.deepEqual(out,answer);
 assert.equal(seen.length,2);
 assert.equal(seen[0].signal,seen[1].signal);
 assert.equal(JSON.parse(seen[1].body).temperature,0);
});
test('No retry on quota, credentials or other bad requests',async()=>{
 for(const status of [400,401,403,429,503]){
  let calls=0;
  await assert.rejects(generate(sample,{key:'mock',model:'mock',fetcher:async()=>{calls++;return Response.json({error:{code:'other'}},{status});}}));
  assert.equal(calls,1);
 }
});
test('Repeated JSON failures stop after two requests',async()=>{
 let calls=0;
 await assert.rejects(generate(sample,{key:'mock',model:'mock',fetcher:async()=>{calls++;return Response.json({choices:[]});}}));
 assert.equal(calls,2);
});
