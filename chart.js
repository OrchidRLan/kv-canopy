'use strict';
const {MiB} = require('./canopy');
const mib = n => (n / MiB).toFixed(2);

function chart({model, capacity, timeline, policies, budgetBytes, observation}) {
  const start = timeline[0].at;
  const span = observation.end - start;
  const peak = Math.max(capacity, policies.private.peakPages);
  const x = t => 72 + Math.round(894 * (t - start) / (span || 1));
  const y = n => 425 - Math.round(208 * n / peak);
  const peach = '#ff996f', jade = '#71e7bf', fog = '#b2bfcb';
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1040 540" width="1040" height="540" role="img" aria-labelledby="title">
<title id="title">Peak KV memory, private ${mib(policies.private.peakBytes)} versus shared ${mib(policies.shared.peakBytes)} MiB</title>
<rect width="1040" height="540" rx="16" fill="#101c27"/>
<g font-family="ui-monospace, monospace" font-size="15" fill="#f1f2ee">
<text x="56" y="48" letter-spacing="2">KV CANOPY   /   CACHE REPLAY</text>
<text x="980" y="48" text-anchor="end" fill="${fog}">${model.layers} layers · ${model.kvHeads} KV heads · ${model.block} tokens / page</text>`];
  const cards = [
    ['PRIVATE PEAK', mib(policies.private.peakBytes), peach],
    ['SHARED PEAK', mib(policies.shared.peakBytes), jade],
    ['KV BUDGET', mib(budgetBytes), '#fff9d6']
  ];
  cards.forEach(([name, value, color], i) => out.push(`<g transform="translate(${56+319*i} 96)" fill="${color}">
<text letter-spacing="1.5">${name}</text>
<text y="48" font-size="${value.length > 8 ? 18 : 36}" font-weight="bold">${value} <tspan font-size="18">MiB</tspan></text></g>`));
  for (let i = 0; i <= 5; i++) {
    const px = 72 + 894 * i / 5;
    out.push(`<path stroke="#2b3c48" d="M${px} 187V425"/><text x="${px}" y="456" text-anchor="middle" fill="${fog}">+${Math.round(span*i/5)}</text>`);
  }
  for (const [mode, color] of [['private',peach], ['shared',jade]]) {
    const d = timeline.reduce((s,e) => s + `H${x(e.at)}V${y(e[mode])}`, 'M72 425') + (observation.end > timeline.at(-1).at ? 'H966' : '');
    out.push(`<path d="${d}V425Z" fill="${color}" opacity=".10"/><path d="${d}" stroke="${color}" fill="none" stroke-width="3" stroke-linejoin="round"/>`);
  }
  out.push(`<path d="M72 ${y(capacity)}H966" stroke="#fff9d6" stroke-width="2" stroke-dasharray="6 5"/>
<path stroke="#70828e" d="M72 425H966"/>
<text x="56" y="506" fill="${fog}">Elapsed ms · over budget</text>
<text x="320" y="506" fill="${peach}">private ${policies.private.overMs} ms</text>
<text x="530" y="506" fill="${jade}">shared ${policies.shared.overMs} ms</text>
<text x="980" y="506" text-anchor="end" fill="#fff9d6">${capacity} pages fit</text>
</g></svg>`);
  return out.join('\n');
}
module.exports = {chart, mib};
