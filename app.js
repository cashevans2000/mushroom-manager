import { fmtMoney, fmtGrams, fmtMills, parseGrams, parseCents, parseMills, saleCents,
  costPerGramMills, replay, check, onHandAt, sortTx, periodStats, dailySeries, inventorySeries,
  daysOfStock, daysAgoISO, dayKey } from './ledger.js?v=3';

{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch {} };
const TYPES = { purchase: 'Purchase', sale: 'Sale', usage: 'Usage' };
const ICON = {
  sale: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3v18M17 7.5c0-2-2.2-3-5-3s-5 1.2-5 3.3c0 4.7 10 2.5 10 7.4 0 2.2-2.3 3.3-5 3.3s-5.2-1.2-5.2-3.3"/></svg>',
  purchase: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  usage: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h14"/></svg>',
};

// ---------- state ----------
const S = {
  db: null, uid: null, ready: false, txns: [], settings: { names: ['Partner 1', 'Partner 2'], splitBp: 5000 },
  members: {}, r: replay([]), filter: 'all', q: '', period: '30', view: 'home', sheet: null, seen: new Set(), firstPaint: true,
};
const HOLDER = 'tab-' + Math.random().toString(36).slice(2);
try { S.period = localStorage.getItem('mm-period') || '30'; } catch {}

// ---------- clean what comes from the shared database ----------
const isInt = v => Number.isSafeInteger(v) && v >= 0;
function cleanTx(id, d) {
  if (!d || !TYPES[d.type] || !isInt(d.mg) || d.mg === 0 || !isInt(d.cents ?? 0)) return null;
  const at = typeof d.at === 'string' && !isNaN(Date.parse(d.at)) ? new Date(d.at).toISOString() : null;
  if (!at) return null;
  return {
    id, type: d.type, mg: d.mg, cents: d.cents || 0, mills: isInt(d.mills) ? d.mills : 0, at,
    createdAt: typeof d.createdAt === 'string' && !isNaN(Date.parse(d.createdAt)) ? new Date(d.createdAt).toISOString() : at,
    note: typeof d.note === 'string' ? d.note.slice(0, 500) : '',
    label: typeof d.label === 'string' ? d.label.slice(0, 60) : '',
    by: typeof d.by === 'string' ? d.by : '', slot: d.slot === 1 || d.slot === 2 ? d.slot : 0,
    status: d.status === 'reversed' ? 'reversed' : 'active',
    reversedAt: typeof d.reversedAt === 'string' ? d.reversedAt : '',
    reversedSlot: d.reversedSlot === 1 || d.reversedSlot === 2 ? d.reversedSlot : 0,
    reverseReason: typeof d.reverseReason === 'string' ? d.reverseReason.slice(0, 300) : '',
    edits: Array.isArray(d.edits) ? d.edits.slice(-50).filter(e => e && typeof e === 'object') : [],
  };
}

// ---------- display helpers ----------
const partner = slot => slot === 1 || slot === 2 ? S.settings.names[slot - 1] || ('Partner ' + slot) : 'A partner';
const mySlot = () => S.members[S.uid] || 0;
const when = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeOnly = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dayLabel = iso => {
  const k = dayKey(iso), today = dayKey(new Date().toISOString()), yest = dayKey(daysAgoISO(1));
  if (k === today) return 'Today';
  if (k === yest) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
const localInput = iso => { const d = iso ? new Date(iso) : new Date(); const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const pctText = bp => (bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const gramsIn = mg => String(+(mg / 1000).toFixed(3));
const moneyIn = c => (c / 100).toFixed(2);
const millsIn = m => String(+(m / 1000).toFixed(3));
const gNum = mg => (mg / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });

let toastTimer;
function toast(msg, undo) {
  const t = $('toast'); $('toast-t').textContent = msg;
  const u = $('toast-undo'); u.hidden = !undo; u.onclick = undo ? () => { t.classList.remove('on'); undo(); } : null;
  t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), undo ? 6000 : 2600);
}
function banner(msg, bad) { const b = $('banner'); b.textContent = msg || ''; b.classList.toggle('on', !!msg); b.classList.toggle('bad', !!bad); }
function live(state) { const l = $('live'); l.className = 'live ' + (state === 'on' ? 'on' : state === 'off' ? 'off' : ''); $('live-t').textContent = state === 'on' ? 'Live' : state === 'off' ? 'Offline' : 'Connecting'; }
addEventListener('offline', () => live('off')); addEventListener('online', () => S.ready && live('on'));

