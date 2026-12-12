'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { predict, rerank, encoder } = require('../src/qkv');
const { docsSearch } = require('../src/tools/docs-search');
const { search } = require('../src/qdrant-client');
const vector = j => Array.from({length:1024},(_,i)=>Number(i===j));
const make = i => ({id:String(i), score:1-i/100, vector:vector(i),
  payload:{title:'Title',text:'content '+i,source:'/muonroi-docs/docs/guide-'+i+'.md'}});

test('QKV is finite, does not mutate inputs and rejects invalid vectors',()=>{
  const rows = [make(0),make(1)];
  const before = structuredClone(rows);
  const ranked = rerank('guide',vector(0),rows);
  assert.ok(ranked[0].score >= ranked[1].score);
  assert.deepEqual(rows,before);
  assert.equal(predict('one',vector(1),[make(1)]).length,2);
  for (const bad of [[],vector(-1),[NaN,...vector(2).slice(1)],null]) {
    assert.throws(()=>predict('query',vector(0),[{...make(0),vector:bad}]));
  }
});

test('docs_search enables QKV by default and isolates dense callers',async t=>{
  // Keep developer config out of the mock. The test file cannot be a home directory.
  t.mock.method(require('node:os'),'homedir',()=>__filename);
  const env={EXPERIENCE_QDRANT_URL:'http://mock.invalid',EXPERIENCE_EMBED_MODEL:encoder,
    EXPERIENCE_EMBED_PROVIDER:'openai',DOCS_RANKER:''};
  for(const [k,v] of Object.entries(env)) {
    const old=process.env[k];
    process.env[k]=v;
    t.after(()=>{if(old===undefined) delete process.env[k];else process.env[k]=old;});
  }
  const requests=[],events=[];
  t.mock.method(console,'error',(tag,row)=>events.push(JSON.parse(row)));
  let state='normal';
  t.mock.method(global,'fetch',async(url,opts)=>{
    const body=JSON.parse(opts.body);
    if (body.input) return Response.json({data:[{embedding:vector(5)}]});
    requests.push(body);
    if (state==='http') return new Response(null,{status:503});
    const points=Array.from({length:state==='empty'?0:body.limit},(_,i)=>make(i));
    if (state==='bad') delete points[0].vector;
    return Response.json({result:{points}});
  });
  const q='private search phrase';
  for(const k of [1,5,16,20,100]) {
    const rows=await docsSearch({query:q,topK:k});
    assert.equal(rows.length,Math.min(20,k));
    assert.equal(requests.at(-1).with_vector,true);
    assert.equal(requests.at(-1).limit,Math.min(20,Math.max(16,k)));
    assert.equal(events.at(-1).mode,'qkv');
    assert.equal(rows[0].docId,'5');
    assert.deepEqual(Object.keys(rows[0]),['docId','score','title','excerpt','source']);
    assert.ok(rows.every((r,i)=>r.score>=0 && r.score<=1 && (!i || r.score<=rows[i-1].score)));
  }
  assert.equal(requests.length,5);
  assert.ok(!JSON.stringify(events).includes(q));
  assert.equal((await search(q,2))[0].docId,'0');
  assert.equal(requests.at(-1).with_vector,undefined);
  state='empty';
  assert.deepEqual(await docsSearch({query:q}),[]);
  state='bad';
  assert.equal((await docsSearch({query:q}))[0].score,1);
  assert.equal(events.at(-1).mode,'fallback-payload');
  state='normal';
  process.env.EXPERIENCE_EMBED_MODEL='other';
  await docsSearch({query:q});
  assert.equal(events.at(-1).mode,'fallback-model');
  assert.equal(requests.at(-1).limit,5);
  process.env.EXPERIENCE_EMBED_MODEL=encoder;
  process.env.DOCS_RANKER='cosine';
  assert.equal((await docsSearch({query:q}))[0].docId,'0');
  assert.equal(requests.at(-1).with_vector,undefined);
  state='http';
  await assert.rejects(docsSearch({query:q}),/503/);
});
