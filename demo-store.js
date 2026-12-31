// Sample data for previewing the design. Nothing here is real or saved.
{
const days = n => new Date(Date.now() - n * 86400000).toISOString();
const rows = [
  ['p1','purchase',28,112000,14000,0,'Lion\'s mane'],['s1','sale',26,3500,4200,12000,''],['s2','sale',24,7000,8400,12000,''],
  ['p2','purchase',20,56000,8400,0,'Oyster mix'],['s3','sale',18,14000,16800,12000,''],['u1','usage',15,2000,0,0,''],
  ['s4','sale',12,7000,9100,13000,''],['s5','sale',9,3500,4550,13000,''],['s6','sale',6,14000,18200,13000,''],
  ['s7','sale',4,7000,9100,13000,''],['s8','sale',2,10500,13650,13000,''],['s9','sale',1,3500,4550,13000,''],['s10','sale',0,7000,9100,13000,'']];
const docs = rows.map(([id,type,d,mg,cents,mills,label],i) => ({ id, data: { type, mg, cents, mills, at: days(d), createdAt: days(d), label, note: type==='usage'?'Samples':'' , slot: i%2?2:1, status:'active', edits:[] } }));
const snap = (id, data) => ({ id, exists: !!data, data: () => data, metadata: { fromCache: false } });
const q = list => ({ docs: list, size: list.length, empty: !list.length, metadata: { fromCache: false } });
const db = {
  collection: p => ({ doc: () => ({ id: 'n' + Date.now(), set: async () => {} }), get: async () => q(docs.map(d => snap(d.id, d.data))),
    onSnapshot: n => { setTimeout(() => n(p === 'txns' ? q(docs.map(d => snap(d.id, d.data))) : q([snap('me', { slot: 1 })])), 50); return () => {}; } }),
  doc: p => ({ acquire: async () => ({ acquired: true }), set: async () => {}, onSnapshot: n => { setTimeout(() => n(snap('s', { names: ['Cash', 'Sam'], splitBp: 5000 })), 50); return () => {}; } }),
};
window.mmConnect = async () => { document.getElementById('gate').hidden = true; document.body.classList.remove('gated'); return { db, uid: 'me' }; };
}