// Animated numbers: counts from the old value to the new one.
const shown = {};
function countTo(el, value, fmt) {
  const key = el.id, from = shown[key] ?? (S.firstPaint ? 0 : value);
  shown[key] = value;
  if (reduced || from === value || !document.hasFocus?.() && document.visibilityState !== 'visible') { el.textContent = fmt(value); return; }
  const t0 = performance.now(), dur = 700;
  cancelAnimationFrame(el._raf);
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(k === 1 ? value : Math.round(from + (value - from) * e));
    if (k < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}
function money(el, c) { countTo(el, c, fmtMoney); el.classList.toggle('pos', c > 0 && el.dataset.sign === '1'); el.classList.toggle('neg', c < 0); }

function txTitle(t) { return (t.type === 'purchase' ? 'Bought ' : t.type === 'sale' ? 'Sold ' : 'Used ') + fmtGrams(t.mg); }
function txRow(t, withTime) {
  const rev = t.status === 'reversed';
  const cost = S.r.per[t.id]?.cost;
  const amount = t.type === 'usage' ? (cost != null ? fmtMoney(cost) : '') : (t.type === 'sale' ? '+' : '−') + fmtMoney(t.cents);
  const sub = [partner(t.slot), withTime ? timeOnly(t.at) : when(t.at), t.label || t.note].filter(Boolean).join(' · ');
  const short = S.r.problems.some(p => p.id === t.id);
  const isNew = !S.firstPaint && !S.seen.has(t.id);
  return `<button class="tx${rev ? ' rev' : ''}${isNew ? ' new' : ''}" data-tx="${esc(t.id)}">
    <span class="ic ${t.type}">${ICON[t.type]}</span>
    <span class="mid"><span class="ttl">${esc(txTitle(t))}${rev ? '<span class="tag">Reversed</span>' : ''}${t.edits.length ? '<span class="tag">Edited</span>' : ''}${short ? '<span class="tag red">Short</span>' : ''}</span>
    <span class="meta">${esc(sub)}</span></span>
    <span class="r"><b class="${t.type === 'sale' && !rev ? 'in' : ''}">${esc(amount)}</b><span>${t.type === 'usage' ? 'Cost' : esc(TYPES[t.type])}</span></span></button>`;
}
function payoutHTML() {
  const r = S.r, bp = S.settings.splitBp, [n1, n2] = S.settings.names, a = bp / 100;
  return `<div class="pay-row">
    <div class="donut"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="46" stroke="rgba(255,255,255,.08)"/>
      <circle class="a" cx="60" cy="60" r="46" pathLength="100" stroke-dasharray="${a} 100"/>
      <circle class="b" cx="60" cy="60" r="46" pathLength="100" stroke-dasharray="${100 - a} 100" stroke-dashoffset="${-a}"/></svg>
      <div class="donut-t"><span>Gross profit</span><b>${esc(fmtMoney(r.gross))}</b></div></div>
    <div class="pay-list">
      <div class="pay-p"><span><span class="nm"><i></i>${esc(n1)}</span><span class="pc">${pctText(bp)}%</span></span><span class="amt ${r.p1 < 0 ? 'neg' : ''}">${fmtMoney(r.p1)}</span></div>
      <div class="pay-p"><span><span class="nm"><i></i>${esc(n2)}</span><span class="pc">${pctText(10000 - bp)}%</span></span><span class="amt ${r.p2 < 0 ? 'neg' : ''}">${fmtMoney(r.p2)}</span></div>
    </div></div>
    <div class="math"><div><span>Sales revenue</span><span>${fmtMoney(r.revenue)}</span></div>
    <div><span>Cost of mushrooms sold</span><span>−${fmtMoney(r.costSold)}</span></div>
    <div><span>Cost of mushrooms used</span><span>−${fmtMoney(r.costUsed)}</span></div>
    <div class="tot"><span>Gross profit</span><span>${fmtMoney(r.gross)}</span></div></div>`;
}

// ---------- charts ----------
const NS = 'http://www.w3.org/2000/svg';
const charts = {};
function chart(id, draw) {
  const el = $(id); charts[id] = draw;
  if (!el._ro && window.ResizeObserver) { el._ro = new ResizeObserver(() => charts[id]?.()); el._ro.observe(el); }
  draw();
}
function moneyShort(c) { const d = Math.abs(c) / 100; const s = d >= 1000 ? '$' + (d / 1000).toFixed(d >= 10000 ? 0 : 1) + 'k' : '$' + Math.round(d); return (c < 0 ? '−' : '') + s; }
function drawRevenue() {
  const el = $('c-main'), w = el.clientWidth, h = el.clientHeight;
  if (!w) return;
  const days = S.period === 'all' ? Math.max(7, spanDays()) : Number(S.period);
  const ser = dailySeries(S.txns, S.r, Math.min(days, 366));
  const any = ser.some(p => p.revenue || p.profit);
  // running totals make a smooth climb instead of daily spikes
  let cr = 0, cp = 0;
  for (const p of ser) { cr += p.revenue; cp += p.profit; p.cumR = cr; p.cumP = cp; }
  if (!any) { el.innerHTML = `<div class="empty-chart">${S.ready ? 'Sales will chart here as you record them.' : ''}</div>`; $('c-tip').hidden = true; return; }
  const padL = 40, padR = 8, padT = 10, padB = 22, iw = w - padL - padR, ih = h - padT - padB;
  const max = Math.max(1, ...ser.map(p => p.cumR), ...ser.map(p => p.cumP));
  const min = Math.min(0, ...ser.map(p => p.cumP));
  const x = i => padL + (ser.length === 1 ? iw / 2 : i * iw / (ser.length - 1));
  const y = v => padT + ih - (v - min) / (max - min) * ih;
  const path = key => ser.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[key]).toFixed(1)).join(' ');
  const ticks = [min, (max + min) / 2, max];
  const labelsAt = [0, Math.floor((ser.length - 1) / 2), ser.length - 1];
  const fmtDay = k => { const [yy, mm, dd] = k.split('-').map(Number); return new Date(yy, mm - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" aria-label="Revenue and profit by day">
    <defs><linearGradient id="gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9f5d2" stop-opacity=".45"/><stop offset="1" stop-color="#c9f5d2" stop-opacity="0"/></linearGradient></defs>
    ${ticks.map(t => `<line class="grid" x1="${padL}" x2="${w - padR}" y1="${y(t)}" y2="${y(t)}"/><text class="ax" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${esc(moneyShort(Math.round(t)))}</text>`).join('')}
    ${labelsAt.map((i, n) => `<text class="ax" x="${x(i)}" y="${h - 4}" text-anchor="${n === 0 ? 'start' : n === 2 ? 'end' : 'middle'}">${esc(fmtDay(ser[i].day))}</text>`).join('')}
    <path d="${path('cumR')} L${x(ser.length - 1)} ${y(min)} L${x(0)} ${y(min)} Z" fill="url(#gr)"/>
    <path class="line-r draw" d="${path('cumR')}" style="--len:${Math.ceil(iw * 3)}"/>
    <path class="line-p" d="${path('cumP')}"/>
    <line class="scrub" id="c-scrub" y1="${padT}" y2="${padT + ih}" x1="0" x2="0" opacity="0"/>
    <circle class="dot" id="c-dot" r="5" cx="0" cy="0" opacity="0"/>
  </svg>`;
  const tip = $('c-tip'), svg = el.firstChild;
  const move = e => {
    const rect = svg.getBoundingClientRect(), px = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    const i = Math.max(0, Math.min(ser.length - 1, Math.round((px - padL) / (iw / Math.max(1, ser.length - 1)))));
    const p = ser[i];
    $('c-scrub').setAttribute('x1', x(i)); $('c-scrub').setAttribute('x2', x(i));
    $('c-dot').setAttribute('cx', x(i)); $('c-dot').setAttribute('cy', y(p.cumR));
    $('c-scrub').setAttribute('opacity', 1); $('c-dot').setAttribute('opacity', 1);
    tip.hidden = false; tip.style.left = Math.max(70, Math.min(w - 50, x(i) + 12)) + 'px';
    tip.innerHTML = `<span>${esc(fmtDay(p.day))}: ${esc(fmtMoney(p.revenue))} in sales</span>${esc(fmtMoney(p.cumR))} sales · ${esc(fmtMoney(p.cumP))} profit so far`;
    if (S.lastScrub !== i) { S.lastScrub = i; buzz(4); }
  };
  const end = () => { tip.hidden = true; $('c-scrub').setAttribute('opacity', 0); $('c-dot').setAttribute('opacity', 0); };
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', end); svg.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') setTimeout(end, 1200); });
}
function spanDays() {
  const first = sortTx(S.txns)[0]; if (!first) return 7;
  return Math.ceil((Date.now() - new Date(first.at)) / 86400000) + 1;
}
function drawInventory() {
  const el = $('c-inv'), w = el.clientWidth, h = el.clientHeight;
  if (!w) return;
  const pts = inventorySeries(S.txns);
  if (!pts.length) { el.innerHTML = `<div class="empty-chart">${S.ready ? 'Your stock level will chart here.' : ''}</div>`; return; }
  const all = [...pts, { at: new Date().toISOString(), mg: pts.at(-1).mg }];
  const t0 = new Date(all[0].at).getTime(), t1 = Math.max(t0 + 3600000, new Date(all.at(-1).at).getTime());
  const max = Math.max(1, ...all.map(p => p.mg)), padL = 40, padR = 8, padT = 10, padB = 22, iw = w - padL - padR, ih = h - padT - padB;
  const x = t => padL + (new Date(t).getTime() - t0) / (t1 - t0) * iw, y = v => padT + ih - Math.max(0, v) / max * ih;
  let d = `M${x(all[0].at)} ${y(all[0].mg)}`;
  for (let i = 1; i < all.length; i++) d += ` L${x(all[i].at)} ${y(all[i - 1].mg)} L${x(all[i].at)} ${y(all[i].mg)}`;
  const f = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" aria-label="Grams on hand over time">
    <defs><linearGradient id="gi" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9be3ab" stop-opacity=".5"/><stop offset="1" stop-color="#9be3ab" stop-opacity="0"/></linearGradient></defs>
    ${[0, max / 2, max].map(t => `<line class="grid" x1="${padL}" x2="${w - padR}" y1="${y(t)}" y2="${y(t)}"/><text class="ax" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${esc(Math.round(t / 1000) + 'g')}</text>`).join('')}
    <text class="ax" x="${padL}" y="${h - 4}">${esc(f(all[0].at))}</text><text class="ax" x="${w - padR}" y="${h - 4}" text-anchor="end">Now</text>
    <path d="${d} L${x(all.at(-1).at)} ${y(0)} L${x(all[0].at)} ${y(0)} Z" fill="url(#gi)"/>
    <path class="line-r draw" d="${d}" style="--len:${Math.ceil(iw * 4)};stroke:#9be3ab"/>
  </svg>`;
}

// ---------- render ----------
function render() {
  const r = S.r = replay(S.txns, S.settings.splitBp);
  // hero
  countTo($('d-onhand'), r.onHand, gNum);
  const left = r.purchasedMg ? Math.max(0, Math.round(r.onHand / r.purchasedMg * 100)) : 0;
  $('d-ring-v').setAttribute('stroke-dasharray', `${left} 100`);
  $('d-ring-p').textContent = left + '%';
  const open = r.batches.filter(b => b.leftMg > 0).length, dos = daysOfStock(S.txns, r.onHand);
  $('d-onhand-sub').textContent = !S.ready ? 'Loading your books…' : r.purchasedMg ? `Worth ${fmtMoney(r.remainingValue)} at cost · ${open} batch${open === 1 ? '' : 'es'} open` : 'Add your first purchase to start';
  const today = periodStats(S.txns, r, daysAgoISO(0));
  $('d-quick').innerHTML = S.ready && r.purchasedMg ? [
    `<span>Today <b>${esc(fmtMoney(today.revenue))}</b></span>`,
    dos != null ? `<span>Stock lasts <b>~${dos}</b> day${dos === 1 ? '' : 's'}</span>` : '',
    r.soldMg ? `<span>Sold <b>${Math.round(r.soldMg / r.purchasedMg * 100)}%</b> of all bought</span>` : '',
  ].join('') : '';

  // period
  const from = S.period === 'all' ? null : daysAgoISO(Number(S.period) - 1);
  const p = periodStats(S.txns, r, from);
  money($('d-rev'), p.revenue); $('d-gross').dataset.sign = '1'; money($('d-gross'), p.gross);
  $('d-rev-d').textContent = p.sales ? `${p.sales} sale${p.sales === 1 ? '' : 's'} · avg ${fmtMoney(p.avgSaleCents)}` : 'No sales in this period';
  $('d-gross-d').textContent = p.marginBp != null ? `${(p.marginBp / 100).toFixed(1)}% margin` : '';
  countTo($('d-sold'), p.soldMg, fmtGrams); countTo($('d-used'), p.usedMg, fmtGrams); countTo($('d-bought'), p.boughtMg, fmtGrams);
  $('d-margin').textContent = p.marginBp != null ? (p.marginBp / 100).toFixed(1) + '%' : '—';
  $('d-avg').textContent = p.avgMills != null ? fmtMoney(Math.round(p.avgMills / 10)) : '—';
  countTo($('d-left'), r.onHand, fmtGrams);
  for (const b of document.querySelectorAll('#d-period button')) b.setAttribute('aria-selected', String(b.dataset.p === S.period));
  const idx = ['7', '30', '90', 'all'].indexOf(S.period);
  document.querySelector('#d-period .pill').style.transform = `translateX(${idx * 100}%)`;
  $('d-payout').innerHTML = payoutHTML();
  $('p-payout').innerHTML = payoutHTML();
  const recent = sortTx(S.txns).reverse().slice(0, 5);
  $('d-recent').innerHTML = recent.length ? recent.map(t => txRow(t)).join('') : S.ready ? '<div class="empty">No entries yet. Record a purchase to get started.</div>' : '<div class="skel"></div><div class="skel"></div>';

  // inventory
  countTo($('s-onhand'), r.onHand, fmtGrams);
  countTo($('s-value'), r.remainingValue, fmtMoney);
  countTo($('s-spent'), r.purchasedCents, fmtMoney);
  $('s-days').textContent = dos != null ? `About ${dos} day${dos === 1 ? '' : 's'} left at your pace` : '';
  $('s-batches').innerHTML = r.batches.length ? [...r.batches].reverse().map((b, i) => {
    const pct = b.mg ? Math.round(b.leftMg / b.mg * 100) : 0;
    return `<button class="tx batch" data-tx="${esc(b.id)}">
      <div class="hd"><b>${esc(b.label || 'Batch ' + (r.batches.length - i))}</b><span>${esc(when(b.at))}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="facts"><div><span>Left</span><b>${fmtGrams(b.leftMg)}</b></div><div><span>Bought</span><b>${fmtGrams(b.mg)}</b></div><div><span>Cost per g</span><b>${fmtMills(costPerGramMills(b.cents, b.mg))}</b></div></div>
    </button>`;
  }).join('') : '<div class="empty">No batches yet.</div>';

  renderLedger();

  // partners
  const [n1, n2] = S.settings.names;
  $('p-who').innerHTML = [1, 2].map(s => `<button data-slot="${s}" aria-pressed="${mySlot() === s}">${esc(s === 1 ? n1 : n2)}</button>`).join('');
  if (!S.editingSettings) {
    $('p-n1').value = n1; $('p-n2').value = n2; $('p-pct').value = pctText(S.settings.splitBp);
    $('p-pct2').value = pctText(10000 - S.settings.splitBp); $('p-slider').value = Math.round(S.settings.splitBp / 100);
  }
  labels();

  if (r.shortMg > 0) banner(`Heads up: ${fmtGrams(r.shortMg)} more was sold or used than was on hand. Check the entries marked Short in History.`, true);
  else if (S.ready && S.uid && !mySlot()) banner('Pick which partner you are on the Partners tab, so your entries carry your name.');
  else if (S.ready) banner('');
  chart('c-main', drawRevenue); chart('c-inv', drawInventory);
  if (S.sheet?.kind === 'detail') openDetail(S.sheet.id, true);
  if (S.ready) { S.txns.forEach(t => S.seen.add(t.id)); S.firstPaint = false; }
}
function renderLedger() {
  const q = S.q.trim().toLowerCase();
  const list = sortTx(S.txns.filter(t => (S.filter === 'all' || (S.filter === 'reversed' ? t.status === 'reversed' : t.type === S.filter))
    && (!q || [t.note, t.label, partner(t.slot), TYPES[t.type], fmtGrams(t.mg), fmtMoney(t.cents)].join(' ').toLowerCase().includes(q)))).reverse();
  let last = '', html = '', dayTotal = {};
  for (const t of list) if (t.type === 'sale' && t.status === 'active') { const k = dayKey(t.at); dayTotal[k] = (dayTotal[k] || 0) + t.cents; }
  for (const t of list) {
    const k = dayKey(t.at);
    if (k !== last) { html += `<div class="day">${esc(dayLabel(t.at))}${dayTotal[k] ? `<span>${esc(fmtMoney(dayTotal[k]))}</span>` : ''}</div>`; last = k; }
    html += txRow(t, true);
  }
  $('l-list').innerHTML = `<div class="list">${html || `<div class="empty">${S.ready ? (q ? 'Nothing matches that search.' : 'Nothing here yet.') : 'Loading…'}</div>`}</div>`;
  for (const c of document.querySelectorAll('#l-chips .chip')) c.setAttribute('aria-pressed', String(c.dataset.f === S.filter));
}
function labels() {
  $('p-l1').textContent = (($('p-n1').value || 'Partner 1').trim()) + "'s share";
  $('p-l2').textContent = (($('p-n2').value || 'Partner 2').trim()) + "'s share";
}

// ---------- views ----------
function show(view) {
  if (!['home', 'stock', 'ledger', 'partners'].includes(view)) view = 'home';
  const go = () => {
    S.view = view;
    for (const s of document.querySelectorAll('section[data-view]')) s.classList.toggle('on', s.dataset.view === view);
    for (const a of document.querySelectorAll('nav.tabs a')) { if (a.dataset.tab === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    scrollTo(0, 0);
    requestAnimationFrame(() => { charts['c-main']?.(); charts['c-inv']?.(); });
  };
  if (document.startViewTransition && !reduced && S.view !== view) document.startViewTransition(go); else go();
}
addEventListener('hashchange', () => { buzz(5); show(location.hash.slice(1)); });

// ---------- sheets ----------
const sheet = $('sheet'), scrim = $('scrim');
function openSheet(title, html, state) {
  $('sh-title').textContent = title; $('sh-body').innerHTML = html;
  sheet.classList.add('on'); scrim.classList.add('on'); sheet.scrollTop = 0;
  document.body.style.overflow = 'hidden'; S.sheet = state; snap();
}
function closeSheet() { sheet.classList.remove('on'); scrim.classList.remove('on'); sheet.style.transform = ''; document.body.style.overflow = ''; S.sheet = null; snap(); }
$('sh-close').addEventListener('click', closeSheet);
scrim.addEventListener('click', closeSheet);
addEventListener('keydown', e => { if (e.key === 'Escape' && S.sheet) closeSheet(); });
// swipe the handle down to close
{
  let y0 = null, dy = 0;
  const grab = $('sh-grab');
  grab.addEventListener('pointerdown', e => { y0 = e.clientY; dy = 0; sheet.classList.add('drag'); grab.setPointerCapture(e.pointerId); });
  grab.addEventListener('pointermove', e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; });
  const up = () => { if (y0 == null) return; sheet.classList.remove('drag'); y0 = null; if (dy > 110) closeSheet(); else sheet.style.transform = ''; };
  grab.addEventListener('pointerup', up); grab.addEventListener('pointercancel', up);
}

function field(id, label, value, opts = {}) {
  const tag = opts.area ? `<textarea id="${id}" rows="2" maxlength="${opts.max || 300}" placeholder="${esc(opts.ph || '')}">${esc(value)}</textarea>`
    : `<input id="${id}" value="${esc(value)}" ${opts.type ? `type="${opts.type}"` : 'inputmode="decimal"'} autocomplete="off" ${opts.ph ? `placeholder="${esc(opts.ph)}"` : ''} ${opts.max ? `maxlength="${opts.max}"` : ''}>`;
  return `<label class="f"><span>${label}</span><div class="inp${opts.sm ? ' sm' : ''}">${opts.pre ? `<em>${opts.pre}</em>` : ''}${tag}${opts.post ? `<em>${opts.post}</em>` : ''}</div></label>`;
}
const GRAM_PRESETS = ['1', '3.5', '7', '14', '28'];

function chooseKind() {
  openSheet('New entry', `<div class="choose">
    <button class="act main" data-open="sale"><span class="ic">${ICON.sale}</span><span class="t">Record sale<small>Grams and price</small></span></button>
    <button class="act" data-open="purchase"><span class="ic">${ICON.purchase}</span><span class="t">Add purchase<small>A new batch of inventory</small></span></button>
    <button class="act" data-open="usage"><span class="ic">${ICON.usage}</span><span class="t">Record usage<small>Grams used for the business</small></span></button></div>`, null);
}
$('fab').addEventListener('click', () => { buzz(10); chooseKind(); });

function openForm(kind, id, values) {
  if (!S.db) { toast('Sign in to record entries.'); return; }
  const t = id ? S.txns.find(x => x.id === id) : null;
  const v = values || (t ? {
    grams: gramsIn(t.mg), cost: moneyIn(t.cents), ppg: millsIn(t.mills || (t.mg ? Math.round(t.cents * 10000 / t.mg) : 0)),
    label: t.label, note: t.note, at: localInput(t.at),
  } : { grams: '', cost: '', ppg: lastPrice(), label: '', note: '', at: localInput() });
  const presets = (list, target) => `<div class="presets" data-target="${target}">${list.map(([lbl, val]) => `<button type="button" data-v="${esc(val)}">${esc(lbl)}</button>`).join('')}</div>`;
  const gramChips = GRAM_PRESETS.map(g => [g + ' g', g]);
  let html = '';
  if (kind === 'purchase') {
    html = field('f-grams', 'Grams purchased', v.grams, { post: 'g', ph: '0' }) + presets([['28 g', '28'], ['56 g', '56'], ['112 g', '112'], ['224 g', '224'], ['448 g', '448']], 'f-grams')
      + field('f-cost', 'Total cost', v.cost, { pre: '$', ph: '0.00' })
      + `<div class="calc"><span>Cost per gram</span><b id="f-calc">$0.00</b></div>`
      + field('f-label', 'Batch name (optional)', v.label, { type: 'text', sm: true, max: 60, ph: 'Batch ' + (S.r.batches.length + 1) });
  } else if (kind === 'sale') {
    const lp = lastPrice();
    html = field('f-grams', 'Grams sold', v.grams, { post: 'g', ph: '0' }) + presets(gramChips, 'f-grams')
      + field('f-ppg', 'Price per gram', v.ppg, { pre: '$', ph: '0.00' })
      + (lp ? presets([['Last price $' + lp, lp]], 'f-ppg') : '')
      + `<div class="calc"><div><span>Sale total</span><small id="f-profit"></small></div><b id="f-calc">$0.00</b></div>`;
  } else {
    html = field('f-grams', 'Grams used', v.grams, { post: 'g', ph: '0' }) + presets(gramChips, 'f-grams')
      + `<div class="calc"><span>Cost of these grams</span><b id="f-calc">$0.00</b></div>`;
  }
  html += `<p class="hint" id="f-avail"></p>`;
  html += field('f-at', 'Date and time', v.at, { type: 'datetime-local', sm: true });
  html += field('f-note', kind === 'usage' ? 'Reason (optional)' : kind === 'sale' ? 'Customer or notes (optional)' : 'Notes (optional)', v.note, { area: true, sm: true, ph: kind === 'usage' ? 'Samples, testing, display…' : '' });
  html += `<p class="err" id="f-err"></p><button class="btn white full" id="f-save">${id ? 'Save changes' : kind === 'sale' ? 'Record sale' : kind === 'purchase' ? 'Add purchase' : 'Record usage'}</button>`;
  openSheet((id ? 'Edit ' : kind === 'purchase' ? 'Add ' : 'Record ') + TYPES[kind].toLowerCase(), html, { kind, id, values: v, defaultAt: id ? null : (values?.defaultAt ?? v.at) });
  S.sheet.values.defaultAt = S.sheet.defaultAt;
  const upd = () => { liveCalc(kind, id); S.sheet.values = { ...readForm(), defaultAt: S.sheet.defaultAt }; snap(); };
  $('sh-body').querySelectorAll('input,textarea').forEach(el => el.addEventListener('input', upd));
  $('sh-body').querySelectorAll('.presets').forEach(p => p.addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'); if (!b) return;
    const inp = $(p.dataset.target); inp.value = b.dataset.v; buzz(6); upd();
  }));
  $('f-save').addEventListener('click', () => saveForm(kind, id));
  liveCalc(kind, id);
}
function readForm() {
  const g = i => $(i)?.value ?? '';
  return { grams: g('f-grams'), cost: g('f-cost'), ppg: g('f-ppg'), label: g('f-label'), note: g('f-note'), at: g('f-at') };
}
function lastPrice() {
  const s = sortTx(S.txns.filter(t => t.type === 'sale' && t.status === 'active' && t.mills)).pop();
  return s ? millsIn(s.mills) : '';
}
// Cost of the next `mg` grams at a given time, oldest batch first, without saving anything.
function previewCost(mg, atISO, id) {
  const probe = { id: '__probe', type: 'usage', mg, cents: 0, at: atISO, createdAt: '9999', status: 'active' };
  const r = replay([...S.txns.filter(t => t.id !== id), probe]);
  return r.problems.some(p => p.id === '__probe') ? null : r.per.__probe?.cost ?? null;
}
function liveCalc(kind, id) {
  const v = readForm(), mg = parseGrams(v.grams);
  const at = v.at ? new Date(v.at) : null;
  // an untouched time on a new entry means "now", to the second
  const atISO = (!id && v.at === S.sheet?.defaultAt) || !at || isNaN(at) ? new Date().toISOString()
    : id && v.at === localInput(S.txns.find(t => t.id === id)?.at) ? S.txns.find(t => t.id === id).at : at.toISOString();
  if (kind === 'purchase') {
    const c = parseCents(v.cost);
    $('f-calc').textContent = mg && c != null ? fmtMills(costPerGramMills(c, mg)) + ' / g' : '$0.00 / g';
  } else if (kind === 'sale') {
    const m = parseMills(v.ppg), total = mg && m != null ? saleCents(mg, m) : 0;
    $('f-calc').textContent = fmtMoney(total);
    const cost = mg ? previewCost(mg, atISO, id) : null;
    $('f-profit').textContent = mg && m != null && cost != null ? `Profit about ${fmtMoney(total - cost)}` : '';
  } else {
    const cost = mg ? previewCost(mg, atISO, id) : null;
    $('f-calc').textContent = fmtMoney(cost || 0);
  }
  $('f-avail').textContent = kind === 'purchase' ? '' : 'On hand at that time: ' + fmtGrams(onHandAt(S.txns, atISO, id));
}

