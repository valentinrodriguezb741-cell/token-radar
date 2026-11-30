// Token Radar dashboard — plain JavaScript, no framework, no network.
// It reads window.RADAR (written beside this page by main.ts) and renders
// the ranked board, a filterable table, a detail view for every protocol
// and the live-token set kept apart. The page recomputes each row's implied
// value from the snapshot figures with impliedOf() and flags any row whose
// stored number disagrees, so the screenshots and the code agree by check,
// not by trust.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA) { app.innerHTML = '<p class="loading">No radar data found beside this page.</p>'; return; }
  app.setAttribute('aria-busy', 'false');

  // -- state: from the URL hash so a view can be linked and screenshotted --
  function hashState() {
    var s = { q: '', cat: 'all', chain: 'all', scope: 'all', sort: 'implied', dir: -1, tab: 'board', detail: null };
    var h = (location.hash || '').replace(/^#/, '');
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv.length === 2 && s.hasOwnProperty(kv[0])) s[kv[0]] = decodeURIComponent(kv[1].replace(/\+/g, ' '));
    });
    if (s.dir !== -1 && s.dir !== 1) s.dir = -1;
    return s;
  }
  var state = hashState();
  function writeHash() {
    var parts = [];
    ['q', 'cat', 'chain', 'scope', 'sort', 'tab', 'detail'].forEach(function (k) {
      var v = state[k];
      if (v !== null && v !== '' && v !== 'all' && !(k === 'sort' && v === 'implied')) parts.push(k + '=' + encodeURIComponent(v));
    });
    if (state.dir === 1) parts.push('dir=1');
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
  }

  // -- formatting --
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtFull(n) { return n === null || n === undefined ? 'n/a' : '$' + Math.round(n).toLocaleString('en-US'); }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '<span class="flat">n/a</span>';
    var cls = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(1) + '%</span>';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return d + 'd';
  }
  function fmtMult(n) { return (n === null || n === undefined || !isFinite(n)) ? 'n/a' : Number(n).toFixed(4); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // -- the model, re-run in the page from the row's own breakdown --
  function impliedOf(row) {
    var b = row.breakdown;
    return Math.max(1, Math.round(row.tvl_usd * b.category_multiple * b.growth_multiplier * b.maturity_multiplier * b.chain_multiplier));
  }
  function checkRow(row) { return impliedOf(row) === row.implied_value_usd; }

  var rows = DATA.rows;
  var maxImplied = rows.length ? rows[0].implied_value_usd : 1;
  var cats = Array.from(new Set(rows.map(function (r) { return r.category || '(uncategorised)'; }))).sort();
  var chains = Array.from(new Set(rows.reduce(function (a, r) { return a.concat(r.chains); }, []))).sort();

  // -- filtering and sorting --
  function visible() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.scope === 'watchlist' && !r.on_watchlist) return false;
      if (state.scope === 'early' && r.on_watchlist) return false;
      if (state.cat !== 'all' && (r.category || '(uncategorised)') !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort, dir = state.dir;
    list.sort(function (a, b) {
      var x, y;
      if (key === 'name') { x = a.name.toLowerCase(); y = b.name.toLowerCase(); }
      else if (key === 'tvl') { x = a.tvl_usd; y = b.tvl_usd; }
      else if (key === 'growth') { x = a.change_7d === null ? -999 : a.change_7d; y = b.change_7d === null ? -999 : b.change_7d; }
      else if (key === 'age') { x = a.age_days === null ? -1 : a.age_days; y = b.age_days === null ? -1 : b.age_days; }
      else { x = a.implied_value_usd; y = b.implied_value_usd; }
      if (x < y) return -dir; if (x > y) return dir;
      return a.rank - b.rank;
    });
    return list;
  }

  function sortButton(label, key) {
    var arrow = state.sort === key ? (state.dir === -1 ? ' ▼' : ' ▲') : '';
    return '<button data-sort="' + key + '" type="button">' + label + arrow + '</button>';
  }

  // -- rendering --
  function render() {
    var watchRows = rows.filter(function (r) { return r.on_watchlist; });
    var medianImplied = rows.length ? rows.slice().sort(function (a, b) { return a.implied_value_usd - b.implied_value_usd; })[Math.floor(rows.length / 2)].implied_value_usd : 0;
    var h = '';
    h += '<header class="top"><p class="eyebrow">DefiLlama snapshot · ' + esc(DATA.as_of) + '</p>';
    h += '<h1>Token <span>Radar</span></h1>';
    h += '<p class="lede">Every protocol in the snapshot that <b>records no token</b> — and is not a wrapped, staked or bridged product of one that trades — ranked by what its launch would be worth if its record stayed as it is. The board states an <b>implied value</b> per protocol and the steps to farm it. It does not predict whether or when a token is issued.</p>';
    h += '<div class="stats">'
      + '<div class="stat"><div class="v teal">' + rows.length + '</div><div class="k">Protocols ranked</div></div>'
      + '<div class="stat"><div class="v">' + watchRows.length + '</div><div class="k">On the watchlist</div></div>'
      + '<div class="stat"><div class="v">' + fmtUsd(DATA.total_implied_usd) + '</div><div class="k">Total implied value</div></div>'
      + '<div class="stat"><div class="v">' + fmtUsd(medianImplied) + '</div><div class="k">Median implied value</div></div>'
      + '<div class="stat"><div class="v teal">' + DATA.live_size + '</div><div class="k">Already trading — set aside</div></div>'
      + '</div></header>';

    h += '<details class="method"><summary>How the implied value is worked out — model ' + esc(DATA.model_version) + '</summary>'
      + '<p class="formula">implied value = TVL × peer multiple × growth multiplier × maturity multiplier × chain multiplier</p>'
      + '<ul><li><b>Peer multiple:</b> the median market-cap-per-TVL-dollar of the tokens that already trade in the same category, after winsorising each live ratio at 3.0 and blending toward the global median (' + DATA.rows[0].breakdown.global_median + ') with credibility weight n/(n+6); a category with fewer than 3 live peers is capped at twice the global median. The result is clamped to 0.08–0.60. It is computed from this snapshot at run time — no protocol name is ever special-cased.</li>'
      + '<li><b>Growth:</b> the 7-day TVL change, clamped to −50%…+150%, enters as 1 + change × 0.6.</li>'
      + '<li><b>Maturity:</b> 0.75 for a newly listed protocol rising to 1.20 at four years with no token; 365 days when no listing date is reported.</li>'
      + '<li><b>Reach:</b> +2% per extra chain, capped at +10%.</li></ul>'
      + '<p>Each detail view shows the row\u2019s own multipliers and the page recomputes the value from them with <code>impliedOf()</code> — a row whose stored value disagrees is flagged there. Implied value is this entry\u2019s own claim, never make.fun\u2019s, and “records no token” is DefiLlama\u2019s record, not proof a protocol has none.</p></details>';

    h += '<div class="tabs" role="group" aria-label="Views">'
      + '<button type="button" data-tab="board" aria-pressed="' + (state.tab === 'board') + '">Pre-token board (' + rows.length + ')</button>'
      + '<button type="button" data-tab="live" aria-pressed="' + (state.tab === 'live') + '">Already trading (' + DATA.live_size + ')</button>'
      + '</div>';

    if (state.tab === 'live') { h += renderLive(); }
    else { h += renderBoard(); }
    h += '<footer><b>Source:</b> ' + esc(DATA.source) + ' · Watchlist floor $' + DATA.floor_usd.toLocaleString('en-US') + ' TVL. '
      + 'Farm steps name an amount, a place and a duration; gas figures are estimates — check the protocol\u2019s own pages before you move funds. '
      + 'Nothing here is financial advice.</footer>';
    app.innerHTML = h;
    bind();
  }

  function renderBoard() {
    var list = visible();
    var sel = state.detail ? rows.find(function (r) { return r.slug === state.detail; }) : null;
    var h = '';
    if (sel) h += renderDetail(sel);
    h += '<div class="controls">'
      + '<input type="search" id="q" placeholder="Search name or slug…" value="' + esc(state.q) + '" aria-label="Search protocols">'
      + '<label>Category <select id="cat"><option value="all">All categories</option>' + cats.map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>'
      + '<label>Chain <select id="chain"><option value="all">All chains</option>' + chains.map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>'
      + '<label>Scope <select id="scope"><option value="all">Watchlist + early</option><option value="watchlist"' + (state.scope === 'watchlist' ? ' selected' : '') + '>Watchlist only</option><option value="early"' + (state.scope === 'early' ? ' selected' : '') + '>Early, below the floor</option></select></label>'
      + '<label>Sort <select id="sort"><option value="implied">Implied value</option><option value="tvl"' + (state.sort === 'tvl' ? ' selected' : '') + '>TVL</option><option value="growth"' + (state.sort === 'growth' ? ' selected' : '') + '>7-day growth</option><option value="age"' + (state.sort === 'age' ? ' selected' : '') + '>Age</option><option value="name"' + (state.sort === 'name' ? ' selected' : '') + '>Name</option></select></label>'
      + '</div>';
    h += '<p class="count">Showing <b>' + list.length + '</b> of ' + rows.length + ' ranked protocols' + (state.cat !== 'all' ? ' · category <b>' + esc(state.cat) + '</b>' : '') + (state.scope !== 'all' ? ' · <b>' + esc(state.scope) + '</b>' : '') + '. Click a row for its detail and farm plan.</p>';
    if (!list.length) return h + '<p class="empty">No protocols match this filter. Clear the search or widen the category.</p>';
    h += '<table class="board"><thead><tr><th>' + sortButton('Rank', 'implied') + '</th><th>' + sortButton('Protocol', 'name') + '</th><th>Category</th><th>Chains</th><th class="num">' + sortButton('TVL', 'tvl') + '</th><th class="num">' + sortButton('7d', 'growth') + '</th><th class="num">' + sortButton('Age', 'age') + '</th><th class="num">Implied value</th></tr></thead><tbody>';
    list.forEach(function (r) {
      h += '<tr data-slug="' + esc(r.slug) + '"' + (sel && sel.slug === r.slug ? ' class="sel"' : '') + '>'
        + '<td class="rank">' + r.rank + '</td>'
        + '<td class="namecell"><b>' + esc(r.name) + '</b><span class="slug">' + esc(r.slug) + '</span>' + (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : '<span class="badge early">EARLY</span>') + '</td>'
        + '<td>' + esc(r.category || '—') + '</td>'
        + '<td>' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>'
        + '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>'
        + '<td class="num">' + fmtPct(r.change_7d) + '</td>'
        + '<td class="num">' + fmtAge(r.age_days) + '</td>'
        + '<td class="num"><b>' + fmtUsd(r.implied_value_usd) + '</b><div class="bar"><i style="width:' + Math.max(2, Math.round(r.implied_value_usd / maxImplied * 100)) + '%"></i></div></td>'
        + '</tr>';
    });
    return h + '</tbody></table>';
  }

  function renderDetail(r) {
    var b = r.breakdown;
    var ok = checkRow(r);
    var h = '<section class="detail" id="detail"><button type="button" class="closebtn" data-close="1">Close ✕</button>'
      + '<h2>' + esc(r.name) + ' <span class="slug">#' + r.rank + ' · ' + esc(r.slug) + '</span>' + (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : '<span class="badge early">EARLY — BELOW THE $50M FLOOR</span>') + '</h2>'
      + '<p class="sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'no chains listed') + ' · TVL ' + fmtFull(r.tvl_usd) + ' · 7-day ' + (r.change_7d === null ? 'not reported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%') + ' · tracked since ' + esc(r.listed_at || 'unknown') + ' (' + fmtAge(r.age_days) + ') · records no token.</p>'
      + '<h3>Why it is worth ' + fmtFull(r.implied_value_usd) + '</h3>'
      + '<table class="math"><thead><tr><th>Step</th><th class="num">Figure</th></tr></thead><tbody>'
      + '<tr><td>TVL</td><td class="num">' + fmtFull(r.tvl_usd) + '</td></tr>'
      + '<tr><td>Peer multiple — ' + esc(r.category || 'uncategorised') + ' (median mcap/TVL of ' + b.peer_protocols + ' live peer' + (b.peer_protocols === 1 ? '' : 's') + (b.category_median === null ? ', none in this category — global median used' : ', category median ' + fmtMult(b.category_median)) + '; global ' + fmtMult(b.global_median) + ')</td><td class="num">× ' + fmtMult(b.category_multiple) + '</td></tr>'
      + '<tr><td>Growth — 7-day change ' + Number(b.growth_pct).toFixed(2) + '% clamped, × 0.6</td><td class="num">× ' + fmtMult(b.growth_multiplier) + '</td></tr>'
      + '<tr><td>Maturity — ' + (b.age_days === null ? 'no listing date, 365 days assumed' : b.age_days + ' days with no token') + '</td><td class="num">× ' + fmtMult(b.maturity_multiplier) + '</td></tr>'
      + '<tr><td>Reach — ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + '</td><td class="num">× ' + fmtMult(b.chain_multiplier) + '</td></tr>'
      + '<tr class="total"><td>Implied value (recomputed in this page: ' + fmtFull(impliedOf(r)) + ')</td><td class="num">' + fmtFull(r.implied_value_usd) + '</td></tr>'
      + '</tbody></table>'
      + '<p class="check">' + (ok ? '✓ The page recomputed this value from the snapshot figures and it matches the board.' : '⚠ The recomputed value differs from the board — treat this row with caution.') + '</p>'
      + '<h3>How to farm it — 7 steps</h3><ol class="farm">'
      + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('')
      + '</ol></section>';
    return h;
  }

  function renderLive() {
    var h = '<p class="count">These <b>' + DATA.live.length + '</b> protocols already have a token that trades, so they are <b>not ranked</b> on this board. Their market cap is the market\u2019s own value — shown here so the pre-token board is never mixed with it, and so the peer multiples above can be checked.</p>';
    h += '<table class="board"><thead><tr><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap / TVL</th></tr></thead><tbody>';
    DATA.live.forEach(function (r) {
      h += '<tr><td class="namecell"><b>' + esc(r.name) + '</b><span class="slug">' + esc(r.slug) + '</span></td>'
        + '<td>' + esc(r.category || '—') + '</td>'
        + '<td>' + esc(r.chains.slice(0, 2).join(', ')) + '</td>'
        + '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>'
        + '<td class="num">' + fmtUsd(r.mcap_usd) + '</td>'
        + '<td class="num">' + (r.mcap_per_tvl === null ? 'n/a' : r.mcap_per_tvl.toFixed(2) + '×') + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  // -- events --
  function bind() {
    app.querySelectorAll('[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { state.tab = btn.getAttribute('data-tab'); state.detail = null; render(); });
    });
    app.querySelectorAll('[data-sort]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var k = btn.getAttribute('data-sort');
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'name' ? 1 : -1; }
        writeHash(); render();
      });
    });
    app.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        state.detail = state.detail === tr.getAttribute('data-slug') ? null : tr.getAttribute('data-slug');
        writeHash(); render();
        var d = document.getElementById('detail');
        if (d) d.scrollIntoView({ block: 'start' });
      });
    });
    var close = app.querySelector('[data-close]');
    if (close) close.addEventListener('click', function () { state.detail = null; writeHash(); render(); });
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; writeHash(); render(); var nq = document.getElementById('q'); if (nq) { nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); } });
    [['cat', 'cat'], ['chain', 'chain'], ['scope', 'scope'], ['sort', 'sort']].forEach(function (pair) {
      var el = document.getElementById(pair[0]);
      if (el) el.addEventListener('change', function () { state[pair[1]] = el.value; if (pair[1] === 'sort') state.dir = el.value === 'name' ? 1 : -1; writeHash(); render(); });
    });
  }

  render();
})();
