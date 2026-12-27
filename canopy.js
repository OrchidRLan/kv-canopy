'use strict';

const MiB = 2 ** 20;
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function count(n, name, min = 1) {
  check(Number.isSafeInteger(n) && n >= min, `Invalid ${name} (integer >= ${min} required)`);
  return n;
}

function geometry(c, block = 16, bytes = 2) {
  check(['llama', 'qwen2', 'mistral'].includes(c?.model_type), 'Expected a llama, qwen2 or mistral decoder');
  check(!c.is_encoder_decoder && !c.cross_attention_layers?.length &&
    !c.use_sliding_window && (c.sliding_window == null || c.use_sliding_window === false),
    'Only full self-attention is supported');
  const layers = count(c.num_hidden_layers, 'layer count');
  check(c.layer_types == null || (Array.isArray(c.layer_types) && c.layer_types.length === layers &&
    c.layer_types.every(x => x === 'full_attention')), 'Unsupported layer types');
  const heads = count(c.num_attention_heads, 'attention heads');
  const width = count(c.hidden_size, 'hidden size');
  const headDim = count(c.head_dim ?? width / heads, 'head dimension');
  const kvHeads = count(c.num_key_value_heads ?? heads, 'KV heads');
  check(heads % kvHeads === 0, 'KV heads must divide query heads');
  check([1, 2, 4].includes(bytes), 'Expected 1, 2 or 4 bytes per element');
  const tokenBytes = count(2 * layers * headDim * kvHeads * bytes, 'bytes per token');
  const pageBytes = count(tokenBytes * count(block, 'block size'), 'page bytes');
  return {layers, headDim, kvHeads, bytes, block, tokenBytes, pageBytes,
    context: count(c.max_position_embeddings, 'context length')};
}

function replay(config, events, {block = 16, bytes = 2, budgetMiB = 1024, untilMs} = {}) {
  const model = geometry(config, block, bytes);
  check(typeof budgetMiB === 'number', 'Invalid budget');
  const budgetBytes = count(Math.floor(budgetMiB * MiB), 'budget bytes');
  const capacity = Math.floor(budgetBytes / model.pageBytes);
  check(Array.isArray(events) && events.length > 0, 'Expected a non-empty event array');
  const live = new Map(), groups = new Map(), timeline = [];
  const summary = () => ({peakPages: 0, peakBytes: 0, peakEvent: null, peakAt: null,
    firstOver: null, overMs: 0, pageMs: 0});
  const policies = {private: summary(), shared: summary()};
  let pages = 0, saved = 0, tokens = 0;
  let prev = null;
  const key = v => typeof v === 'string' && v.trim() && v.length <= 256;

  for (const [idx, e] of events.entries()) {
    const pos = idx + 1;
    try {
      count(e?.at, 'time', 0);
      check(!prev || e.at >= prev.at, 'Time moved backwards');
      check(key(e.id), 'Expected a short, non-empty id');
      const fields = {open: ['tokens','prefix','prefixTokens'], append: ['tokens'], close: []};
      check(Object.hasOwn(fields, e.op) && typeof e.op === 'string', 'Unknown operation');
      check(Object.keys(e).every(k => ['id','op','at', ...fields[e.op]].includes(k)), 'Unexpected field');
      const state = live.get(e.id);
      if (e.op === 'open') {
        check(!state, 'Duplicate open');
        count(e.tokens, 'tokens');
        const hasPrefix = Object.hasOwn(e, 'prefix') || Object.hasOwn(e, 'prefixTokens');
        if (hasPrefix) {
          check(key(e.prefix), 'Missing prefix identity');
          check(count(e.prefixTokens, 'prefix tokens') <= e.tokens, 'Prefix exceeds prompt');
          const g = groups.get(e.prefix) ?? {length: e.prefixTokens, refs: 0};
          check(g.length === e.prefixTokens, 'Prefix identity has conflicting lengths');
          if (g.refs++ > 0) saved += Math.floor(g.length / block);
          groups.set(e.prefix, g);
        }
        live.set(e.id, {size: e.tokens, prefix: e.prefix});
        pages += Math.ceil(e.tokens / block);
        tokens += e.tokens;
      } else {
        check(state, 'Request is not open');
        pages -= Math.ceil(state.size / block);
        if (e.op === 'append') {
          state.size = count(state.size + count(e.tokens, 'append tokens'), 'sequence length');
          pages += Math.ceil(state.size / block);
          tokens += e.tokens;
        } else {
          if (state.prefix !== undefined) {
            const g = groups.get(state.prefix);
            if (--g.refs > 0) saved -= Math.floor(g.length / block);
          }
          tokens -= state.size;
          live.delete(e.id);
        }
      }
      check((live.get(e.id)?.size ?? 0) <= model.context, 'Sequence exceeds context');
      count(pages * model.pageBytes, 'pool bytes', 0);
      const row = {at: e.at, event: pos, live: live.size, tokens, private: pages,
        shared: pages - saved, unusedSlots: pages * block - tokens};
      for (const [mode, s] of Object.entries(policies)) {
        if (row[mode] > s.peakPages) {
          Object.assign(s, {peakPages: row[mode], peakBytes: row[mode] * model.pageBytes,
            peakEvent: pos, peakAt: e.at});
        }
        if (row[mode] > capacity && !s.firstOver) s.firstOver = {event: pos, at: e.at};
        if (prev) {
          const ms = e.at - prev.at;
          if (prev[mode] > capacity) s.overMs += ms;
          s.pageMs = count(s.pageMs + ms * prev[mode], 'page-ms', 0);
        }
      }
      timeline.push(row);
      prev = row;
    } catch (err) {
      throw new Error(`Event ${pos}: ${err.message}`);
    }
  }
  const end = untilMs === undefined ? prev.at : count(untilMs, 'observation end', prev.at);
  const tail = end - prev.at;
  for (const [mode, s] of Object.entries(policies)) {
    if (prev[mode] > capacity) s.overMs += tail;
    s.pageMs = count(s.pageMs + tail * prev[mode], 'page-ms', 0);
  }
  const observation = {end, openAtEnd: prev.live, explicitEnd: untilMs !== undefined};
  return {model, budgetBytes, capacity, policies, observation, timeline};
}
module.exports = {geometry, replay, MiB};
