import { $, $$, esc, fmt, cls, state, loadCategory, price } from './app.js';

// Meta farms for PoE 2 with a live cost and profit model. Prices come from poe.ninja; anything it
// doesn't price uses an estimate the viewer can change (kept in their browser).

let mech = 'All';
const kebab = (t) => t.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
const saved = (id) => { try { return JSON.parse(localStorage.getItem(`farm-${id}`) || '{}'); } catch { return {}; } };
const persist = (id, v) => { try { localStorage.setItem(`farm-${id}`, JSON.stringify(v)); } catch {} };

export async function render(view, { token }) {
  if (state.game !== 'poe2') {
    view.innerHTML = '<div class="panel"><h2>Meta farms</h2><p class="muted">This tab covers Path of Exile 2 for now. Switch to PoE 2 at the top. For PoE 1 strategies, the <code>wealthy</code> command in this repo reads WealthyExile.</p></div>';
    return;
  }
  const data = await fetch('/data/farms-poe2.json').then((r) => r.json());
  if (!token()) return;
  const keys = new Set();
  for (const f of data.farms) {
    for (const x of [...f.costs, ...f.loot]) if (x.key) keys.add(x.key);
    f.sells.forEach((k) => keys.add(k));
  }
  const live = {};
  await Promise.all([...new Set([...keys].map((k) => k.split('|')[0]))].map(async (t) => {
    try { for (const r of (await loadCategory('poe2', state.league, t)).rows) live[`${t}|${r.id}`] = r; } catch {}
  }));
  if (!token()) return;
  const slug = state.leagues.poe2.find((l) => l.name === state.league)?.url || '';
  const ninjaUrl = (k) => { const r = live[k]; return r?.detailsId ? `https://poe.ninja/poe2/economy/${slug}/${kebab(r.type)}/${r.detailsId}` : 'https://poe.ninja/poe2/economy'; };
  const chip = (k) => {
    const r = live[k];
    if (!r) return '';
    const p = r.div >= 0.1 || r.exalted == null ? price(r.div, 'divine') : price(r.exalted, 'exalted');
    return `<a class="cur-link" href="${esc(ninjaUrl(k))}" target="_blank" rel="noopener" title="Open on poe.ninja">${r.icon ? `<img src="${esc(r.icon)}" alt="">` : ''}<span>${esc(r.name)}</span><b>${p}</b></a>`;
  };

  // Line items: live ones use poe.ninja, estimates use the saved value or the default.
  const unitPrice = (f, line, i, kind) => {
    if (line.key) return live[line.key]?.div ?? null;
    const s = saved(f.id).est?.[`${kind}${i}`];
    return s != null && isFinite(s) ? s : line.est;
  };
  const model = (f) => {
    const s = saved(f.id);
    const mph = s.mph != null ? s.mph : f.mapsPerHour;
    const sum = (list, kind) => list.reduce((n, l, i) => n + (unitPrice(f, l, i, kind) || 0) * l.qty, 0);
    const cost = sum(f.costs, 'c');
    const loot = f.loot.length ? sum(f.loot, 'l') : null;
    const profit = loot != null ? loot - cost : f.reported?.profitPerMap ?? null;
    const perHour = profit != null && mph ? profit * mph : null;
    return { mph, cost, loot, profit, perHour, modelled: loot != null };
  };

  const lineRows = (f, list, kind) => list.map((l, i) => {
    const r = l.key ? live[l.key] : null;
    const p = unitPrice(f, l, i, kind);
    const name = r ? `<div class="name">${r.icon ? `<img class="icon sm" src="${esc(r.icon)}">` : ''}<a href="${esc(ninjaUrl(l.key))}" target="_blank" rel="noopener">${esc(r.name)}</a></div>` : `<span>${esc(l.label)}</span>`;
    const each = l.key ? (p == null ? '<span class="muted small">no price</span>' : price(p, 'divine'))
      : `<input class="farm-est" type="number" step="any" min="0" value="${esc(p)}" data-k="${kind}${i}" title="Your estimate in divines"> <span class="muted small">div</span>`;
    return `<tr><td>${name}${l.note ? `<div class="muted small">${esc(l.note)}</div>` : ''}</td><td class="num">${fmt(l.qty)}</td><td class="num">${each}</td><td class="num"><b data-tot>${p == null ? '–' : price(p * l.qty, 'divine')}</b></td></tr>`;
  }).join('');

  const results = (f, m) => {
    const u = f.unit || 'map';
    return `<div class="farm-results">
      <div><span>Cost per ${u}</span><b>${price(m.cost, 'divine')}</b></div>
      ${m.modelled ? `<div><span>Loot per ${u}</span><b>${price(m.loot, 'divine')}</b></div>` : ''}
      ${m.profit == null ? '' : `<div><span>Profit per ${u}${m.modelled ? '' : ' (reported)'}</span><b class="${cls(m.profit)}">${price(m.profit, 'divine')}</b></div>`}
      ${m.perHour == null ? '' : `<div><span>Profit per hour</span><b class="${cls(m.perHour)}">${price(m.perHour, 'divine')}</b></div>`}
      ${m.mph ? `<div><span>Spend per hour</span><b>${price(m.cost * m.mph, 'divine')}</b></div>` : ''}
    </div>`;
  };

  const card = (f) => {
    const m = model(f);
    return `<article class="farm-card" data-id="${esc(f.id)}" data-mech="${esc(f.mechanic)}">
      <div class="row spread"><h3>${esc(f.name)}</h3>
        <span class="row" style="gap:6px"><span class="tag gold">${esc(f.tier)} tier</span><span class="tag">${esc(f.mechanic)}</span><span class="tag">${esc(f.budget)} budget</span><span class="tag">${esc(f.difficulty)}</span></span></div>
      <p class="muted" style="margin:6px 0">${esc(f.summary)}</p>
      <p class="small farm-claim"><b>Reported:</b> ${esc(f.claim)} <a href="${esc(f.source.url)}" target="_blank" rel="noopener">${esc(f.source.name)}</a>${f.creators.length ? ` · ${f.creators.map((c) => `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a>`).join(' · ')}` : ''}</p>
      ${f.costs.length || f.loot.length ? `<div class="farm-calc">
        ${f.mapsPerHour !== null ? `<label class="small muted">${f.unit === 'kill' ? 'Kills' : 'Maps'} per hour <input class="farm-mph" type="number" step="0.5" min="0" value="${esc(m.mph ?? '')}"></label>${f.mphNote ? ` <span class="muted small">${esc(f.mphNote)}</span>` : ''}` : ''}
        ${f.costs.length ? `<h4>Cost per ${esc(f.unit)}</h4><div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Amount</th><th class="num">Each</th><th class="num">Total</th></tr></thead><tbody>${lineRows(f, f.costs, 'c')}</tbody></table></div>` : ''}
        ${f.loot.length ? `<h4>Expected loot per ${esc(f.unit)}</h4><div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Per ${esc(f.unit)}</th><th class="num">Each</th><th class="num">Value</th></tr></thead><tbody>${lineRows(f, f.loot, 'l')}</tbody></table></div>${f.lootNote ? `<p class="muted small">${esc(f.lootNote)}</p>` : ''}` : ''}
        ${f.reported?.note ? `<p class="muted small">${esc(f.reported.note)}</p>` : ''}
        <div data-results>${results(f, m)}</div>
      </div>` : ''}
      ${f.sells.length ? `<div class="mats" style="margin-top:8px"><span class="muted small">Sells:</span> ${f.sells.map(chip).join('')}</div>` : ''}
      <details style="margin-top:8px"><summary>Setup</summary><ol class="craft-steps">${f.setup.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
        ${f.budgets.length ? `<ul class="plain-list">${f.budgets.map((b) => `<li class="small">${esc(b)}</li>`).join('')}</ul>` : ''}</details>
      ${f.risks.length ? `<p class="small neg" style="margin:8px 0 0">${f.risks.map(esc).join(' ')}</p>` : ''}
    </article>`;
  };

  const ranked = () => data.farms.map((f) => ({ f, m: model(f) }))
    .filter((x) => x.m.perHour != null && (mech === 'All' || x.f.mechanic === mech))
    .sort((a, b) => b.m.perHour - a.m.perHour);
  const rankTable = () => {
    const list = ranked();
    return list.length ? `<div class="table-wrap"><table><thead><tr><th>Farm</th><th class="num">Cost per map</th><th class="num">Profit per map</th><th class="num">Per hour</th><th>Model</th></tr></thead><tbody>
      ${list.map(({ f: x, m }) => `<tr><td><a href="#farming" data-jump="${esc(x.id)}">${esc(x.name)}</a></td><td class="num">${price(m.cost, 'divine')}</td><td class="num ${cls(m.profit)}">${price(m.profit, 'divine')}</td><td class="num ${cls(m.perHour)}"><b>${price(m.perHour, 'divine')}</b></td><td class="muted small">${m.modelled ? 'Live loot prices' : esc(x.reported?.label || 'Reported profit, live costs')}</td></tr>`).join('')}
      </tbody></table></div>` : '';
  };

  const mechs = ['All', ...new Set(data.farms.map((f) => f.mechanic))];
  const draw = () => {
    const list = data.farms.filter((f) => mech === 'All' || f.mechanic === mech)
      .map((f) => ({ f, m: model(f) }))
      .sort((a, b) => (b.m.perHour ?? -1e9) - (a.m.perHour ?? -1e9));
    $('#farms', view).innerHTML = list.map(({ f }) => card(f)).join('') || '<div class="empty-state">No farms for that mechanic.</div>';
    $('#farmTop', view).innerHTML = rankTable();
  };

  view.innerHTML = `
    <div class="panel">
      <h2>Meta farms</h2>
      <p class="muted small">${esc(data.intro)}</p>
      <div class="pills" id="mechs">${mechs.map((x) => `<button class="pill ${x === mech ? 'active' : ''}" data-m="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <h3 class="section-title">Ranked by profit per hour</h3>
      <div id="farmTop"></div>
    </div>
    <div id="farms" class="farm-grid"></div>
    <section class="panel sources"><h3>Sources</h3><ul>${data.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join('')}</ul>
      <p class="muted small">Profit figures are what creators and trackers reported, often from short tests. Your results depend on your build and luck.</p></section>`;
  $('#mechs', view).onclick = (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    mech = b.dataset.m;
    $$('#mechs .pill', view).forEach((p) => p.classList.toggle('active', p === b));
    draw();
  };
  $('#farmTop', view).onclick = (e) => {
    const a = e.target.closest('[data-jump]');
    if (!a) return;
    e.preventDefault();
    $(`.farm-card[data-id="${a.dataset.jump}"]`, view)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // Edits update the card and the ranking without a full redraw, so the input keeps focus.
  $('#farms', view).oninput = (e) => {
    const el = e.target;
    const cardEl = el.closest('.farm-card');
    if (!cardEl) return;
    const f = data.farms.find((x) => x.id === cardEl.dataset.id);
    const s = saved(f.id);
    const v = el.value === '' ? null : parseFloat(el.value);
    if (el.classList.contains('farm-mph')) s.mph = v;
    else if (el.classList.contains('farm-est')) { s.est ||= {}; s.est[el.dataset.k] = v; const tr = el.closest('tr'); const line = (el.dataset.k[0] === 'c' ? f.costs : f.loot)[+el.dataset.k.slice(1)]; $('[data-tot]', tr).innerHTML = v == null ? '–' : price(v * line.qty, 'divine'); }
    else return;
    persist(f.id, s);
    $('[data-results]', cardEl).innerHTML = results(f, model(f));
    $('#farmTop', view).innerHTML = rankTable();
  };
  draw();
}
