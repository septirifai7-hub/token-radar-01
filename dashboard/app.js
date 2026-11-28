"use strict";
var R = window.RADAR;
var main = document.getElementById("board");
if (!R || !Array.isArray(R.rows) || !R.rows.length) {
  main.innerHTML = '<p class="err">Token Radar data is not available. The dashboard data file did not load.</p>';
} else {
  boot();
}
function boot() {
  var rows = R.rows.slice();
  var watch = new Set(R.watchlist || []);
  var state = { q: "", cat: "", chain: "", watchOnly: false, sort: "rank", dir: 1, detail: null };
  var qEl = document.getElementById("q"), catEl = document.getElementById("cat"),
      chainEl = document.getElementById("chain"), watchEl = document.getElementById("watch"),
      countEl = document.getElementById("count"), rowsEl = document.getElementById("rows"),
      detailEl = document.getElementById("detail"), wrapEl = document.getElementById("tablewrap"),
      modelEl = document.getElementById("model"), metaEl = document.getElementById("meta"),
      formulaEl = document.getElementById("formula");
  var asOf = R.asOf || "";
  metaEl.textContent = "Snapshot " + asOf + "  ·  " + rows.length + " protocols  ·  watchlist floor " + money(R.floorUsd || 0) + "  ·  " + watch.size + " on watchlist";
  if (R.model) {
    formulaEl.textContent = "Implied value = TVL × peer multiple (" + (R.model.formula || "base multiple by category") + ") × growth multiplier × maturity multiplier. " +
      "Growth is clamped to " + clampText() + " so one hot week cannot dominate the board.";
  }
  fillSelect(catEl, uniq(rows.map(function (r) { return r.category; })));
  fillSelect(chainEl, uniq(flat(rows.map(function (r) { return r.chains || []; }))));
  renderModel();
  document.querySelectorAll("th[data-sort]").forEach(function (th) {
    th.addEventListener("click", function () {
      var k = th.getAttribute("data-sort");
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === "name" || k === "category" ? 1 : -1; }
      renderBoard();
    });
  });
  [qEl, catEl, chainEl, watchEl].forEach(function (el) {
    el.addEventListener("input", function () { readFilters(); syncHash(); renderBoard(); });
    el.addEventListener("change", function () { readFilters(); syncHash(); renderBoard(); });
  });
  rowsEl.addEventListener("click", function (e) {
    var tr = e.target.closest("tr[data-slug]");
    if (tr) location.hash = "#/protocol/" + tr.getAttribute("data-slug");
  });
  rowsEl.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    var tr = e.target.closest("tr[data-slug]");
    if (tr) location.hash = "#/protocol/" + tr.getAttribute("data-slug");
  });
  detailEl.addEventListener("click", function (e) {
    if (e.target.closest("[data-back]")) { location.hash = "#/"; }
  });
  window.addEventListener("hashchange", route);
  route();
  window.__shotReady = true;

  function clampText() {
    var c = (R.model && R.model.growthClamp) || [0, 0];
    return c[0].toFixed(0) + "% to +" + c[1].toFixed(0) + "%";
  }
  function readFilters() {
    state.q = qEl.value.trim().toLowerCase();
    state.cat = catEl.value; state.chain = chainEl.value; state.watchOnly = watchEl.checked;
  }
  function route() {
    var h = location.hash || "";
    if (h.indexOf("#/protocol/") === 0) {
      var slug = decodeURIComponent(h.slice(11).split("/")[0].split("?")[0]);
      var row = rows.find(function (r) { return r.slug === slug; });
      if (row) { state.detail = slug; showDetail(row); return; }
    }
    if (h.indexOf("#/?") === 0) {
      var p = new URLSearchParams(h.slice(3));
      state.q = (p.get("q") || ""); state.cat = p.get("category") || "";
      state.chain = p.get("chain") || ""; state.watchOnly = p.get("watchlist") === "1";
      qEl.value = state.q; catEl.value = state.cat; chainEl.value = state.chain; watchEl.checked = state.watchOnly;
    }
    state.detail = null; showBoard();
  }
  function syncHash() {
    if (state.detail) return;
    var p = new URLSearchParams();
    if (state.q) p.set("q", state.q);
    if (state.cat) p.set("category", state.cat);
    if (state.chain) p.set("chain", state.chain);
    if (state.watchOnly) p.set("watchlist", "1");
    var s = p.toString();
    history.replaceState(null, "", s ? "#/?" + s : "#/");
  }
  function filtered() {
    return rows.filter(function (r) {
      if (state.watchOnly && !watch.has(r.slug)) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.q && (r.name + " " + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }
  function sorted(list) {
    var k = state.sort, d = state.dir;
    return list.slice().sort(function (a, b) {
      var x = val(a, k), y = val(b, k);
      if (x == null && y == null) return 0;
      if (x == null) return 1; if (y == null) return -1;
      if (typeof x === "string") return x.localeCompare(y) * d;
      return (x - y) * d;
    });
  }
  function val(r, k) {
    if (k === "age_days") return ageOf(r);
    if (k === "name") return r.name.toLowerCase();
    if (k === "category") return (r.category || "").toLowerCase();
    return r[k];
  }
  function showBoard() {
    detailEl.hidden = true; detailEl.innerHTML = "";
    wrapEl.hidden = false; document.querySelector(".filters").hidden = false;
    countEl.hidden = false; modelEl.hidden = false;
    formulaEl.hidden = false; document.querySelector(".hint").hidden = false;
    renderBoard();
  }
  function renderBoard() {
    var list = sorted(filtered());
    countEl.textContent = "Showing " + list.length + " of " + rows.length + " protocols" +
      (list.length < rows.length ? " — filtered" : "") + " · sorted by " + state.sort;
    document.querySelectorAll("th[data-sort]").forEach(function (th) {
      th.classList.toggle("sorted", th.getAttribute("data-sort") === state.sort);
      th.textContent = th.textContent.replace(/ [▲▼]$/, "") + (th.getAttribute("data-sort") === state.sort ? (state.dir === 1 ? " ▲" : " ▼") : "");
    });
    if (!list.length) { rowsEl.innerHTML = '<tr><td colspan="8">No protocols match these filters.</td></tr>'; return; }
    rowsEl.innerHTML = list.map(function (r) {
      var chg = r.change_7d == null ? "—" : pct(r.change_7d);
      var cls = r.change_7d == null ? "" : (r.change_7d >= 0 ? "up" : "down");
      return '<tr data-slug="' + esc(r.slug) + '" tabindex="0"><td class="num">' + r.rank + '</td>' +
        '<td class="name">' + esc(r.name) + (watch.has(r.slug) ? '<span class="pill">watchlist</span>' : "") +
        '<small>' + esc(r.slug) + '</small></td>' +
        '<td>' + esc(r.category || "—") + '</td>' +
        '<td>' + (r.chains || []).slice(0, 3).map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join("") +
        ((r.chains || []).length > 3 ? " +" + ((r.chains || []).length - 3) : "") + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + cls + '">' + chg + '</td>' +
        '<td class="num">' + ageText(r) + '</td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td></tr>';
    }).join("");
  }
  function showDetail(r) {
    document.querySelector(".filters").hidden = true; countEl.hidden = true;
    formulaEl.hidden = true; document.querySelector(".hint").hidden = true;
    wrapEl.hidden = true; modelEl.hidden = true;
    detailEl.hidden = false;
    var m = r.model || {};
    var base = m.base_multiple || 0, gm = m.growth_multiplier || 1, mm = m.maturity_multiplier || 1;
    var step1 = r.tvl_usd * base, step2 = step1 * gm, step3 = step2 * mm;
    var steps = (r.farm_steps || []).map(function (s, i) { return "<li><b>Step " + (i + 1) + ".</b> " + esc(s) + "</li>"; }).join("");
    detailEl.innerHTML =
      '<button class="back" data-back>← Back to board</button>' +
      '<h2>' + esc(r.name) + '</h2><p class="meta">Rank #' + r.rank + ' · ' + esc(r.slug) + ' · ' + esc(r.token_status || "pre-token") + '</p>' +
      '<div class="kv">' +
      kv("Category", esc(r.category || "—")) + kv("Chains", esc((r.chains || []).join(", ") || "—")) +
      kv("TVL", money(r.tvl_usd)) + kv("7d change", r.change_7d == null ? "—" : pct(r.change_7d)) +
      kv("Age", ageText(r)) + kv("Token status", "Pre-token — records no token") +
      kv("Listed", esc(r.listed_at || "—")) + kv("Watchlist", watch.has(r.slug) ? "Yes" : "No") +
      '</div>' +
      '<h3>Implied value — recomputed here</h3>' +
      '<table class="calc"><thead><tr><th>Factor</th><th class="num">Value</th></tr></thead><tbody>' +
      '<tr><td>TVL</td><td class="num">' + money(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Base multiple (' + esc(r.category || "all") + ' peer multiple)</td><td class="num">' + num(base) + '×</td></tr>' +
      '<tr><td>After base multiple: TVL × ' + num(base) + '</td><td class="num">' + money(step1) + '</td></tr>' +
      '<tr><td>Growth multiplier (7d ' + (m.growth_pct == null ? "—" : pct(m.growth_pct)) + ')</td><td class="num">' + num(gm) + '×</td></tr>' +
      '<tr><td>After growth: × ' + num(gm) + '</td><td class="num">' + money(step2) + '</td></tr>' +
      '<tr><td>Maturity multiplier (' + ageText(r) + ' with no token)</td><td class="num">' + num(mm) + '×</td></tr>' +
      '<tr><td><b>Implied value = TVL × ' + num(base) + ' × ' + num(gm) + ' × ' + num(mm) + '</b></td><td class="num"><b>' + money(step3) + '</b></td></tr>' +
      '<tr><td>Board value (stored)</td><td class="num">' + money(r.implied_value_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<p class="meta">Recomputed ' + money(step3) + ' vs stored ' + money(r.implied_value_usd) +
      ' — any small gap is rounding in the stored whole-dollar figure.</p>' +
      '<h3>How to farm it</h3><ol class="steps">' + steps + '</ol>' +
      '<button class="back" data-back>← Back to board</button>';
    window.scrollTo(0, 0);
  }
  function renderModel() {
    var m = R.model || {};
    var mults = (R.multiples || []).slice().sort(function (a, b) { return b.multiple - a.multiple; });
    var peers = (R.livePeers || []).slice().sort(function (a, b) { return b.tvl_usd - a.tvl_usd; }).slice(0, 12);
    modelEl.innerHTML = '<h2>Value model</h2>' +
      '<p><b>' + esc(m.name || "Token Radar model") + ' ' + esc(m.version || "") + '</b> — ' +
      'each pre-token protocol is valued like its live peers: take its TVL, multiply by the peer ' +
      'multiple for its category (global multiple ' + num(m.globalMultiple || 0) + '× where a category has too few peers), ' +
      'adjust for its 7-day TVL growth (clamped ' + clampText() + '), then adjust for maturity — ' +
      'how long it has run with no token. ' + esc(m.formula || "") + '</p>' +
      '<p>Global peer multiple: <b class="num">' + num(m.globalMultiple || 0) + '×</b> · ' +
      'Snapshot ' + esc(asOf) + ' · floor ' + money(R.floorUsd || 0) + '</p>' +
      '<h3>Peer multiples by category</h3><table><thead><tr><th>Category</th><th class="num">Multiple</th><th class="num">Peer count</th></tr></thead><tbody>' +
      mults.map(function (x) { return '<tr><td>' + esc(x.category) + '</td><td class="num">' + num(x.multiple) + '×</td><td class="num">' + x.n + '</td></tr>'; }).join("") +
      '</tbody></table>' +
      '<h3>Live peers (tokens already trading)</h3><table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap / TVL</th></tr></thead><tbody>' +
      peers.map(function (p) { return '<tr><td>' + esc(p.name) + '<small> ' + esc(p.category || "") + '</small></td><td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td><td class="num">' + num(p.ratio) + '×</td></tr>'; }).join("") +
      '</tbody></table>' +
      '<p>Live peers are the yardstick, not the board: only protocols that record no token are ranked above.</p>';
  }
  function kv(k, v) { return '<div><b>' + k + '</b><span>' + v + '</span></div>'; }
  function ageOf(r) {
    if (r.age_days != null) return r.age_days;
    if (r.model && r.model.age_days != null) return r.model.age_days;
    if (r.listed_at && asOf) return Math.max(0, Math.round((new Date(asOf) - new Date(r.listed_at)) / 86400000));
    return null;
  }
  function ageText(r) {
    var a = ageOf(r); if (a == null) return "—";
    if (a < 365) return a + "d";
    return (a / 365).toFixed(1) + "y";
  }
}
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function money(v) {
  if (v == null) return "—";
  var a = Math.abs(v);
  if (a >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
  if (a >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
  return "$" + Math.round(v);
}
function pct(v) { return (v >= 0 ? "+" : "") + Number(v).toFixed(1) + "%"; }
function num(v) { return Number(v).toFixed(2); }
function uniq(a) { return Array.from(new Set(a.filter(function (x) { return x != null && x !== ""; }))).sort(); }
function flat(a) { return a.reduce(function (o, x) { return o.concat(x); }, []); }
function fillSelect(el, opts) {
  opts.forEach(function (o) {
    var op = document.createElement("option"); op.value = o; op.textContent = o; el.appendChild(op);
  });
}
