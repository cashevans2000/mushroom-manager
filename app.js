import { fmtMoney, fmtGrams, fmtMills, parseGrams, parseCents, parseMills, saleCents,
  costPerGramMills, replay, check, onHandAt, sortTx } from './ledger.js';

{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TYPES = { purchase: 'Purchase', sale: 'Sale', usage: 'Usage' };
const ICON = {
  sale: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3v18M17 7.5c0-2-2.2-3-5-3s-5 1.2-5 3.3c0 4.7 10 2.5 10 7.4 0 2.2-2.3 3.3-5 3.3s-5.2-1.2-5.2-3.3"/></svg>',
  purchase: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  usage: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h14"/></svg>',
};

// ---------- state ----------
const S = {
  db: null, user: null, uid: null, ready: false, txns: [], settings: { names: ['Partner 1', 'Partner 2'], splitBp: 5000 },
  members: {}, r: replay([]), filter: 'all', view: 'home', sheet: null, writable: true,
};
const HOLDER = 'tab-' + Math.random().toString(36).slice(2);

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
const dayOf = iso => new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const localInput = iso => { const d = iso ? new Date(iso) : new Date(); const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const pctText = bp => (bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const gramsIn = mg => String(+(mg / 1000).toFixed(3));
const moneyIn = c => (c / 100).toFixed(2);
const millsIn = m => String(+(m / 1000).toFixed(3));
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
function banner(msg, bad) { const b = $('banner'); b.textContent = msg || ''; b.classList.toggle('on', !!msg); b.classList.toggle('bad', !!bad); }
function setMoney(el, c) { el.textContent = fmtMoney(c); el.classList.toggle('pos', c > 0); el.classList.toggle('neg', c < 0); }

function txTitle(t) {
  if (t.type === 'purchase') return 'Bought ' + fmtGrams(t.mg);
  if (t.type === 'sale') return 'Sold ' + fmtGrams(t.mg);
  return 'Used ' + fmtGrams(t.mg);
}
function txRow(t) {
  const rev = t.status === 'reversed';
  const amount = t.type === 'usage' ? (S.r.per[t.id]?.cost != null ? fmtMoney(S.r.per[t.id].cost) + ' cost' : '') :
    (t.type === 'sale' ? '+' : '−') + fmtMoney(t.cents);
  const sub = [partner(t.slot), when(t.at), t.label || t.note].filter(Boolean).join(' · ');
  const short = S.r.problems.some(p => p.id === t.id);
  return `<button class="tx${rev ? ' rev' : ''}" data-tx="${esc(t.id)}">
    <span class="ic ${t.type}">${ICON[t.type]}</span>
    <span class="mid"><span class="ttl">${esc(txTitle(t))}${rev ? '<span class="tag">Reversed</span>' : ''}${t.edits.length ? '<span class="tag">Edited</span>' : ''}${short ? '<span class="tag red">Short</span>' : ''}</span>
    <span class="meta">${esc(sub)}</span></span>
    <span class="r"><b>${esc(amount)}</b><span>${esc(TYPES[t.type])}</span></span></button>`;
}
function payoutHTML() {
  const r = S.r, bp = S.settings.splitBp, [n1, n2] = S.settings.names;
  return `<div class="split"><i style="width:${bp / 100}%"></i><i style="width:${100 - bp / 100}%"></i></div>
    <div class="row"><span><span class="nm">${esc(n1)}</span><span class="pc">${pctText(bp)}%</span></span><span class="amt ${r.p1 < 0 ? 'neg' : ''}">${fmtMoney(r.p1)}</span></div>
    <div class="row"><span><span class="nm">${esc(n2)}</span><span class="pc">${pctText(10000 - bp)}%</span></span><span class="amt ${r.p2 < 0 ? 'neg' : ''}">${fmtMoney(r.p2)}</span></div>
    <div class="math"><div><span>Sales revenue</span><span>${fmtMoney(r.revenue)}</span></div>
    <div><span>Cost of mushrooms sold</span><span>−${fmtMoney(r.costSold)}</span></div>
    <div><span>Cost of mushrooms used</span><span>−${fmtMoney(r.costUsed)}</span></div>
    <div class="tot"><span>Gross profit</span><span>${fmtMoney(r.gross)}</span></div></div>`;
}

// ---------- render ----------
function render() {
  const r = S.r = replay(S.txns, S.settings.splitBp);
  const big = $('d-onhand');
  big.firstChild.textContent = (r.onHand / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
  $('d-onhand-sub').textContent = r.purchasedMg ? `Worth ${fmtMoney(r.remainingValue)} at cost · ${r.batches.filter(b => b.leftMg > 0).length} batch${r.batches.filter(b => b.leftMg > 0).length === 1 ? '' : 'es'} open` : 'Add your first purchase to start tracking';
  setMoney($('d-rev'), r.revenue); $('d-rev').classList.remove('pos');
  setMoney($('d-gross'), r.gross);
  $('d-left').textContent = fmtGrams(r.onHand);
  $('d-bought').textContent = fmtGrams(r.purchasedMg);
  $('d-sold').textContent = fmtGrams(r.soldMg);
  $('d-used').textContent = fmtGrams(r.usedMg);
  $('d-payout').innerHTML = payoutHTML();
  $('p-payout').innerHTML = payoutHTML();
  const recent = sortTx(S.txns).reverse().slice(0, 5);
  $('d-recent').innerHTML = recent.length ? recent.map(txRow).join('') : `<div class="empty">${S.ready ? 'No entries yet. Record a purchase to get started.' : 'Loading your books…'}</div>`;

  $('s-onhand').textContent = fmtGrams(r.onHand);
  $('s-value').textContent = fmtMoney(r.remainingValue);
  $('s-spent').textContent = fmtMoney(r.purchasedCents);
  $('s-batches').innerHTML = r.batches.length ? [...r.batches].reverse().map((b, i) => {
    const pct = b.mg ? Math.round(b.leftMg / b.mg * 100) : 0;
    return `<button class="tx card batch" data-tx="${esc(b.id)}" style="display:block">
      <div class="hd"><b>${esc(b.label || 'Batch ' + (r.batches.length - i))}</b><span>${esc(when(b.at))}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="facts"><div><span>Left</span><b>${fmtGrams(b.leftMg)}</b></div><div><span>Bought</span><b>${fmtGrams(b.mg)}</b></div><div><span>Cost per g</span><b>${fmtMills(costPerGramMills(b.cents, b.mg))}</b></div></div>
    </button>`;
  }).join('') : '<div class="empty">No batches yet.</div>';

  const list = sortTx(S.txns.filter(t => S.filter === 'all' || t.type === S.filter)).reverse();
  let last = '', html = '';
  for (const t of list) { const d = dayOf(t.at); if (d !== last) { html += `<div class="day">${esc(d)}</div>`; last = d; } html += txRow(t); }
  $('l-list').innerHTML = `<div class="list">${html || `<div class="empty">${S.ready ? 'Nothing here yet.' : 'Loading…'}</div>`}</div>`;
  for (const c of document.querySelectorAll('#l-chips .chip')) c.setAttribute('aria-pressed', String(c.dataset.f === S.filter));

  // partners
  const [n1, n2] = S.settings.names;
  $('p-who').innerHTML = [1, 2].map(s => `<button data-slot="${s}" aria-pressed="${mySlot() === s}">${esc(s === 1 ? n1 : n2)}</button>`).join('');
  if (!S.editingSettings) {
    $('p-n1').value = n1; $('p-n2').value = n2; $('p-pct').value = pctText(S.settings.splitBp); $('p-pct2').value = pctText(10000 - S.settings.splitBp);
  }
  $('p-l1').textContent = (($('p-n1').value || 'Partner 1').trim()) + "'s share";
  $('p-l2').textContent = (($('p-n2').value || 'Partner 2').trim()) + "'s share";

  if (S.r.shortMg > 0) banner(`Heads up: ${fmtGrams(S.r.shortMg)} more was sold or used than was on hand. Check the entries marked Short in History.`, true);
  else if (S.ready && S.uid && !mySlot()) banner('Tell the app which partner you are on the Partners tab, so your entries carry your name.');
  else if (S.ready) banner('');
  if (S.sheet?.kind === 'detail') openDetail(S.sheet.id, true);
}

// ---------- views ----------
function show(view) {
  if (!['home', 'stock', 'ledger', 'partners'].includes(view)) view = 'home';
  S.view = view;
  for (const s of document.querySelectorAll('section[data-view]')) s.classList.toggle('on', s.dataset.view === view);
  for (const a of document.querySelectorAll('nav.tabs a')) { if (a.dataset.tab === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  scrollTo(0, 0);
}
addEventListener('hashchange', () => show(location.hash.slice(1)));

// ---------- sheets ----------
const sheet = $('sheet');
function openSheet(title, html, state) {
  $('sh-title').textContent = title; $('sh-body').innerHTML = html; sheet.classList.add('on');
  document.body.style.overflow = 'hidden'; S.sheet = state; snap();
}
function closeSheet() { sheet.classList.remove('on'); document.body.style.overflow = ''; S.sheet = null; snap(); }
$('sh-close').addEventListener('click', closeSheet);
addEventListener('keydown', e => { if (e.key === 'Escape' && S.sheet) closeSheet(); });

function field(id, label, value, opts = {}) {
  const tag = opts.area ? `<textarea id="${id}" rows="2" maxlength="${opts.max || 300}" placeholder="${esc(opts.ph || '')}">${esc(value)}</textarea>`
    : `<input id="${id}" value="${esc(value)}" ${opts.type ? `type="${opts.type}"` : 'inputmode="decimal"'} autocomplete="off" ${opts.ph ? `placeholder="${esc(opts.ph)}"` : ''} ${opts.max ? `maxlength="${opts.max}"` : ''}>`;
  return `<label class="f"><span>${label}</span><div class="inp${opts.sm ? ' sm' : ''}">${opts.pre ? `<em>${opts.pre}</em>` : ''}${tag}${opts.post ? `<em>${opts.post}</em>` : ''}</div></label>`;
}

function openForm(kind, id, values) {
  if (!S.db) { toast('Sign in to Claude to record entries.'); return; }
  const t = id ? S.txns.find(x => x.id === id) : null;
  const v = values || (t ? {
    grams: gramsIn(t.mg), cost: moneyIn(t.cents), ppg: millsIn(t.mills || (t.mg ? Math.round(t.cents * 10000 / t.mg) : 0)),
    label: t.label, note: t.note, at: localInput(t.at),
  } : { grams: '', cost: '', ppg: lastPrice(), label: '', note: '', at: localInput() });
  let html = '';
  if (kind === 'purchase') {
    html = field('f-grams', 'Grams purchased', v.grams, { post: 'g', ph: '0' }) + field('f-cost', 'Total cost', v.cost, { pre: '$', ph: '0.00' })
      + `<div class="calc"><span>Cost per gram</span><b id="f-calc">$0.00</b></div>`
      + field('f-label', 'Batch name (optional)', v.label, { type: 'text', sm: true, max: 60, ph: 'Batch ' + (S.r.batches.length + 1) });
  } else if (kind === 'sale') {
    html = field('f-grams', 'Grams sold', v.grams, { post: 'g', ph: '0' }) + field('f-ppg', 'Price per gram', v.ppg, { pre: '$', ph: '0.00' })
      + `<div class="calc"><span>Sale total</span><b id="f-calc">$0.00</b></div>`;
  } else {
    html = field('f-grams', 'Grams used', v.grams, { post: 'g', ph: '0' });
  }
  html += `<p class="hint" id="f-avail"></p>`;
  html += field('f-at', 'Date and time', v.at, { type: 'datetime-local', sm: true });
  html += field('f-note', kind === 'usage' ? 'Reason (optional)' : kind === 'sale' ? 'Customer or notes (optional)' : 'Notes (optional)', v.note, { area: true, sm: true, ph: kind === 'usage' ? 'Samples, testing, display…' : '' });
  html += `<p class="err" id="f-err"></p><button class="btn white full" id="f-save">${id ? 'Save changes' : kind === 'sale' ? 'Record sale' : kind === 'purchase' ? 'Add purchase' : 'Record usage'}</button>`;
  openSheet((id ? 'Edit ' : kind === 'purchase' ? 'Add ' : 'Record ') + TYPES[kind].toLowerCase(), html, { kind, id, values: v, defaultAt: id ? null : (values?.defaultAt ?? v.at) });
  S.sheet.values.defaultAt = S.sheet.defaultAt;
  const upd = () => { liveCalc(kind, id); S.sheet.values = { ...readForm(), defaultAt: S.sheet.defaultAt }; snap(); };
  $('sh-body').querySelectorAll('input,textarea').forEach(el => el.addEventListener('input', upd));
  $('f-save').addEventListener('click', () => saveForm(kind, id));
  liveCalc(kind, id);
  if (!values) setTimeout(() => $('f-grams')?.focus({ preventScroll: true }), 60);
}
function readForm() {
  const g = i => $(i)?.value ?? '';
  return { grams: g('f-grams'), cost: g('f-cost'), ppg: g('f-ppg'), label: g('f-label'), note: g('f-note'), at: g('f-at') };
}
function lastPrice() {
  const s = sortTx(S.txns.filter(t => t.type === 'sale' && t.status === 'active' && t.mills)).pop();
  return s ? millsIn(s.mills) : '';
}
function liveCalc(kind, id) {
  const v = readForm(), mg = parseGrams(v.grams);
  if (kind === 'purchase') {
    const c = parseCents(v.cost);
    $('f-calc').textContent = mg && c != null ? fmtMills(costPerGramMills(c, mg)) + ' / g' : '$0.00 / g';
  } else if (kind === 'sale') {
    const m = parseMills(v.ppg);
    $('f-calc').textContent = fmtMoney(mg && m != null ? saleCents(mg, m) : 0);
  }
  const at = v.at ? new Date(v.at) : null;
  if (kind !== 'purchase' && at && !isNaN(at)) {
    $('f-avail').textContent = 'On hand at that time: ' + fmtGrams(onHandAt(S.txns, at.toISOString(), id));
  } else $('f-avail').textContent = kind === 'purchase' ? '' : '';
}

// ---------- writing, with a short lock so two phones can't oversell ----------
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
  if (e?.code === 'invalid_argument') { S.writable = false; return 'Your account can view these books but not change them. Ask your partner to give you Editor access.'; }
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
      return null;
    };
    // a new purchase can only add grams, so it never has to wait for the lock
    const msg = kind === 'purchase' && !id ? await run() : await withLock(run);
    if (msg) { err.textContent = msg; btn.disabled = false; btn.textContent = id ? 'Save changes' : 'Try again'; return; }
    closeSheet();
    toast(id ? 'Changes saved' : kind === 'sale' ? 'Sale recorded' : kind === 'purchase' ? 'Purchase added' : 'Usage recorded');
  } catch (e) {
    err.textContent = writeErr(e); btn.disabled = false; btn.textContent = 'Try again';
  }
}

// ---------- detail, edit, reverse ----------
function openDetail(id, refresh) {
  const t = S.txns.find(x => x.id === id);
  if (!t) { if (refresh) closeSheet(); return; }
  if (refresh && S.sheet?.confirm) return; // keep a half-typed reversal
  const rev = t.status === 'reversed', per = S.r.per[t.id] || {};
  const rows = [['Type', TYPES[t.type]], ['Grams', fmtGrams(t.mg)]];
  if (t.type === 'purchase') rows.push(['Total cost', fmtMoney(t.cents)], ['Cost per gram', fmtMills(costPerGramMills(t.cents, t.mg))], ['Batch', t.label || '—']);
  if (t.type === 'sale') rows.push(['Price per gram', fmtMills(t.mills)], ['Sale total', fmtMoney(t.cents)], ['Cost of these grams', per.cost != null ? fmtMoney(per.cost) : '—']);
  if (t.type === 'usage') rows.push(['Cost of these grams', per.cost != null ? fmtMoney(per.cost) : '—']);
  rows.push(['Date and time', new Date(t.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })], ['Recorded by', partner(t.slot)]);
  if (t.note) rows.push([t.type === 'usage' ? 'Reason' : 'Notes', t.note]);
  if (rev) rows.push(['Reversed', `${when(t.reversedAt)} by ${partner(t.reversedSlot)}`], ...(t.reverseReason ? [['Why', t.reverseReason]] : []));
  const hist = t.edits.length ? `<h2 style="font-size:17px">Edit history</h2><ul class="hist">${t.edits.map(e => {
    const b = e.before || {};
    const was = [b.mg != null && fmtGrams(b.mg), b.cents != null && t.type !== 'usage' && fmtMoney(b.cents), b.at && when(b.at)].filter(Boolean).join(', ');
    return `<li>${esc(when(e.at))}, ${esc(partner(e.slot))} changed it. Before: ${esc(was)}</li>`;
  }).join('')}</ul>` : '';
  const html = `<div class="kv">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>${hist}
    ${rev ? '<p class="hint" style="margin:0">This entry is reversed. It stays in history but no longer counts.</p>' :
    `<div class="stack"><button class="btn white full" id="x-edit">Edit</button><button class="btn danger full" id="x-rev">Reverse</button></div><div id="x-confirm"></div>`}`;
  openSheet((rev ? 'Reversed ' : '') + TYPES[t.type].toLowerCase(), html, { kind: 'detail', id });
  if (!rev) {
    $('x-edit').addEventListener('click', () => openForm(t.type, t.id));
    $('x-rev').addEventListener('click', () => confirmReverse(t));
  }
}
function confirmReverse(t, reason = '') {
  $('x-rev').hidden = true; $('x-edit').hidden = true;
  $('x-confirm').innerHTML = `<p style="margin:0 0 12px">Reverse this ${TYPES[t.type].toLowerCase()} of ${esc(fmtGrams(t.mg))}? It stays in history, crossed out, and inventory and profit update.</p>
    ${field('f-reason', 'Why (optional)', reason, { area: true, sm: true, max: 300 })}<p class="err" id="f-err"></p>
    <div class="stack"><button class="btn danger full" id="x-yes">Yes, reverse it</button><button class="btn full" id="x-no">Keep it</button></div>`;
  S.sheet = { kind: 'detail', id: t.id, confirm: true, values: { reason } }; snap();
  $('f-reason').addEventListener('input', e => { S.sheet.values.reason = e.target.value; snap(); });
  $('x-no').addEventListener('click', () => { S.sheet.confirm = false; openDetail(t.id); });
  $('x-yes').addEventListener('click', async () => {
    const btn = $('x-yes'); btn.disabled = true; btn.textContent = 'Reversing…';
    try {
      const msg = await withLock(async () => {
        const before = await freshTxns(), old = before.find(x => x.id === t.id);
        if (!old || old.status === 'reversed') return 'This entry was already changed on another phone.';
        const after = before.map(x => x.id === t.id ? { ...x, status: 'reversed' } : x);
        if (!check(before, after).ok) return 'Some of these grams were already sold or used. Reverse those entries first, or edit this one instead.';
        const doc = { ...old, status: 'reversed', reversedAt: new Date().toISOString(), reversedBy: S.uid || '', reversedSlot: mySlot(), reverseReason: $('f-reason').value.trim() };
        delete doc.id;
        await S.db.doc('txns/' + t.id).set(doc);
        return null;
      });
      if (msg) { $('f-err').textContent = msg; btn.disabled = false; btn.textContent = 'Yes, reverse it'; return; }
      S.sheet.confirm = false; toast('Entry reversed'); closeSheet();
    } catch (e) { $('f-err').textContent = writeErr(e); btn.disabled = false; btn.textContent = 'Yes, reverse it'; }
  });
}

// ---------- partners ----------
function readSplit() {
  const s = $('p-pct').value.trim().replace('%', '');
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s) * 100);
  return bp >= 0 && bp <= 10000 ? bp : null;
}
function splitPreview() {
  const bp = readSplit(); $('p-pct2').value = bp == null ? '' : pctText(10000 - bp);
  $('p-l1').textContent = (($('p-n1').value || 'Partner 1').trim()) + "'s share";
  $('p-l2').textContent = (($('p-n2').value || 'Partner 2').trim()) + "'s share";
}
for (const id of ['p-n1', 'p-n2', 'p-pct']) {
  $(id).addEventListener('input', () => { S.editingSettings = true; splitPreview(); snap(); });
}
$('p-presets').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (!b) return; $('p-pct').value = b.dataset.p; S.editingSettings = true; splitPreview(); });
$('p-save').addEventListener('click', async () => {
  const err = $('p-err'); err.textContent = '';
  const n1 = $('p-n1').value.trim(), n2 = $('p-n2').value.trim(), bp = readSplit();
  if (!n1 || !n2) return err.textContent = 'Give both partners a name.';
  if (bp == null) return err.textContent = 'Enter a share from 0 to 100.';
  if (!S.db) return err.textContent = 'Sign in to Claude to save.';
  const btn = $('p-save'); btn.disabled = true; btn.textContent = 'Saving…';
  try {
    await S.db.doc('biz/settings').set({ names: [n1, n2], splitBp: bp, updatedAt: new Date().toISOString(), updatedBy: S.uid || '' });
    S.editingSettings = false; toast('Saved');
  } catch (e) { err.textContent = writeErr(e); }
  btn.disabled = false; btn.textContent = 'Save names and split';
});
$('p-who').addEventListener('click', async e => {
  const b = e.target.closest('[data-slot]'); if (!b || !S.db || !S.uid) return toast('Sign in to Claude first.');
  const slot = Number(b.dataset.slot);
  try { await S.db.doc('members/' + S.uid).set({ slot, at: new Date().toISOString() }); toast("You're set as " + partner(slot)); }
  catch (e2) { toast(writeErr(e2)); }
});

