// Mushroom Manager, hosted version: sign-in and the shared books on Supabase.
// It gives app.js the same small books API that the Claude version uses.
{
const cfg = window.MM_CONFIG || {};
const $ = id => document.getElementById(id);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));

function fail(error) {
  const m = (error && (error.message || error.details)) || '';
  if (/NOT_ENOUGH_INVENTORY/.test(m)) return { code: 'inventory', message: m };
  if (error && (error.code === '42501' || /row-level security/i.test(m))) return { code: 'not_partner', message: m };
  return { code: 'unavailable', message: m };
}
const fromRow = r => ({
  type: r.type, mg: Number(r.mg), cents: Number(r.cents), mills: Number(r.mills), at: r.at, createdAt: r.created_at,
  note: r.note || '', label: r.label || '', by: r.by_user || '', slot: r.slot, status: r.status,
  reversedAt: r.reversed_at || '', reversedSlot: r.reversed_slot, reverseReason: r.reverse_reason || '', edits: r.edits || [],
});
const toRow = d => ({
  type: d.type, mg: d.mg, cents: d.cents || 0, mills: d.mills || 0, at: d.at, note: d.note || '', label: d.label || '',
  slot: d.slot || null, status: d.status === 'reversed' ? 'reversed' : 'active',
  reversed_at: d.reversedAt || null, reversed_by: d.reversedBy || null, reversed_slot: d.reversedSlot || null,
  reverse_reason: d.reverseReason || null, edits: Array.isArray(d.edits) ? d.edits : [],
});
const snapOf = (id, data) => ({ id, exists: !!data, data: () => data, metadata: { fromCache: false, hasPendingWrites: false } });
const query = docs => ({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } });

function makeDb(sb) {
  const subs = { txns: new Set(), settings: new Set(), members: new Set() };
  async function fetchTxns() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('txns').select('*').order('id').range(from, from + 999);
      if (error) throw fail(error);
      all.push(...data);
      if (data.length < 1000) break;
    }
    return query(all.map(r => snapOf(r.id, fromRow(r))));
  }
  async function fetchSettings() {
    const { data, error } = await sb.from('settings').select('*').eq('id', 1).maybeSingle();
    if (error) throw fail(error);
    return snapOf('settings', data ? { names: data.names, splitBp: data.split_bp } : null);
  }
  async function fetchMembers() {
    const { data, error } = await sb.from('members').select('user_id,slot');
    if (error) throw fail(error);
    return query(data.map(r => snapOf(r.user_id, { slot: r.slot })));
  }
  const fetchers = { txns: fetchTxns, settings: fetchSettings, members: fetchMembers };
  const timers = {};
  function refresh(which) {
    clearTimeout(timers[which]);
    timers[which] = setTimeout(async () => {
      if (!subs[which].size) return;
      try { const s = await fetchers[which](); subs[which].forEach(f => f.next(s)); } catch (e) { /* next change or wake retries */ }
    }, 120);
  }
  const refreshAll = () => Object.keys(subs).forEach(refresh);
  sb.channel('books')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'txns' }, () => refresh('txns'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, () => refresh('settings'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => refresh('members'))
    .subscribe();
  // phones drop live connections in the background, so catch up when it comes back
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshAll(); });
  addEventListener('online', refreshAll);
  addEventListener('focus', refreshAll);
  setInterval(() => { if (document.visibilityState === 'visible') refreshAll(); }, 30000);

  function listenTo(which, next, error) {
    const entry = { next, error };
    subs[which].add(entry);
    fetchers[which]().then(next, e => { error && error(e); });
    return () => subs[which].delete(entry);
  }
  function txnRef(id, isNew) {
    return {
      id, path: 'txns/' + id,
      async set(doc) {
        const row = toRow(doc);
        const res = isNew ? await sb.from('txns').insert({ id, ...row }) : await sb.from('txns').update(row).eq('id', id);
        if (res.error) throw fail(res.error);
        refresh('txns');
      },
    };
  }
  return {
    collection(path) {
      if (path === 'txns') return { doc: () => txnRef(uuid(), true), get: fetchTxns, onSnapshot: (n, e) => listenTo('txns', n, e) };
      if (path === 'members') return { get: fetchMembers, onSnapshot: (n, e) => listenTo('members', n, e) };
      throw new TypeError('unknown collection ' + path);
    },
    doc(path) {
      const [col, id] = path.split('/');
      if (col === 'txns') return txnRef(id, false);
      if (path === 'locks/inventory') return { acquire: async () => ({ acquired: true }) }; // the database checks inventory itself
      if (path === 'biz/settings') return {
        get: fetchSettings,
        onSnapshot: (n, e) => listenTo('settings', n, e),
        async set(d) {
          const { error } = await sb.from('settings').update({ names: d.names, split_bp: d.splitBp, updated_at: new Date().toISOString(), updated_by: d.updatedBy || null }).eq('id', 1);
          if (error) throw fail(error); refresh('settings');
        },
      };
      if (col === 'members') return {
        async set(d) {
          const { error } = await sb.from('members').update({ slot: d.slot }).eq('user_id', id);
          if (error) throw fail(error); refresh('members');
        },
      };
      throw new TypeError('unknown document ' + path);
    },
  };
}

