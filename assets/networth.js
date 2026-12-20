import { $, $$, esc, fmt, pct, cls, uid, state, loadData, saveData, loadCategory, price, secondaryUnit, toDiv, toast, lineChart } from './app.js';
import { GAMES, label } from './config.js';

// Net worth: what you hold, priced live from poe.ninja, with snapshots saved to GitHub.
// GGG's stash API needs an approved OAuth app, so holdings are typed or pasted in.
// Everyone can edit in their own browser; only the admin can save to the repo.

const key = () => `${state.game}|${state.league}`;
const draftKey = () => `networth-draft-${key()}`;
let all = null; // { rows, byKey, byName } for the current game and league
let allFor = '';
let book = {}; // the whole networth.json
let entry = null; // book[key()]
let dirty = false;
const openDetails = new Set(); // keeps the paste and import panels open between redraws

const blank = () => ({ items: [], manual: [], snapshots: [] });

async function loadPrices(token) {
  if (allFor === key() && all) return all;
  const types = GAMES[state.game].exchangeTypes;
  const rows = [];
  await Promise.all(types.map(async (t) => {
    try {
      const d = await loadCategory(state.game, state.league, t);
      rows.push(...d.rows);
    } catch {}
  }));
  if (!token()) return null;
  const byKey = {};
  const byName = {};
  for (const r of rows) {
    const k = `${r.type}|${r.id}`;
    byKey[k] = r;
    const n = r.name.toLowerCase();
    if (!byName[n] || (r.volume || 0) > (byName[n].volume || 0)) byName[n] = r;
  }
  all = { rows, byKey, byName };
  allFor = key();
  return all;
}

const unitDiv = (r) => (r?.div != null ? r.div : toDiv(r?.chaos, 'chaos'));
const secOf = (div) => {
  const u = secondaryUnit();
  const rate = state.divRate?.[u];
  return rate && div != null ? div * rate : null;
};

function totals() {
  let items = 0, manual = 0, priced = 0, unpriced = 0;
  for (const it of entry.items) {
    const d = unitDiv(all.byKey[it.key]);
    if (d == null) { unpriced++; continue; }
    priced++;
    items += d * (it.qty || 0);
  }
  for (const m of entry.manual) manual += toDiv(m.value, m.unit) || 0;
  return { items, manual, total: items + manual, priced, unpriced };
}

// Finds an item by name: exact, then starts-with, then contains. Plurals are trimmed.
function findItem(name) {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!n) return null;
  const tries = [n, n.replace(/s$/, ''), n.replace(/es$/, '')];
  for (const t of tries) if (all.byName[t]) return all.byName[t];
  const names = Object.keys(all.byName);
  const starts = names.filter((x) => x.startsWith(n)).sort((a, b) => a.length - b.length)[0];
  if (starts) return all.byName[starts];
  const has = names.filter((x) => x.includes(n)).sort((a, b) => a.length - b.length)[0];
  return has ? all.byName[has] : null;
}

// "15 Divine Orb", "Divine Orb x15", "Divine Orb: 15", "Exalted Orb 1,200", one per line.
export function parseList(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*•]\s*/, '');
    if (!line) continue;
    let m = line.match(/^([\d][\d,.\s]*)\s*[x×]?\s+(.+)$/i);
    let qty, name;
    if (m) { qty = m[1]; name = m[2]; } else {
      m = line.match(/^(.+?)\s*(?:[x×:=]|\s)\s*([\d][\d,.]*)\s*$/i);
      if (m) { name = m[1]; qty = m[2]; }
    }
    if (!name) { out.push({ line, error: 'no amount' }); continue; }
    const q = parseFloat(String(qty).replace(/[,\s]/g, ''));
    out.push({ line, name: name.trim(), qty: isFinite(q) ? q : null });
  }
  return out;
}

function addItem(r, qty) {
  const k = `${r.type}|${r.id}`;
  const have = entry.items.find((x) => x.key === k);
  if (have) have.qty = (have.qty || 0) + qty;
  else entry.items.push({ key: k, name: r.name, qty });
  markDirty();
}

function markDirty() {
  dirty = true;
  try { localStorage.setItem(draftKey(), JSON.stringify(entry)); } catch {}
}

