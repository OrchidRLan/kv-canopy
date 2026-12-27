#!/usr/bin/env node
'use strict';
const {readFileSync} = require('node:fs');
const {replay} = require('./canopy');
const {chart, mib} = require('./chart');
const usage = 'node cli.js CONFIG.json EVENTS.json [--block 16] [--bytes 2] [--budget-mib 1024] [--until-ms TIME] [--policy shared|private] [--json|--svg]';

function read(path) {
  const raw = readFileSync(path, 'utf8');
  try { return JSON.parse(raw); } catch { throw new Error('Malformed JSON input'); }
}

function run(args) {
  const [config, trace, ...flags] = args;
  if (config === '--help') { console.log(usage); return 0; }
  if (!trace) throw new Error(usage);
  let policy = 'shared', format = '';
  const opts = {};
  const numeric = {'--block':'block', '--bytes':'bytes', '--budget-mib':'budgetMiB','--until-ms':'untilMs'};
  while (flags.length) {
    const flag = flags.shift();
    if (flag === '--policy') policy = flags.shift();
    else if (Object.hasOwn(numeric, flag)) opts[numeric[flag]] = Number(flags.shift());
    else if (!format && ['--svg','--json'].includes(flag)) format = flag;
    else throw new Error(usage);
  }
  if (!['private','shared'].includes(policy)) throw new Error(usage);
  const result = replay(read(config), read(trace), opts);
  if (result.observation.openAtEnd && !result.observation.explicitEnd) {
    console.error('Open requests remain. Time totals end at the last event. Use --until-ms to include an observed tail.');
  }
  if (format === '--json') console.log(JSON.stringify(result, null, 2));
  else if (format === '--svg') console.log(chart(result));
  else {
    console.log(`${result.model.tokenBytes} B/token · ${result.capacity} pages fit · ${mib(result.budgetBytes)} MiB budget`);
    for (const [mode, s] of Object.entries(result.policies)) {
      const over = s.firstOver ? `first over #${s.firstOver.event} @ ${s.firstOver.at} ms · ${s.overMs} ms over` : 'fits';
      console.log(`${mode.padEnd(9)}${mib(s.peakBytes)} MiB peak @ ${s.peakAt} ms · ${over}`);
    }
    const last = result.timeline.at(-1);
    console.log(`Checking ${policy} · ${last.live} still open at end of trace`);
  }
  return result.policies[policy].firstOver ? 1 : 0;
}
try { process.exitCode = run(process.argv.slice(2)); }
catch (err) { console.error(err.message); process.exitCode = 2; }