// ---------- writing ----------
async function withLock(fn) {
  const lock = S.db.doc('locks/inventory');
  for (let i = 0; i < 16; i++) {
    try { const r = await lock.acquire({ holder: HOLDER, ttlMs: 1000 }); if (r.acquired) break; }
    catch { break; }
    await sleep(250);
  }
  return fn();
}
async function freshTxns() {
  const snapq = await S.db.collection('txns').get();
  return snapq.docs.map(d => cleanTx(d.id, d.data())).filter(Boolean);
}
function writeErr(e) {
  if (e?.code === 'quota_exceeded') return 'The database is full, so this could not be saved.';
  if (e?.code === 'inventory') return 'Not enough grams on hand for that. Your partner may have just recorded something, so check History.';
  if (e?.code === 'not_partner') return 'This account is not one of the two partners, so it cannot change the books.';
  if (e?.code === 'invalid_argument') return 'Your account can view these books but not change them.';
  return 'Could not save. Check your connection and try again.';
}

async function saveForm(kind, id) {
  const v = readForm(), err = $('f-err'), btn = $('f-save');
  err.textContent = '';
  const mg = parseGrams(v.grams);
  if (!mg) return err.textContent = 'Enter the grams, like 28 or 3.5.';
  let cents = 0, mills = 0;
  if (kind === 'purchase') { cents = parseCents(v.cost); if (cents == null) return err.textContent = 'Enter what the batch cost, like 120 or 89.50.'; }
  if (kind === 'sale') { mills = parseMills(v.ppg); if (mills == null) return err.textContent = 'Enter the price per gram, like 12 or 0.75.'; cents = saleCents(mg, mills); }
  const atD = v.at ? new Date(v.at) : null;
  if (!atD || isNaN(atD)) return err.textContent = 'Pick a date and time.';
  // left at the time the form opened: use the exact moment of saving
  let at = !id && v.at === S.sheet?.defaultAt ? new Date().toISOString() : atD.toISOString();
  btn.disabled = true; btn.textContent = 'Saving…';
  let newId = null;
  try {
    const run = async () => {
      const before = await freshTxns();
      const now = new Date().toISOString();
      let doc, after;
      if (id) {
        const old = before.find(t => t.id === id);
        if (!old) return 'This entry was changed on another phone. Close and try again.';
        if (v.at === localInput(old.at)) at = old.at; // time not changed: keep its exact seconds
        const prev = { mg: old.mg, cents: old.cents, mills: old.mills, at: old.at, note: old.note, label: old.label };
        doc = { ...old, mg, cents, mills, at, note: v.note.trim(), label: (v.label || '').trim(),
          edits: [...old.edits, { at: now, slot: mySlot(), by: S.uid || '', before: prev }] };
        delete doc.id;
        after = before.map(t => t.id === id ? { ...doc, id } : t);
      } else {
        doc = { type: kind, mg, cents, mills, at, note: v.note.trim(), label: (v.label || '').trim(), by: S.uid || '', slot: mySlot(),
          status: 'active', createdAt: now, edits: [] };
        after = [...before, { ...doc, id: 'new' }];
      }
      const c = check(before, after);
      if (!c.ok) {
        const have = onHandAt(before, at, id);
        return kind === 'purchase' ? 'That would leave earlier sales or usage without enough grams. Lower sales first, or keep more grams on this batch.'
          : `Only ${fmtGrams(have)} on hand at that time, so this would push inventory below zero.`;
      }
      const ref = id ? S.db.doc('txns/' + id) : S.db.collection('txns').doc();
      await ref.set(doc);
      if (!id) newId = ref.id;
      return null;
    };
    // a new purchase can only add grams, so it never has to wait for the lock
    const msg = kind === 'purchase' && !id ? await run() : await withLock(run);
    if (msg) { err.textContent = msg; btn.disabled = false; btn.textContent = id ? 'Save changes' : 'Try again'; buzz([20, 40, 20]); return; }
    const origin = btn.getBoundingClientRect();
    closeSheet(); buzz(15);
    if (kind === 'sale' && !id) burst(origin.left + origin.width / 2, origin.top);
    const label = id ? 'Changes saved' : kind === 'sale' ? `Sale recorded · ${fmtMoney(cents)}` : kind === 'purchase' ? 'Purchase added' : 'Usage recorded';
    toast(label, newId ? () => reverseTx(newId, 'Undone right after it was entered').then(m => toast(m || 'Entry undone')) : null);
  } catch (e) {
    err.textContent = writeErr(e); btn.disabled = false; btn.textContent = 'Try again';
  }
}

