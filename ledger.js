// Mushroom Manager: the books.
// Every amount is an integer: grams are stored as milligrams (mg),
// money as cents, and a price per gram as mills (thousandths of a dollar).
// Nothing is ever kept as a running total: inventory, costs and profits are
// recomputed from the whole ledger, in date order, every time it changes.

export const fmtMoney = c => {
  const n = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  return n.format((c || 0) / 100);
};
export const fmtGrams = mg => {
  const n = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
  return n.format((mg || 0) / 1000) + ' g';
};
export const fmtMills = m => {
  const d = m % 10 ? 3 : 2;
  return '$' + (m / 1000).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: 3 });
};

// "12.5" -> 12500 (units of 10^-places). Returns null when not a plain positive decimal.
export function parseFixed(s, places) {
  s = String(s ?? '').trim().replace(/[$,\s]/g, '');
  if (!new RegExp('^\\d*(\\.\\d{0,' + places + '})?$').test(s) || s === '' || s === '.') return null;
  const [a, b = ''] = s.split('.');
  const v = Number(a || 0) * 10 ** places + Number((b + '0'.repeat(places)).slice(0, places));
  return Number.isSafeInteger(v) ? v : null;
}
export const parseGrams = s => parseFixed(s, 3);   // -> mg
export const parseCents = s => parseFixed(s, 2);   // -> cents
export const parseMills = s => parseFixed(s, 3);   // -> mills

// round(a / b) for non-negative BigInts, halves rounding up
const divRound = (a, b) => (2n * a + b) / (2n * b);

// Sale total in cents for mg grams at m mills per gram.
// mg/1000 g * m/1000 $ = mg*m/1e6 $ = mg*m/1e4 cents
export const saleCents = (mg, mills) => Number(divRound(BigInt(mg) * BigInt(mills), 10000n));

// Cost per gram, in mills, for display.
export const costPerGramMills = (cents, mg) => mg > 0 ? Number(divRound(BigInt(cents) * 10000n, BigInt(mg))) : 0;

export function sortTx(list) {
  const c = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  return [...list].sort((a, b) => c(a.at, b.at) || c(a.createdAt || '', b.createdAt || '') || c(a.id, b.id));
}

// Replays the active ledger in date order. Sales and usage draw from the
// oldest batch first (FIFO), so every gram carries the cost it was bought at.
export function replay(txns, splitBp = 5000) {
  const list = sortTx(txns.filter(t => t.status !== 'reversed'));
  const batches = [];
  const per = {};
  let onHand = 0, purchasedMg = 0, purchasedCents = 0, soldMg = 0, revenue = 0,
    usedMg = 0, costSold = 0, costUsed = 0, shortMg = 0;
  const problems = [];
  for (const t of list) {
    if (t.type === 'purchase') {
      batches.push({ id: t.id, label: t.label, at: t.at, mg: t.mg, cents: t.cents, taken: 0, costTaken: 0 });
      onHand += t.mg; purchasedMg += t.mg; purchasedCents += t.cents;
      per[t.id] = { balance: onHand };
      continue;
    }
    let need = t.mg, cost = 0;
    for (const b of batches) {
      if (!need) break;
      const avail = b.mg - b.taken;
      if (avail <= 0) continue;
      const take = Math.min(avail, need);
      b.taken += take;
      // cost of everything taken from this batch so far, so a fully used
      // batch always adds up to exactly what was paid for it
      const sofar = b.taken === b.mg ? b.cents : Number(divRound(BigInt(b.cents) * BigInt(b.taken), BigInt(b.mg)));
      cost += sofar - b.costTaken;
      b.costTaken = sofar;
      need -= take;
    }
    if (need > 0) { problems.push({ id: t.id, shortMg: need }); shortMg += need; }
    onHand -= t.mg;
    if (t.type === 'sale') { soldMg += t.mg; revenue += t.cents; costSold += cost; }
    else { usedMg += t.mg; costUsed += cost; }
    per[t.id] = { balance: onHand, cost };
  }
  const gross = revenue - costSold - costUsed;
  const p1 = gross >= 0
    ? Number(divRound(BigInt(gross) * BigInt(splitBp), 10000n))
    : -Number(divRound(BigInt(-gross) * BigInt(splitBp), 10000n));
  const remainingValue = batches.reduce((s, b) => s + (b.cents - b.costTaken), 0);
  for (const b of batches) b.leftMg = b.mg - b.taken;
  return {
    onHand, purchasedMg, purchasedCents, soldMg, revenue, usedMg, costSold, costUsed,
    gross, p1, p2: gross - p1, remainingValue, batches, problems, shortMg, per,
  };
}

