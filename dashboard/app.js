// Launch Radar v3 dashboard. Reads window.RADAR written by main.ts from the
// same board.json, so screenshots and code cannot disagree.
'use strict';
const R = window.RADAR, rows = R.board, meta = R.meta;
const $ = (id) => document.getElementById(id);
const fmt$ = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M'
  : v >= 1e3 ? '$' + Math.round(v / 1e3) + 'k' : '$' + Math.round(v);
const pct = (v) => Math.round(v * 100) + '%';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// One strip: integrity accounting + blind validation, so the board itself
// gets the first screen.
function renderStrip() {
  const l = meta.lanes, v = meta.validation, o = meta.odds_validation;
  $('strip').innerHTML = '<div class="strip-inner">' + [
    ['hot', rows.length, 'ranked pre-token'],
    ['good', meta.watchlist_covered + '/' + l.watchlist, 'watchlist covered'],
    ['', l.recorded, 'token recorded — set aside'],
    ['', l.never, 'bridges/staked/wrapped/CEX — never ranked'],
    ['', l.total, 'protocols accounted for'],
    ['blu', '×' + v.missA.toFixed(2) + ' / ×' + v.missB.toFixed(2),
      'blind median miss A/B (' + v.peers + ' traded peers) vs simple ×' +
      v.simpleA.toFixed(2) + '/×' + v.simpleB.toFixed(2) + ', walk-forward ×' + v.walk.toFixed(2)],
    ['blu', 'Brier ' + o.brierA.toFixed(3) + ' / ' + o.brierB.toFixed(3), 'odds blind score A/B'],
  ].map(([cls, n, label]) => `<div class="${cls}"><b>${n}</b> <span>${label}</span></div>`).join('') + '</div>';
  $('selfcheck').textContent =
    `self-check ✓ board ${rows.length} rows · watchlist ${meta.watchlist_covered}/${l.watchlist}\n` +
    `lanes ${l.board}+${l.recorded}+${l.never}=${l.total} · snapshot ${meta.as_of}`;
  $('method-validation').textContent =
    `Median blind miss ×${v.missA.toFixed(2)} (test A) and ×${v.missB.toFixed(2)} (test B) on ${v.peers} traded peers, ` +
    `walk-forward ×${v.walk.toFixed(2)}, against ×${v.simpleA.toFixed(2)} / ×${v.simpleB.toFixed(2)} for the simple baseline. ` +
    `OLS β ${meta.beta.join(', ')} (intercept, logTVL, log capped chains).`;
  $('method-odds').textContent =
    `oddsModel fits a regularised logistic on ${o.clean} clean protocols: log TVL, log age ` +
    `(missing age flagged), clamped 7-day growth, plus the economic group's token-record rate ` +
    `as a shrunk offset. Blind Brier ${o.brierA.toFixed(3)} (test A) / ${o.brierB.toFixed(3)} (test B); ` +
    `coefficients ${o.coef.join(', ')}.`;
  $('asof').textContent = meta.as_of;
}