async function reverseTx(id, reason) {
  try {
    return await withLock(async () => {
      const before = await freshTxns(), old = before.find(x => x.id === id);
      if (!old || old.status === 'reversed') return 'This entry was already changed on another phone.';
      const after = before.map(x => x.id === id ? { ...x, status: 'reversed' } : x);
      if (!check(before, after).ok) return 'Some of these grams were already sold or used. Reverse those entries first, or edit this one instead.';
      const doc = { ...old, status: 'reversed', reversedAt: new Date().toISOString(), reversedBy: S.uid || '', reversedSlot: mySlot(), reverseReason: reason || '' };
      delete doc.id;
      await S.db.doc('txns/' + id).set(doc);
      return null;
    });
  } catch (e) { return writeErr(e); }
}

// ---------- detail, edit, reverse ----------
function openDetail(id, refresh) {
  const t = S.txns.find(x => x.id === id);
  if (!t) { if (refresh) closeSheet(); return; }
  if (refresh && S.sheet?.confirm) return; // keep a half-typed reversal
  const rev = t.status === 'reversed', per = S.r.per[t.id] || {};
  const rows = [['Type', TYPES[t.type]], ['Grams', fmtGrams(t.mg)]];
  if (t.type === 'purchase') {
    const b = S.r.batches.find(x => x.id === t.id);
    rows.push(['Total cost', fmtMoney(t.cents)], ['Cost per gram', fmtMills(costPerGramMills(t.cents, t.mg))], ['Batch', t.label || '—']);
    if (b) rows.push(['Still on hand', fmtGrams(b.leftMg)]);
  }
  if (t.type === 'sale') {
    rows.push(['Price per gram', fmtMills(t.mills)], ['Sale total', fmtMoney(t.cents)], ['Cost of these grams', per.cost != null ? fmtMoney(per.cost) : '—']);
    if (per.cost != null && !rev) rows.push(['Profit on this sale', fmtMoney(t.cents - per.cost)]);
  }
  if (t.type === 'usage') rows.push(['Cost of these grams', per.cost != null ? fmtMoney(per.cost) : '—']);
  rows.push(['Date and time', new Date(t.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })], ['Recorded by', partner(t.slot)]);
  if (t.note) rows.push([t.type === 'usage' ? 'Reason' : 'Notes', t.note]);
  if (rev) rows.push(['Reversed', `${t.reversedAt ? when(t.reversedAt) : ''} by ${partner(t.reversedSlot)}`], ...(t.reverseReason ? [['Why', t.reverseReason]] : []));
  const hist = t.edits.length ? `<h2>Edit history</h2><ul class="hist">${t.edits.map(e => {
    const b = e.before || {};
    const was = [b.mg != null && fmtGrams(b.mg), b.cents != null && t.type !== 'usage' && fmtMoney(b.cents), b.at && when(b.at)].filter(Boolean).join(', ');
    return `<li>${esc(e.at ? when(e.at) : '')}, ${esc(partner(e.slot))} changed it. Before: ${esc(was)}</li>`;
  }).join('')}</ul>` : '';
  const html = `<div class="kv">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>${hist}
    ${rev ? '<p class="hint">This entry is reversed. It stays in history but no longer counts.</p>' :
    `<div class="stack"><button class="btn white full" id="x-edit">Edit</button><button class="btn danger full" id="x-rev">Reverse</button></div><div id="x-confirm"></div>`}`;
  if (refresh && S.sheet?.kind === 'detail' && S.sheet.id === id) { $('sh-body').innerHTML = html; }
  else openSheet((rev ? 'Reversed ' : '') + TYPES[t.type].toLowerCase(), html, { kind: 'detail', id });
  if (!rev) {
    $('x-edit').addEventListener('click', () => openForm(t.type, t.id));
    $('x-rev').addEventListener('click', () => confirmReverse(t));
  }
}
function confirmReverse(t, reason = '') {
  $('x-rev').hidden = true; $('x-edit').hidden = true;
  $('x-confirm').innerHTML = `<p>Reverse this ${TYPES[t.type].toLowerCase()} of ${esc(fmtGrams(t.mg))}? It stays in history, crossed out, and inventory and profit update.</p>
    ${field('f-reason', 'Why (optional)', reason, { area: true, sm: true, max: 300 })}<p class="err" id="f-err"></p>
    <div class="stack"><button class="btn danger full" id="x-yes">Yes, reverse it</button><button class="btn full" id="x-no">Keep it</button></div>`;
  S.sheet = { kind: 'detail', id: t.id, confirm: true, values: { reason } }; snap();
  $('f-reason').addEventListener('input', e => { S.sheet.values.reason = e.target.value; snap(); });
  $('x-no').addEventListener('click', () => { S.sheet.confirm = false; openDetail(t.id, true); });
  $('x-yes').addEventListener('click', async () => {
    const btn = $('x-yes'); btn.disabled = true; btn.textContent = 'Reversing…';
    const msg = await reverseTx(t.id, $('f-reason').value.trim());
    if (msg) { $('f-err').textContent = msg; btn.disabled = false; btn.textContent = 'Yes, reverse it'; return; }
    S.sheet.confirm = false; buzz(15); toast('Entry reversed'); closeSheet();
  });
}