// ---------- clicks ----------
document.addEventListener('click', e => {
  const o = e.target.closest('[data-open]'); if (o) return openForm(o.dataset.open);
  const t = e.target.closest('[data-tx]'); if (t) return openDetail(t.dataset.tx);
  const c = e.target.closest('#l-chips [data-f]'); if (c) { S.filter = c.dataset.f; render(); }
});

// ---------- keep what's typed across a page update ----------
const hot = window.claude?.hot;
function snap() { hot?.snapshot?.(() => ({ view: S.view, filter: S.filter, sheet: S.sheet })); }
function start(d) {
  show(location.hash.slice(1) || d?.view || 'home');
  if (d?.filter) S.filter = d.filter;
  render();
  const s = d?.sheet;
  if (s) S.pendingSheet = s;
}
hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
function restoreSheet() {
  const s = S.pendingSheet; if (!s || !S.ready) return; S.pendingSheet = null;
  if (s.kind === 'detail') { openDetail(s.id); if (s.confirm) { const t = S.txns.find(x => x.id === s.id); t && t.status !== 'reversed' && confirmReverse(t, s.values?.reason || ''); } }
  else if (TYPES[s.kind]) openForm(s.kind, s.id, s.values);
}

// ---------- connect to the shared books ----------
(async () => {
  banner('Connecting to your books…');
  if (window.mmConnect) {
    // hosted version: its own sign-in, then the same books API
    const c = await window.mmConnect();
    if (!c) return;
    S.db = c.db; S.uid = c.uid; S.writable = true;
    return listen(c.db);
  }
  const signedOut = setTimeout(() => { if (!S.db) banner('Sign in to Claude to open your books. Your partner signs in with their own account.', true); }, 12000);
  const [db, user] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
  clearTimeout(signedOut);
  if (!db) { banner('Sign in to Claude to open your books. Your partner signs in with their own account.', true); return; }
  S.db = db; S.user = user;
  try { S.uid = (await user?.id?.()) || null; } catch { S.uid = null; }
  try { if (user && (await user.can?.('data.write')) === false) { S.writable = false; } } catch {}
  listen(db);
  if (!S.writable) toast('You can view these books. Ask your partner for Editor access to record entries.');
})();
function listen(db) {
  let got = { t: false, s: false };
  const slow = setTimeout(() => { if (!S.ready) banner("Can't reach your books yet. Check your connection; this will update by itself.", true); }, 10000);
  const settle = () => { if (got.t && !S.ready) { S.ready = true; clearTimeout(slow); render(); restoreSheet(); } };
  db.collection('txns').onSnapshot(q => {
    S.txns = q.docs.map(d => cleanTx(d.id, d.data())).filter(Boolean);
    if (!q.metadata.fromCache) got.t = true;
    render(); settle();
  }, e => { clearTimeout(slow); banner(e.code === 'revoked' ? 'This page lost its connection to your books. Reopen it to reconnect.' : "Can't load your books right now. Reopen the page to try again.", true); });
  db.doc('biz/settings').onSnapshot(d => {
    const v = d.exists ? d.data() : null;
    if (v) {
      const names = Array.isArray(v.names) ? v.names.map(n => typeof n === 'string' && n.trim() ? n.slice(0, 40) : '') : [];
      S.settings = { names: [names[0] || 'Partner 1', names[1] || 'Partner 2'], splitBp: isInt(v.splitBp) && v.splitBp <= 10000 ? v.splitBp : 5000 };
    }
    got.s = true; render();
  }, () => {});
  db.collection('members').onSnapshot(q => {
    const m = {}; for (const d of q.docs) { const s = d.data()?.slot; if (s === 1 || s === 2) m[d.id] = s; }
    S.members = m; render();
  }, () => {});
}
}