// Grams on hand just before a given moment (for "only X g on hand then").
export function onHandAt(txns, at, excludeId) {
  const r = replay(txns.filter(t => t.id !== excludeId && t.at <= at));
  return r.onHand;
}

// Would this change leave the books consistent? A change is allowed when it
// does not make any sale or usage draw more grams than were on hand.
export function check(before, after) {
  const a = replay(before), b = replay(after);
  return { ok: b.shortMg === 0 || b.shortMg <= a.shortMg, result: b };
}

// ---------- insights ----------
const pad2 = n => String(n).padStart(2, '0');
// Local calendar day of an ISO time, like "2026-12-31".
export const dayKey = iso => { const d = new Date(iso); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
// Start of the local day `daysBack` days before now, as an ISO time.
export const daysAgoISO = (daysBack, now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack).toISOString();

// Revenue, cost and profit for active entries on or after `fromISO` (all time when null).
// Costs come from the full replay `r`, so a period's numbers add up to the all-time ones.
export function periodStats(txns, r, fromISO) {
  let revenue = 0, costSold = 0, costUsed = 0, soldMg = 0, usedMg = 0, boughtMg = 0, spent = 0, sales = 0;
  for (const t of txns) {
    if (t.status === 'reversed' || (fromISO && t.at < fromISO)) continue;
    const cost = r.per[t.id]?.cost || 0;
    if (t.type === 'sale') { revenue += t.cents; costSold += cost; soldMg += t.mg; sales++; }
    else if (t.type === 'usage') { costUsed += cost; usedMg += t.mg; }
    else { boughtMg += t.mg; spent += t.cents; }
  }
  const gross = revenue - costSold - costUsed;
  return {
    revenue, costSold, costUsed, gross, soldMg, usedMg, boughtMg, spent, sales,
    marginBp: revenue > 0 ? Math.round(gross * 10000 / revenue) : null,
    avgMills: soldMg > 0 ? Number(divRound(BigInt(revenue) * 10000n, BigInt(soldMg))) : null,
    avgSaleCents: sales ? Math.round(revenue / sales) : null,
  };
}

// One point per local day from `fromISO` to today: revenue and gross profit that day.
export function dailySeries(txns, r, days, now = new Date()) {
  const out = [], idx = {};
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(daysAgoISO(i, now));
    idx[k] = out.length; out.push({ day: k, revenue: 0, profit: 0, soldMg: 0 });
  }
  for (const t of txns) {
    if (t.status === 'reversed' || t.type === 'purchase') continue;
    const p = out[idx[dayKey(t.at)]];
    if (!p) continue;
    const cost = r.per[t.id]?.cost || 0;
    if (t.type === 'sale') { p.revenue += t.cents; p.profit += t.cents - cost; p.soldMg += t.mg; }
    else p.profit -= cost;
  }
  return out;
}

// Grams on hand after every active entry, oldest first.
export function inventorySeries(txns) {
  let bal = 0;
  return sortTx(txns.filter(t => t.status !== 'reversed')).map(t => {
    bal += t.type === 'purchase' ? t.mg : -t.mg;
    return { at: t.at, mg: bal };
  });
}

// How many days the stock on hand lasts at the last 30 days' pace of sales and usage.
export function daysOfStock(txns, onHand, now = new Date()) {
  const from = daysAgoISO(29, now);
  let out = 0;
  for (const t of txns) if (t.status !== 'reversed' && t.type !== 'purchase' && t.at >= from) out += t.mg;
  if (!out || onHand <= 0) return null;
  return Math.round(onHand / (out / 30));
}