// ---------- sign in ----------
const gate = $('gate');
function gateMsg(t, bad) { const m = $('g-msg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); }
function showGate(mode) {
  gate.hidden = false; document.body.classList.add('gated');
  $('g-title').textContent = mode === 'up' ? 'Create your account' : 'Sign in';
  $('g-go').textContent = mode === 'up' ? 'Create account' : 'Sign in';
  $('g-switch').textContent = mode === 'up' ? 'I already have an account' : 'New here? Create an account';
  $('g-pass').autocomplete = mode === 'up' ? 'new-password' : 'current-password';
  gate.dataset.mode = mode;
}

window.mmConnect = () => new Promise(resolve => {
  if (!cfg.url || !cfg.key || /YOUR_/.test(cfg.url + cfg.key) || !window.supabase) {
    showGate('in'); $('g-form').hidden = true;
    gateMsg(window.supabase ? 'This app is not connected to its database yet.' : "Can't load the sign-in. Check your connection and reload.", true);
    return resolve(null);
  }
  const sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true } });
  let done = false, entering = false;
  async function enter(session) {
    if (done || entering || !session) return;
    entering = true;
    try { await enterNow(session); } finally { entering = false; }
  }
  async function enterNow(session) {
    gateMsg('Opening your books…');
    const { data: ok, error } = await sb.rpc('join_business');
    if (error) { gateMsg("Can't reach the books right now. Check your connection and try again.", true); showGate('in'); return; }
    if (!ok) {
      showGate('in');
      gateMsg('This business already has its two partners, so this account can\'t open the books. Sign in with a partner account.', true);
      await sb.auth.signOut(); return;
    }
    done = true; gate.hidden = true; document.body.classList.remove('gated');
    $('me-email').textContent = session.user.email || '';
    resolve({ db: makeDb(sb), uid: session.user.id });
  }
  $('g-switch').addEventListener('click', () => { gateMsg(''); showGate(gate.dataset.mode === 'up' ? 'in' : 'up'); });
  $('g-form').addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('g-email').value.trim(), password = $('g-pass').value;
    if (!/^\S+@\S+\.\S+$/.test(email)) return gateMsg('Enter your email address.', true);
    if (password.length < 8) return gateMsg('Use a password of at least 8 characters.', true);
    const btn = $('g-go'); btn.disabled = true; gateMsg('');
    try {
      if (gate.dataset.mode === 'up') {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) gateMsg(error.message, true);
        else if (data.session) await enter(data.session);
        else { gateMsg('Check your email and tap the confirmation link. Then come back here and sign in.'); showGate('in'); }
      } else {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) gateMsg(/confirm/i.test(error.message) ? 'Confirm your email first: tap the link Supabase sent you, then sign in.' : 'That email and password don\'t match.', true);
        else await enter(data.session);
      }
    } catch { gateMsg("Can't reach the sign-in right now. Check your connection.", true); }
    btn.disabled = false;
  });
  $('signout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
  sb.auth.getSession().then(({ data }) => data.session ? enter(data.session) : showGate('in'));
  // run outside the auth callback: calling Supabase inside it can stall sign-in
  sb.auth.onAuthStateChange((ev, session) => { if (ev === 'SIGNED_IN') setTimeout(() => enter(session), 0); });
});
}