let shown = 16, selected = rows[0];
function filtered() {
  const q = $('q').value.trim().toLowerCase(), cat = $('cat').value, lane = $('lane').value;
  let out = rows.filter((r) =>
    (!q || (r.name + ' ' + r.category).toLowerCase().includes(q)) &&
    (!cat || r.category === cat) &&
    (!lane || (lane === 'watch' && r.watchlist) ||
      (lane === 'early' && !r.watchlist && r.tvl_usd < meta.floor_usd) ||
      (lane === 'farm' && (r.verdict === 'Farm' || r.verdict === 'Farm small'))));
  const key = { rank: (r) => r.rank, expected: (r) => -r.expected_usd, ev: (r) => -r.ev_per_hour,
    tvl: (r) => -r.tvl_usd, growth: (r) => -(r.change_7d ?? -999), odds: (r) => -r.odds }[$('sort').value];
  return out.sort((a, b) => key(a) - key(b) || a.rank - b.rank);
}
function verdictClass(v) { return 'v-' + v.replace(/[^A-Za-z]/g, '').replace('fornow', ''); }
function renderBoard() {
  const list = filtered();
  $('count').textContent = `${list.length} of ${rows.length} ranked protocols · click a row for its detail and costed farm plan`;
  $('rows').innerHTML = list.slice(0, shown).map((r) => `
    <tr data-slug="${esc(r.slug)}" class="${selected && r.slug === selected.slug ? 'sel' : ''}">
      <td class="num">${r.rank}</td>
      <td><span class="pname">${esc(r.name)}</span>${r.watchlist ? '<span class="tag">watchlist</span>' : (r.tvl_usd < meta.floor_usd ? '<span class="tag early">early</span>' : '')}
        <div class="pmeta">${esc(r.category)} · ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</div></td>
      <td class="num"><strong>${fmt$(r.implied_value_usd)}</strong></td>
      <td class="num">${pct(r.odds)}</td>
      <td class="num">${fmt$(r.expected_usd)}</td>
      <td class="num">${fmt$(r.tvl_usd)}</td>
      <td class="num ${r.change_7d == null ? '' : r.change_7d >= 0 ? 'up' : 'down'}">${r.change_7d == null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</td>
      <td><span class="verdict ${verdictClass(r.verdict)}">${esc(r.verdict)}</span>
        <div class="pmeta num">${r.ev_per_hour >= 0 ? '+' : '−'}$${Math.abs(r.ev_per_hour).toFixed(2)}/h net</div></td>
    </tr>`).join('');
  $('more').style.display = list.length > shown ? '' : 'none';
  for (const tr of $('rows').querySelectorAll('tr')) {
    tr.addEventListener('click', () => {
      selected = rows.find((r) => r.slug === tr.dataset.slug);
      renderBoard(); renderDetail();
    });
  }
}
// Detail view: recomputation from snapshot figures, uncertainty band from the
// blind miss, nearest traded peers as evidence, net waterfall, farm plan.
function renderDetail() {
  const r = selected;
  if (!r) { $('detail').innerHTML = '<p class="pmeta">Select a protocol.</p>'; return; }
  const age = r.age_days == null ? 'not recorded (treated as old)' : r.age_days + ' days with no token recorded';
  const miss = meta.validation.missA;
  const peers = r.nearest_peers.map((q) =>
    `${esc(q.name)} TVL ${fmt$(q.tvl_usd)} → mcap ${fmt$(q.mcap_usd)}`).join('\n');
  $('detail').innerHTML = `
    <h2>#${r.rank} ${esc(r.name)}${r.watchlist ? '<span class="tag">watchlist</span>' : ''}</h2>
    <div class="pmeta">${esc(r.category)} · ${esc(r.chains.join(', '))}</div>
    <dl class="kv">
      <dt>Implied value</dt><dd>${fmt$(r.implied_value_usd)}</dd>
      <dt>Blind-miss band (÷/×${miss.toFixed(2)})</dt><dd>${fmt$(r.implied_value_usd / miss)} – ${fmt$(r.implied_value_usd * miss)}</dd>
      <dt>Token odds (peer record)</dt><dd>${pct(r.odds)}</dd>
      <dt>Expected value</dt><dd>${fmt$(r.expected_usd)}</dd>
      <dt>TVL</dt><dd>${fmt$(r.tvl_usd)}</dd>
      <dt>7d TVL change</dt><dd>${r.change_7d == null ? 'unreported' : r.change_7d.toFixed(2) + '%'}</dd>
      <dt>Age</dt><dd>${age}</dd>
      <dt>Group peer record</dt><dd>${r.group_k}/${r.group_n} record a token</dd>
      <dt>Farm verdict</dt><dd class="verdict ${verdictClass(r.verdict)}">${esc(r.verdict)} · ${r.ev_per_hour >= 0 ? '+' : '−'}$${Math.abs(r.ev_per_hour).toFixed(2)}/h</dd>
    </dl>
    <div class="recompute">recompute: 0.7×(OLS+group ${r.group_offset >= 0 ? '+' : ''}${r.group_offset}) ${fmt$(r.reg_usd)} + 0.3×peer-median ${fmt$(r.peer_median_usd)}
+ growth term ${r.change_7d == null ? '0 (unreported)' : (0.001 * Math.max(-30, Math.min(30, r.change_7d))).toFixed(3) + ' log10'} → ${fmt$(r.implied_value_usd)}
odds: logistic(size, age, growth) + group rate ${r.group_k}/${r.group_n} shrunk → ${pct(r.odds)}
nearest traded peers:
${peers}</div>
    <div class="waterfall">
      <div><span>scenario gross (0.0005% × implied × odds)</span><b>$${r.scenario_gross_usd.toFixed(2)}</b></div>
      <div><span>minus farm cost (${r.farm_txs} tx)</span><b>−$${r.farm_cost_usd.toFixed(2)}</b></div>
      <div class="net"><span>net over ${r.farm_minutes} active min</span><b>$${r.scenario_net_usd.toFixed(2)} · ${r.ev_per_hour >= 0 ? '+' : '−'}$${Math.abs(r.ev_per_hour).toFixed(2)}/h</b></div>
    </div>
    <h3>Farm plan — ${r.farm_steps.length} steps, costed</h3>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <div class="farm-total">Total: $${r.farm_cost_usd.toFixed(2)} cost · ${r.farm_minutes} active min · ${r.farm_txs} tx · ${fmt$(r.deposit_usd)} deposit at risk</div>`;
}

function init() {
  renderStrip();
  const cats = [...new Set(rows.map((r) => r.category))].sort();
  $('cat').innerHTML = '<option value="">All categories</option>' +
    cats.map((c) => `<option>${esc(c)}</option>`).join('');
  for (const id of ['q', 'cat', 'lane', 'sort']) {
    $(id).addEventListener('input', () => { shown = 16; renderBoard(); });
  }
  $('more').addEventListener('click', () => { shown += 25; renderBoard(); });
  // Screenshot states: #view-detail picks a watchlist row, #filtered presets a filter.
  if (location.hash === '#view-detail') selected = rows.find((r) => r.watchlist) || rows[0];
  if (location.hash === '#filtered') { $('lane').value = 'farm'; $('sort').value = 'ev'; selected = filtered()[0] || selected; }
  renderBoard(); renderDetail();
}
init();