// ---------- history tools ----------
$('l-q').addEventListener('input', e => { S.q = e.target.value; renderLedger(); });
$('l-export').addEventListener('click', () => {
  const r = S.r, q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Type', 'Grams', 'Amount', 'Price per gram', 'Cost of grams', 'Batch', 'Notes', 'Recorded by', 'Status']];
  for (const t of sortTx(S.txns)) rows.push([new Date(t.at).toLocaleString('en-US'), TYPES[t.type], (t.mg / 1000).toFixed(3),
    t.type === 'usage' ? '' : (t.cents / 100).toFixed(2), t.type === 'sale' ? (t.mills / 1000).toFixed(3) : t.type === 'purchase' ? (costPerGramMills(t.cents, t.mg) / 1000).toFixed(3) : '',
    r.per[t.id]?.cost != null && t.type !== 'purchase' ? (r.per[t.id].cost / 100).toFixed(2) : '', t.label, t.note, partner(t.slot), t.status === 'reversed' ? 'Reversed' : 'Active']);
  const blob = new Blob([rows.map(row => row.map(q).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `mushroom-manager-${dayKey(new Date().toISOString())}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Exported ' + (rows.length - 1) + ' entries');
});

// ---------- partners ----------
function readSplit() {
  const s = $('p-pct').value.trim().replace('%', '');
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s) * 100);
  return bp >= 0 && bp <= 10000 ? bp : null;
}
function splitPreview() { const bp = readSplit(); $('p-pct2').value = bp == null ? '' : pctText(10000 - bp); if (bp != null) $('p-slider').value = Math.round(bp / 100); labels(); }
for (const id of ['p-n1', 'p-n2', 'p-pct']) $(id).addEventListener('input', () => { S.editingSettings = true; splitPreview(); snap(); });
$('p-slider').addEventListener('input', e => { S.editingSettings = true; $('p-pct').value = e.target.value; splitPreview(); });
$('p-presets').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (!b) return; $('p-pct').value = b.dataset.p; S.editingSettings = true; splitPreview(); buzz(6); });
$('p-save').addEventListener('click', async () => {
  const err = $('p-err'); err.textContent = '';
  const n1 = $('p-n1').value.trim(), n2 = $('p-n2').value.trim(), bp = readSplit();
  if (!n1 || !n2) return err.textContent = 'Give both partners a name.';
  if (bp == null) return err.textContent = 'Enter a share from 0 to 100.';
  if (!S.db) return err.textContent = 'Sign in to save.';
  const btn = $('p-save'); btn.disabled = true; btn.textContent = 'Saving…';
  try {
    await S.db.doc('biz/settings').set({ names: [n1, n2], splitBp: bp, updatedAt: new Date().toISOString(), updatedBy: S.uid || '' });
    S.editingSettings = false; toast('Saved'); buzz(12);
  } catch (e) { err.textContent = writeErr(e); }
  btn.disabled = false; btn.textContent = 'Save names and split';
});
$('p-who').addEventListener('click', async e => {
  const b = e.target.closest('[data-slot]'); if (!b || !S.db || !S.uid) return toast('Sign in first.');
  const slot = Number(b.dataset.slot);
  try { await S.db.doc('members/' + S.uid).set({ slot, at: new Date().toISOString() }); toast("You're set as " + partner(slot)); buzz(10); }
  catch (e2) { toast(writeErr(e2)); }
});

// ---------- clicks ----------
document.addEventListener('click', e => {
  const act = e.target.closest('.act');
  if (act && !reduced) {
    const rr = act.getBoundingClientRect(), s = Math.max(rr.width, rr.height), sp = document.createElement('span');
    sp.className = 'ripple'; sp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - rr.left - s / 2}px;top:${e.clientY - rr.top - s / 2}px`;
    act.appendChild(sp); setTimeout(() => sp.remove(), 650);
  }
  const o = e.target.closest('[data-open]'); if (o) { buzz(8); return openForm(o.dataset.open); }
  const t = e.target.closest('[data-tx]'); if (t) return openDetail(t.dataset.tx);
  const c = e.target.closest('#l-chips [data-f]'); if (c) { S.filter = c.dataset.f; buzz(5); renderLedger(); }
  const pb = e.target.closest('#d-period [data-p]');
  if (pb) { S.period = pb.dataset.p; try { localStorage.setItem('mm-period', S.period); } catch {} buzz(5); render(); }
});

// ---------- effects: drifting spores, and a burst on each sale ----------
function spores(canvas, opts) {
  if (reduced || !canvas.getContext) return null;
  const ctx = canvas.getContext('2d'); if (!ctx) return null; let w, h, dpr, parts = [], raf;
  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); w = canvas.clientWidth; h = canvas.clientHeight; canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); addEventListener('resize', size);
  const spawn = () => ({ x: Math.random() * w, y: h + Math.random() * h * .5, r: .6 + Math.random() * opts.r, vy: .15 + Math.random() * opts.v, vx: (Math.random() - .5) * .25, a: .15 + Math.random() * .5, ph: Math.random() * 6.28 });
  for (let i = 0; i < opts.n; i++) { const p = spawn(); p.y = Math.random() * h; parts.push(p); }
  const tick = () => {
    ctx.clearRect(0, 0, w, h);
    for (const p of parts) {
      p.y -= p.vy; p.ph += .02; p.x += p.vx + Math.sin(p.ph) * .2;
      if (p.y < -10) Object.assign(p, spawn());
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fillStyle = `rgba(201,245,210,${p.a})`; ctx.fill();
    }
    raf = requestAnimationFrame(tick);
  };
  const run = () => { cancelAnimationFrame(raf); if (document.visibilityState === 'visible') tick(); };
  document.addEventListener('visibilitychange', run); run();
}
spores($('spores'), { n: 34, r: 2.2, v: .5 });
spores($('bgfx'), { n: 26, r: 1.4, v: .25 });
function burst(x, y) {
  if (reduced) return;
  const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:50';
  document.body.appendChild(c); const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; const ctx = c.getContext('2d'); if (!ctx) { c.remove(); return; } ctx.scale(dpr, dpr);
  const cols = ['#ffffff', '#9be3ab', '#c9f5d2', '#f3dc8f'];
  const ps = Array.from({ length: 46 }, () => { const a = Math.random() * 6.283, s = 3 + Math.random() * 6; return { x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 4, r: 2 + Math.random() * 3, c: cols[Math.random() * 4 | 0], life: 1 }; });
  const tick = () => {
    ctx.clearRect(0, 0, innerWidth, innerHeight); let alive = false;
    for (const p of ps) { p.vy += .25; p.vx *= .98; p.x += p.vx; p.y += p.vy; p.life -= .018; if (p.life > 0) { alive = true; ctx.globalAlpha = p.life; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fillStyle = p.c; ctx.fill(); } }
    if (alive) requestAnimationFrame(tick); else c.remove();
  };
  tick();
}