async function save(message) {
  const next = { ...book, [key()]: entry };
  await saveData('networth', next, message);
  book = next;
  dirty = false;
  try { localStorage.removeItem(draftKey()); } catch {}
}

export async function render(view, { token }) {
  view.innerHTML = '<div class="loading">Pricing every item in this league…</div>';
  const [prices, saved] = await Promise.all([loadPrices(token), loadData('networth', {})]);
  if (!token() || !prices) return;
  book = saved && !Array.isArray(saved) ? saved : {};
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(draftKey()) || 'null'); } catch {}
  entry = structuredClone(draft || book[key()] || blank());
  for (const k of ['items', 'manual', 'snapshots']) entry[k] ||= [];
  dirty = Boolean(draft);
  draw(view);
}

function draw(view) {
  const t = totals();
  const sec = secondaryUnit();
  const snaps = entry.snapshots;
  const last = snaps[snaps.length - 1];
  let delta = last ? t.total - last.div : null;
  if (delta != null && Math.abs(delta) < 0.005) delta = 0;
  const deltaPct = last && last.div ? (delta / last.div) * 100 : null;

  const rows = entry.items
    .map((it, i) => {
      const r = all.byKey[it.key];
      const d = unitDiv(r);
      return { it, i, r, d, tot: d != null ? d * (it.qty || 0) : null };
    })
    .sort((a, b) => (b.tot ?? -1) - (a.tot ?? -1));

  const names = [...new Set(all.rows.map((r) => r.name))].sort();
  view.innerHTML = `
    <div class="panel">
      <div class="row spread">
        <div>
          <h2>Net Worth</h2>
          <div class="muted small">${esc(GAMES[state.game].label)} · ${esc(state.league)} · prices live from poe.ninja</div>
        </div>
        <div class="row" style="gap:8px">
          ${dirty ? '<span class="tag gold" title="Kept in this browser until you save">Unsaved changes</span>' : ''}
          <button id="nwSave" class="admin-only" ${dirty ? '' : 'disabled'}>Save</button>
          <button id="nwSnap" class="admin-only" title="Saves today's total so you can see your progress over time">Take snapshot</button>
          ${dirty ? '<button id="nwDiscard" class="ghost small">Discard changes</button>' : ''}
        </div>
      </div>
      <div class="nw-stats">
        <div class="stat"><span class="muted small">Total</span><b>${price(t.total, 'divine')}</b><span class="muted small">${secOf(t.total) != null ? price(secOf(t.total), sec) : ''}</span></div>
        <div class="stat"><span class="muted small">Currency & materials</span><b>${price(t.items, 'divine')}</b><span class="muted small">${t.priced} priced${t.unpriced ? `, ${t.unpriced} without a price` : ''}</span></div>
        <div class="stat"><span class="muted small">Gear & other</span><b>${price(t.manual, 'divine')}</b><span class="muted small">${entry.manual.length} item${entry.manual.length === 1 ? '' : 's'}, your own prices</span></div>
        <div class="stat"><span class="muted small">Since last snapshot</span><b class="${cls(delta)}">${delta == null ? '–' : `${delta > 0 ? '+' : ''}${fmt(delta)}`}</b><span class="muted small">${last ? `${pct(deltaPct)} · ${new Date(last.t).toLocaleDateString()}` : 'No snapshots yet'}</span></div>
      </div>
      <p class="muted small nw-note">Only you can save. Friends can try it out: their edits stay in their own browser. Automatic stash import needs an OAuth app approved by GGG, so for now type or paste what you hold.</p>
    </div>

    <div class="grid2">
      <section class="panel">
        <h3>Add currency or materials</h3>
        <div class="row" style="margin-top:8px">
          <input id="nwName" list="nwNames" placeholder="Item name, e.g. Divine Orb" style="flex:1" autocomplete="off">
          <input id="nwQty" type="number" step="any" min="0" placeholder="Amount" style="width:100px">
          <button id="nwAdd">Add</button>
        </div>
        <datalist id="nwNames">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        <div class="small" id="nwAddMsg" style="margin-top:6px"></div>
        <details style="margin-top:10px" id="nwPasteBox"><summary>Paste a list</summary>
          <p class="muted small">One item per line, like <code>15 Divine Orb</code> or <code>Exalted Orb x320</code>. Amounts add to what's already listed.</p>
          <textarea id="nwPaste" rows="6" style="width:100%" placeholder="15 Divine Orb&#10;320 Exalted Orb&#10;Omen of Whittling x2"></textarea>
          <div class="row" style="margin-top:6px"><button id="nwParse">Add these</button><label class="muted small"><input type="checkbox" id="nwReplace"> Replace amounts instead of adding</label><span class="small" id="nwPasteMsg"></span></div>
        </details>
        <details style="margin-top:10px" id="nwStash"><summary>Import a stash tab (experimental)</summary>
          <p class="muted small">Reads one stash tab from pathofexile.com in your own browser, so your login never leaves it. One click reads one tab. GGG doesn't officially support this, and it may not work for PoE 2 at all.</p>
          <div class="row">
            <input id="stAcc" placeholder="Account name, e.g. Name#1234" value="${esc(storeGet('stash-account') || '')}" style="flex:1">
            <label class="muted small">Tab number <input id="stTab" type="number" min="0" step="1" value="${esc(storeGet('stash-tab') || '0')}" style="width:70px"></label>
            <button id="stCopy">Copy import code</button>
          </div>
          <ol class="muted small st-steps">
            <li>Open <a href="https://www.pathofexile.com" target="_blank" rel="noopener">pathofexile.com</a> in this browser and make sure you're logged in.</li>
            <li>Press F12, open the Console tab, paste the code and press Enter. Chrome may ask you to type <code>allow pasting</code> first.</li>
            <li>It lists your tabs with their numbers and copies the items from the tab you picked.</li>
            <li>Come back here, tick "Replace amounts", and paste into the box above.</li>
          </ol>
          <div class="small" id="stMsg"></div>
        </details>
      </section>
      <section class="panel">
        <h3>Add gear or anything else</h3>
        <p class="muted small">Items poe.ninja can't price, like rares and uniques. Use what they would sell for.</p>
        <div class="row">
          <input id="mName" placeholder="e.g. Lightning spear" style="flex:1">
          <input id="mVal" type="number" step="any" min="0" placeholder="Value" style="width:90px">
          <select id="mUnit">${GAMES[state.game].units.map((u) => `<option ${u === 'divine' ? 'selected' : ''}>${u}</option>`).join('')}</select>
          <button id="mAdd">Add</button>
        </div>
        ${entry.manual.length ? `<div class="table-wrap" style="margin-top:10px"><table><tbody>
          ${entry.manual.map((m, i) => `<tr><td>${esc(m.name)}</td><td class="num">${price(m.value, m.unit)}</td><td class="num muted">${m.unit === 'divine' ? '' : price(toDiv(m.value, m.unit), 'divine')}</td><td class="num"><button class="small ghost" data-mdel="${i}" title="Remove">×</button></td></tr>`).join('')}
        </tbody></table></div>` : ''}
      </section>
    </div>

    <section class="panel">
      <div class="row spread"><h3>Holdings <span class="muted small">· ${entry.items.length} lines</span></h3>
        ${entry.items.length ? '<button id="nwClear" class="ghost small">Clear all</button>' : ''}</div>
      ${rows.length ? `<div class="table-wrap"><table><thead><tr>
        <th>Item</th><th>Category</th><th class="num">Amount</th><th class="num">Each</th><th class="num">Total</th><th class="num">Total (${esc(sec)})</th><th class="num">Share</th><th class="num">7 days</th><th></th></tr></thead><tbody>
        ${rows.map(({ it, i, r, d, tot }) => `<tr>
          <td><div class="name">${r?.icon ? `<img class="icon" loading="lazy" src="${esc(r.icon)}">` : ''}${esc(r?.name || it.name)}</div></td>
          <td class="muted small">${esc(label(it.key.split('|')[0]))}</td>
          <td class="num"><input class="nw-qty" type="number" step="any" min="0" value="${esc(it.qty)}" data-q="${i}"></td>
          <td class="num">${d == null ? '<span class="muted small">no price</span>' : price(d, 'divine')}</td>
          <td class="num"><b>${tot == null ? '–' : price(tot, 'divine')}</b></td>
          <td class="num muted">${tot == null ? '–' : price(secOf(tot), sec)}</td>
          <td class="num muted">${tot != null && t.total ? `${((tot / t.total) * 100).toFixed(0)}%` : '–'}</td>
          <td class="num ${cls(r?.change)}">${pct(r?.change)}</td>
          <td class="num"><button class="small ghost" data-del="${i}" title="Remove">×</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty-state">Nothing listed yet. Add your currency above.</div>'}
    </section>

    <section class="panel">
      <h3>History</h3>
      ${snaps.length >= 2 ? lineChart([{ name: 'Net worth', color: 'var(--gold)', data: snaps.map((s) => [(new Date(s.t) - new Date(snaps[0].t)) / 864e5, s.div]) }], { yLabel: 'Divine Orbs', xLabel: 'Day' })
        : `<div class="empty-state">${snaps.length ? 'One snapshot so far. Take another tomorrow to see a line.' : 'Take a snapshot to start tracking.'}</div>`}
      ${snaps.length ? `<div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>Date</th><th class="num">Divine</th><th class="num">Change</th><th class="admin-only"></th></tr></thead><tbody>
        ${snaps.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => {
          const prev = snaps[i - 1];
          return `<tr><td>${esc(new Date(s.t).toLocaleString())}</td><td class="num">${price(s.div, 'divine')}</td><td class="num ${cls(prev ? s.div - prev.div : null)}">${prev ? `${s.div - prev.div > 0 ? '+' : ''}${fmt(s.div - prev.div)}` : '–'}</td><td class="admin-only num"><button class="small ghost" data-sdel="${i}" title="Delete snapshot">×</button></td></tr>`;
        }).join('')}</tbody></table></div>` : ''}
    </section>`;

  for (const d of $$('details[id]', view)) {
    d.open = openDetails.has(d.id);
    d.ontoggle = () => (d.open ? openDetails.add(d.id) : openDetails.delete(d.id));
  }
  const redraw = () => draw(view);
  const msg = (el, text, ok) => { el.innerHTML = `<span class="${ok ? 'pos' : 'neg'}">${esc(text)}</span>`; };

  $('#nwAdd', view).onclick = () => {
    const r = findItem($('#nwName', view).value);
    const q = parseFloat($('#nwQty', view).value);
    if (!r) return msg($('#nwAddMsg', view), 'No item with that name in this league.', false);
    if (!isFinite(q) || q <= 0) return msg($('#nwAddMsg', view), 'Enter an amount above 0.', false);
    addItem(r, q);
    redraw();
    toast(`Added ${fmt(q)} × ${r.name}`);
  };
  $('#nwQty', view).onkeydown = (e) => { if (e.key === 'Enter') $('#nwAdd', view).click(); };
  $('#nwParse', view).onclick = () => {
    const parsed = parseList($('#nwPaste', view).value);
    const missed = [];
    let added = 0;
    const replace = $('#nwReplace', view).checked;
    const seen = new Set();
    for (const p of parsed) {
      const r = p.name ? findItem(p.name) : null;
      if (!r || !p.qty) { missed.push(p.line); continue; }
      const k = `${r.type}|${r.id}`;
      // In replace mode the first line for an item resets its amount; later lines for the same item add to it.
      if (replace && !seen.has(k)) { const have = entry.items.find((x) => x.key === k); if (have) have.qty = 0; }
      seen.add(k);
      addItem(r, p.qty);
      added++;
    }
    redraw();
    if (added) toast(`Added ${added} line${added === 1 ? '' : 's'}`);
    if (missed.length) {
      $('#nwPasteBox', view).open = true;
      $('#nwPaste', view).value = missed.join('\n');
      msg($('#nwPasteMsg', view), `Couldn't match ${missed.length} line${missed.length === 1 ? '' : 's'} (left in the box).`, false);
    }
  };
  $('#stCopy', view).onclick = async () => {
    const acc = $('#stAcc', view).value.trim();
    const tab = Math.max(0, parseInt($('#stTab', view).value, 10) || 0);
    if (!acc) return msg($('#stMsg', view), 'Enter your account name first.', false);
    storeSet('stash-account', acc);
    storeSet('stash-tab', String(tab));
    const code = stashSnippet({ account: acc, league: state.league, realm: state.game === 'poe2' ? 'poe2' : 'pc', tab });
    try {
      await navigator.clipboard.writeText(code);
      msg($('#stMsg', view), 'Copied. Now paste it into the console on pathofexile.com.', true);
    } catch {
      $('#stMsg', view).innerHTML = `<textarea rows="4" style="width:100%" readonly>${esc(code)}</textarea><span class="muted">Copy this code by hand.</span>`;
    }
  };
  $('#mAdd', view).onclick = () => {
    const name = $('#mName', view).value.trim();
    const value = parseFloat($('#mVal', view).value);
    if (!name || !isFinite(value)) return toast('Give it a name and a value');
    entry.manual.push({ uid: uid(), name, value, unit: $('#mUnit', view).value });
    markDirty();
    redraw();
  };
  view.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.del != null) { entry.items.splice(+b.dataset.del, 1); markDirty(); redraw(); }
    else if (b.dataset.mdel != null) { entry.manual.splice(+b.dataset.mdel, 1); markDirty(); redraw(); }
    else if (b.dataset.sdel != null) {
      entry.snapshots.splice(+b.dataset.sdel, 1);
      save('Delete net worth snapshot').then(redraw).catch(() => {});
    }
  };
  $$('.nw-qty', view).forEach((inp) => (inp.onchange = () => {
    const q = parseFloat(inp.value);
    entry.items[+inp.dataset.q].qty = isFinite(q) && q >= 0 ? q : 0;
    markDirty();
    redraw();
  }));
  const clear = $('#nwClear', view);
  if (clear) clear.onclick = () => { if (confirmInline(clear)) { entry.items = []; markDirty(); redraw(); } };
  const discard = $('#nwDiscard', view);
  if (discard) discard.onclick = () => {
    try { localStorage.removeItem(draftKey()); } catch {}
    entry = structuredClone(book[key()] || blank());
    for (const k of ['items', 'manual', 'snapshots']) entry[k] ||= [];
    dirty = false;
    redraw();
  };
  $('#nwSave', view).onclick = () => save(`Update net worth (${state.league})`).then(redraw).catch(() => {});
  $('#nwSnap', view).onclick = () => {
    const now = totals();
    entry.snapshots.push({ t: new Date().toISOString(), div: +now.total.toFixed(4), items: +now.items.toFixed(4), manual: +now.manual.toFixed(4) });
    save(`Net worth snapshot: ${fmt(now.total)} div (${state.league})`).then(redraw).catch(() => entry.snapshots.pop());
  };
}

function storeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function storeSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

// Account names on poe.ninja look like Name-1234; the website wants Name#1234.
export const accountName = (a) => a.trim().replace(/-(\d{4})$/, '#$1');

// Console code for pathofexile.com. It makes one request for one tab, using the login the browser
// already has, then copies "amount name" lines for every stackable item. Nothing is sent anywhere else.
export function stashSnippet({ account, league, realm, tab }) {
  const params = JSON.stringify({ accountName: accountName(account), realm, league, tabs: 1, tabIndex: tab });
  return `(async () => {
  const u = new URL('/character-window/get-stash-items', location.origin);
  for (const [k, v] of Object.entries(${params})) u.searchParams.set(k, v);
  const r = await fetch(u, { credentials: 'include' });
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch { console.error('Exile Ledger: GGG did not return stash data (HTTP ' + r.status + '). Are you logged in on this site?'); return; }
  if (j.error) { console.error('Exile Ledger: GGG said:', j.error.message || j.error); return; }
  console.table((j.tabs || []).map((x) => ({ number: x.i, name: x.n, type: x.type })));
  const m = {};
  for (const it of j.items || []) {
    if (!it.stackSize) continue;
    const n = it.typeLine || it.baseType;
    if (n) m[n] = (m[n] || 0) + it.stackSize;
  }
  const out = Object.entries(m).map(([n, q]) => q + ' ' + n).join('\\n');
  copy(out);
  console.log('Exile Ledger: copied ' + Object.keys(m).length + ' items from tab ' + ${tab} + '. Paste them into Net Worth.\\n' + out);
})();`;
}

// A second click within 3 seconds confirms, so there's no browser dialog.
function confirmInline(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1';
  const text = btn.textContent;
  btn.textContent = 'Click again to clear';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = text; }, 3000);
  return false;
}
