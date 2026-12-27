'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {geometry, replay, MiB} = require('./canopy');
const model = require('./examples/qwen.json');
const trace = require('./examples/trace.json');
const open = (id, tokens = 33) => ({op:'open',id,at:1,tokens,prefix:'book',prefixTokens:31});
const close = id => ({op:'close',id,at:1});
const simulate = (events, opts) => replay(model,events,opts);

test('GQA uses KV heads, explicit head size and storage width', () => {
  assert.equal(geometry(model).tokenBytes,12288);
  assert.equal(geometry({...model,head_dim:128},16,1).pageBytes,196608);
  assert.equal(geometry({...model,num_key_value_heads:null}).tokenBytes,86016);
});

test('unsupported geometry fails early', () => {
  for (const patch of [{use_sliding_window:true},{model_type:'t5'},{layer_types:['full_attention']},
    {num_key_value_heads:4},{hidden_size:895},{num_hidden_layers:0},{max_position_embeddings:0}])
    assert.throws(() => geometry({...model,...patch}));
  for (const opt of [{block:0},{budgetMiB:-1},{block:Number.MAX_SAFE_INTEGER},{bytes:3}])
    assert.throws(() => simulate(trace,opt));
});

test('only whole blocks share, release on last close, allow reopening', () => {
  const rows = simulate([open('a'),open('b'),close('a'),close('b'),open('a')]).timeline;
  assert.deepEqual(rows.map(r=>r.shared), [3,5,3,0,3]);
  assert.equal(rows[1].unusedSlots,30);
});

test('distinct namespaces and short prefixes stay private', () => {
  const rows = simulate([open('a'),{...open('b'),prefix:'b'},
    {...open('c'),prefix:'s',prefixTokens:12},{...open('d'),prefix:'s',prefixTokens:12}]).timeline;
  assert.ok(rows.every(r=>r.private===r.shared));
});

test('boundary, instantaneous overflow and append', () => {
  const result = simulate([open('a',32),{at:1,op:'append',id:'a',tokens:1},close('a')],
    {budgetMiB:2*196608/MiB}).policies.shared;
  assert.deepEqual(result.firstOver, {at:1,event:2});
  assert.equal(result.overMs,0);
  assert.equal(result.peakPages,3);
});

test('invalid traces, inconsistent prefixes and context overflow', () => {
  for (const events of [[],[close('a')],[open('a'),open('a')],[open('a'),{...close('a'),at:0}],
    [open('a'),{...open('b'),prefixTokens:32}], [open('a',30)], [open('a',32769)],
    [open('a',32768),{op:'append',at:1,id:'a',tokens:1}],
    [{...open('a'),bad:0}],[{...open('a'),prefix:undefined}],[{...open('a'),op:'pause'}]])
    assert.throws(() => simulate(events));
});

test('open trace uses a declared observation horizon without adding events', () => {
  const opts={budgetMiB:0.1,untilMs:501};
  const r=simulate([open('a')],opts);
  assert.equal(r.timeline.length,1);
  assert.equal(r.policies.private.overMs,500);
  assert.equal(r.policies.shared.pageMs,1500);
  assert.equal(r.observation.openAtEnd,1);
  assert.match(require('./chart').chart(r),/H966V425/);
  assert.throws(()=>simulate([open('a')],{untilMs:0}));
});

test('reference replay and redaction', () => {
  const r = simulate(trace,{budgetMiB:48});
  assert.equal(r.policies.private.overMs,310);
  assert.equal(r.policies.shared.peakBytes,37.5*MiB);
  assert.ok(!JSON.stringify(r).includes('manual-v1'));
  assert.equal(r.timeline.at(-1).tokens,0);
});

test('2,000 randomized events match an independent set of individual pages', () => {
  const events = [], expected = [], active = new Map();
  let seed = 41;
  const rand = n => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) % n;
  for (let at=0; at<2000; at++) {
    const id = String(rand(31));
    const tokens = 32 + rand(50);
    if (!active.has(id)) {
      const prefix = 'p' + rand(5);
      active.set(id,{tokens,prefix});
      events.push({...open(id,tokens),at,prefix});
    } else if (rand(3)) {
      active.get(id).tokens += tokens;
      events.push({at,id,tokens,op:'append'});
    } else {
      active.delete(id);
      events.push({...close(id),at});
    }
    const pool = new Set();
    let total = 0;
    for (const [request,r] of active) {
      for (let offset=0;offset<r.tokens;offset+=8) {
        total++;
        pool.add((offset + 8 <= 31 ? r.prefix : request) + '-' + offset);
      }
    }
    expected.push([total,pool.size]);
  }
  assert.deepEqual(simulate(events,{block:8}).timeline.map(r=>[r.private,r.shared]),expected);
});

test('CLI returns 0, 1 and 2 and emits parseable reports', () => {
  const invoke = (...args) => spawnSync(process.execPath, ['cli.js','examples/qwen.json',
    'examples/trace.json','--budget-mib','48',...args],{encoding:'utf8'});
  const ok = invoke('--json');
  assert.equal(ok.status,0);
  assert.equal(JSON.parse(ok.stdout).capacity,256);
  assert.equal(invoke('--policy','private').status,1);
  assert.equal(invoke('--policy','unknown').status,2);
  assert.match(invoke('--svg').stdout,/<svg xmlns/);
});