// ---------- keep what's typed across a page update ----------
const hot = window.claude?.hot;
function snap() { hot?.snapshot?.(() => ({ view: S.view, filter: S.filter, sheet: S.sheet })); }
function start(d) {
  show(location.hash.slice(1) || d?.view || 'home');
  if (d?.filter) S.filter = d.filter;
  render();
  if (d?.sheet) S.pendingSheet = d.sheet;
}
hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
function restoreSheet() {
  const s = S.pendingSheet; if (!s || !S.ready) return; S.pendingSheet = null;
  if (s.kind === 'detail') { openDetail(s.id); if (s.confirm) { const t = S.txns.find(x => x.id === s.id); t && t.status !== 'reversed' && confirmReverse(t, s.values?.reason || ''); } }
  else if (TYPES[s.kind]) openForm(s.kind, s.id, s.values);
}

// ---------- connect to the shared books ----------
(async () => {
  banner('');
  if (window.mmConnect) {
    // hosted version: its own sign-in, then the same books API
    const c = await window.mmConnect();
    if (!c) return;
    S.db = c.db; S.uid = c.uid;
    return listen(c.db);
  }
  const signedOut = setTimeout(() => { if (!S.db) banner('Sign in to Claude to open your books.', true); }, 12000);
  const [db, user] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
  clearTimeout(signedOut);
  document.body.classList.remove('gated');
  if (!db) { banner('Sign in to Claude to open your books.', true); return; }
  S.db = db;
  try { S.uid = (await user?.id?.()) || null; } catch { S.uid = null; }
  listen(db);
})();
function listen(db) {
  let got = false;
  const slow = setTimeout(() => { if (!S.ready) { live('off'); banner("Can't reach your books yet. Check your connection; this will update by itself.", true); } }, 10000);
  db.collection('txns').onSnapshot(q => {
    S.txns = q.docs.map(d => cleanTx(d.id, d.data())).filter(Boolean);
    if (!q.metadata.fromCache && !got) { got = true; S.ready = true; clearTimeout(slow); live(navigator.onLine === false ? 'off' : 'on'); render(); restoreSheet(); return; }
    render();
  }, () => { clearTimeout(slow); live('off'); banner("Can't load your books right now. Reopen the page to try again.", true); });
  db.doc('biz/settings').onSnapshot(d => {
    const v = d.exists ? d.data() : null;
    if (v) {
      const names = Array.isArray(v.names) ? v.names.map(n => typeof n === 'string' && n.trim() ? n.slice(0, 40) : '') : [];
      S.settings = { names: [names[0] || 'Partner 1', names[1] || 'Partner 2'], splitBp: isInt(v.splitBp) && v.splitBp <= 10000 ? v.splitBp : 5000 };
    }
    render();
  }, () => {});
  db.collection('members').onSnapshot(q => {
    const m = {}; for (const d of q.docs) { const s = d.data()?.slot; if (s === 1 || s === 2) m[d.id] = s; }
    S.members = m; render();
  }, () => {});
}
}
