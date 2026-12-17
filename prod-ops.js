// Fixifoot v15 – printers (per branch + central view), management dashboard, labels / packing summary,
// Android photogrammetry capture, POS / inventory hooks.
import { getCtx, $, $$, esc, dShort, dTime, manilaDay, stores, wfOf, stageName, STAGES, filtered, filterBar, bindFilters, branchName, curBranch, who, FixiHooks, render, isTestCust, allOrders , catOf, catName } from './production.js';
import { loadPdf } from './prod-validate.js';
import { zipStore } from './multi.js';

const peso = n => '₱' + Math.round(n || 0).toLocaleString('en-PH');
const kindOf = (ctx, o) => (ctx || getCtx()).A.R.PRODUCTS.find(p => p.id === o.productId)?.kind || (/flip|slide|sandal|clog/i.test(o.product || '') ? 'flipflop' : 'insole');
const G_PER_PIECE = { insole: 40, flipflop: 110, slide: 120, sandal: 150, clog: 220 }, H_PER_PIECE = { insole: 2.5, flipflop: 4, slide: 4.5, sandal: 5, clog: 7 };
let CTX = null;
export const filamentFor = o => (G_PER_PIECE[kindOf(CTX, o)] || 50) * Math.max(1, (o.sides || []).length);
const hoursFor = o => (H_PER_PIECE[kindOf(CTX, o)] || 3) * Math.max(1, (o.sides || []).length);

/* =============== 5. printers =============== */
const P_STATUS = [['idle', 'Idle', '#27ae60'], ['printing', 'Printing', '#0099ff'], ['paused', 'Paused', '#f2c94c'], ['maintenance', 'Maintenance', '#7b61ff'], ['error', 'Error', '#e74c3c'], ['offline', 'Offline', '#9aa5b1']];
const pStat = s => P_STATUS.find(x => x[0] === s) || P_STATUS[5];
const queueOf = p => allOrders().filter(({ o }) => { const w = wfOf(o); return w.printerId === p.id && ['manufacture', 'printing'].includes(w.stage); });
const lowFil = p => (p.filament || []).some(f => +f.remainingG < 150);
const maintDue = p => (p.maintenance?.hoursSince || 0) >= (p.maintenance?.intervalH || 200);
export function assignPrinter(c, o) {
  const w = wfOf(o), list = stores.printers.cached().filter(p => !['error', 'offline', 'maintenance'].includes(p.status));
  const pool = list.filter(p => p.branch_id && p.branch_id === w.branch).length ? list.filter(p => p.branch_id === w.branch) : list;
  if (!pool.length) return null; return pool.map(p => ({ p, n: queueOf(p).length })).sort((a, b) => a.n - b.n)[0].p;
}
async function savePrinter(p) { p.updated_at = new Date().toISOString(); try { await stores.printers.upsert(p); } catch (e) { CTX.A.toast('Printer not saved: ' + e.message, 4000); } }
function hooksOnce() {
  if (hooksOnce.done) return; hooksOnce.done = true;
  FixiHooks.on('order.stage', async e => { // inventory: filament use + printer status + print hours (estimates until real telemetry is connected)
    const p = stores.printers.cached().find(x => x.id === e.payload.printerId); if (!p) return;
    const { o } = (() => { for (const r of allOrders()) if (r.o.id === e.payload.orderNo) return r; return {}; })(); if (!o) return;
    if (e.payload.to === 'printing') { const f = (p.filament || [])[0]; if (f) f.remainingG = Math.max(0, Math.round((+f.remainingG || 0) - filamentFor(o))); p.status = 'printing'; await savePrinter(p); }
    if (e.payload.to === 'printed') { p.maintenance = { intervalH: 200, ...(p.maintenance || {}) }; p.maintenance.hoursSince = +((p.maintenance.hoursSince || 0) + hoursFor(o)).toFixed(1); if (!queueOf(p).some(r => wfOf(r.o).stage === 'printing' && r.o.id !== o.id)) p.status = 'idle'; await savePrinter(p); }
  });
}
// Klipper / Moonraker hook: GET <moonraker>/printer/objects/query?print_stats&extruder&heater_bed&display_status
// A browser on https:// cannot call a printer on the shop LAN (http://192.168…) – put Moonraker behind an HTTPS tunnel
// (e.g. Cloudflare Tunnel) or a small bridge that writes printers.telemetry in Supabase. This function is the plug-in point.
export async function pollMoonraker(p) {
  if (!p.moonraker_url) throw new Error('No Moonraker URL set');
  const r = await fetch(p.moonraker_url.replace(/\/$/, '') + '/printer/objects/query?print_stats&extruder&heater_bed&display_status', { mode: 'cors' });
  const j = await r.json(), s = j.result?.status || {};
  const st = s.print_stats?.state; p.telemetry = { at: new Date().toISOString(), state: st, file: s.print_stats?.filename, progress: s.display_status?.progress, nozzle: s.extruder?.temperature, bed: s.heater_bed?.temperature, filamentUsedMm: s.print_stats?.filament_used };
  p.status = st === 'printing' ? 'printing' : st === 'paused' ? 'paused' : st === 'error' ? 'error' : 'idle'; await savePrinter(p); return p.telemetry;
}
export function renderPrinters(body, ctx) {
  CTX = ctx; hooksOnce();
  const A = ctx.A, all = stores.printers.cached(), br = stores.branches.cached(), cur = curBranch();
  const groups = [...br.map(b => ({ id: b.id, name: b.name })), { id: '', name: 'No branch' }].map(g => ({ ...g, ps: all.filter(p => (p.branch_id || '') === g.id) })).filter(g => g.ps.length || g.id === cur);
  const tot = s => all.filter(p => p.status === s).length;
  body.innerHTML = '<div class="card"><h3>All branches · ' + all.length + ' printer(s)</h3><div class="pd-kpis">' + P_STATUS.map(([k, n, col]) => '<div class="pd-kpi"><b style="color:' + col + '">' + tot(k) + '</b><small>' + n + '</small></div>').join('') + '<div class="pd-kpi"><b>' + all.filter(lowFil).length + '</b><small>Low filament</small></div><div class="pd-kpi"><b>' + all.filter(maintDue).length + '</b><small>Maintenance due</small></div></div>' +
    (all.length ? '<table class="params pd-table"><tr><td><b>Branch</b></td><td><b>Printers · queue · alerts</b></td></tr>' + groups.filter(g => g.ps.length).map(g => '<tr><td>' + esc(g.name) + '</td><td>' + g.ps.length + ' · ' + g.ps.reduce((s, p) => s + queueOf(p).length, 0) + ' jobs' + (g.ps.some(p => p.status === 'error') ? ' · <b class="pd-red">error</b>' : '') + (g.ps.some(lowFil) ? ' · low filament' : '') + (g.ps.some(maintDue) ? ' · maintenance due' : '') + '</td></tr>').join('') + '</table>' : '<p class="muted">No printers yet – add the printers of each branch below.</p>') +
    '<button class="btn primary" id="prAdd">＋ Add printer</button><p class="tiny muted">Status, filament and maintenance are kept by staff (and by the order flow: starting a print deducts an estimated filament weight, finishing adds print hours). Live telemetry plugs in through Klipper / Moonraker – see “POS & hooks”.</p></div>' +
    groups.map(g => '<h3 class="section-title">' + esc(g.name) + (g.id === cur ? ' <small>(this device)</small>' : '') + '</h3><div class="pd-printers">' + (g.ps.map(p => { const q = queueOf(p), s = pStat(p.status), m = p.maintenance || {};
      return '<div class="card pd-printer" data-id="' + esc(p.id) + '"><div class="row-between"><b>🖨 ' + esc(p.name) + '</b><span class="tag" style="background:' + s[2] + ';color:#fff">' + s[1] + '</span></div><small class="muted">' + esc(p.model || '') + (p.telemetry?.at ? ' · live ' + dTime(p.telemetry.at) + (p.telemetry.progress != null ? ' · ' + Math.round(p.telemetry.progress * 100) + '%' : '') : '') + '</small>' +
        '<div class="pd-fil">' + ((p.filament || []).map(f => '<span class="' + (+f.remainingG < 150 ? 'pd-red' : '') + '"><i style="background:' + esc(f.hex || '#888') + '"></i>' + esc(f.material || 'TPU') + ' ' + esc(f.color || '') + ' · ' + Math.round(+f.remainingG || 0) + ' g</span>').join('') || '<small class="muted">No filament loaded</small>') + '</div>' +
        '<small class="' + (maintDue(p) ? 'pd-red' : 'muted') + '">Maintenance: ' + (m.hoursSince || 0) + ' / ' + (m.intervalH || 200) + ' h' + (m.lastAt ? ' · last ' + dShort(m.lastAt) : '') + '</small>' +
        '<div class="pd-q"><b class="small">Queue (' + q.length + ')</b>' + (q.map(({ c, o }) => '<div class="pd-qi"><span>' + esc(o.id) + ' · ' + esc(c.name) + '</span><small>' + stageName(wfOf(o).stage) + ' · ~' + hoursFor(o) + ' h</small></div>').join('') || '<small class="muted"> empty</small>') + '</div>' +
        '<div class="pd-actions"><select class="pd-pst">' + P_STATUS.map(([k, n]) => '<option value="' + k + '" ' + (p.status === k ? 'selected' : '') + '>' + n + '</option>').join('') + '</select><button class="btn ghost small-btn" data-a="fil">Filament</button><button class="btn ghost small-btn" data-a="mnt">Maintenance done</button><button class="btn ghost small-btn" data-a="edit">Edit</button>' + (p.moonraker_url ? '<button class="btn ghost small-btn" data-a="tel">↻ Telemetry</button>' : '') + '</div></div>'; }).join('') || '<p class="muted small">No printers in this branch.</p>') + '</div>').join('');
  $('#prAdd').onclick = () => editPrinter(ctx, { id: crypto.randomUUID(), branch_id: cur || null, name: '', model: 'Creality K1C', status: 'idle', filament: [{ material: 'TPU 95A', color: 'Black', hex: '#222222', remainingG: 1000 }], maintenance: { intervalH: 200, hoursSince: 0, log: [] } });
  $$('.pd-printer').forEach(el => { const p = all.find(x => x.id === el.dataset.id); if (!p) return;
    el.querySelector('.pd-pst').onchange = async e => { p.status = e.target.value; await savePrinter(p); FixiHooks.emit('printer.status', { printerId: p.id, status: p.status }); renderPrinters(body, ctx); };
    el.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => { const a = b.dataset.a;
      if (a === 'edit') editPrinter(ctx, p);
      if (a === 'fil') { const f = (p.filament ||= [{ material: 'TPU 95A', color: 'Black', hex: '#222222', remainingG: 0 }])[0]; const g = prompt('Grams left on the spool (' + (f.material || 'TPU') + ' ' + (f.color || '') + '):', Math.round(+f.remainingG || 0)); if (g === null) return; f.remainingG = +g || 0; await savePrinter(p); renderPrinters(body, ctx); }
      if (a === 'mnt') { const what = prompt('Maintenance done (e.g. nozzle cleaned, belts, PTFE tube):', 'Nozzle + bed cleaned'); if (what === null) return; p.maintenance = { intervalH: 200, ...(p.maintenance || {}) }; (p.maintenance.log ||= []).unshift({ at: new Date().toISOString(), by: who(), what, hours: p.maintenance.hoursSince || 0 }); p.maintenance.hoursSince = 0; p.maintenance.lastAt = new Date().toISOString(); if (p.status === 'maintenance') p.status = 'idle'; await savePrinter(p); renderPrinters(body, ctx); }
      if (a === 'tel') { try { const t = await pollMoonraker(p); A.toast('Telemetry: ' + (t.state || '?')); renderPrinters(body, ctx); } catch (e) { A.toast('Telemetry failed: ' + e.message + ' (needs an HTTPS tunnel / bridge)', 5000); } } }); });
}
function editPrinter(ctx, p) {
  const A = ctx.A, br = stores.branches.cached(), f = (p.filament || [])[0] || {};
  A.sheet('<h3>' + (p.name ? 'Edit printer' : 'Add printer') + '</h3><label class="field">Name<input id="peName" value="' + esc(p.name) + '" placeholder="e.g. K1C #1"></label><label class="field">Model<input id="peModel" value="' + esc(p.model || '') + '"></label>' +
    '<label class="field">Branch<select id="peBr"><option value="">No branch</option>' + br.map(b => '<option value="' + esc(b.id) + '" ' + (b.id === p.branch_id ? 'selected' : '') + '>' + esc(b.name) + '</option>').join('') + '</select></label>' +
    '<div class="pd-g3"><label class="field">Filament<input id="peMat" value="' + esc(f.material || 'TPU 95A') + '"></label><label class="field">Colour<input id="peCol" value="' + esc(f.color || '') + '"></label><label class="field">Grams left<input id="peG" type="number" value="' + Math.round(+f.remainingG || 0) + '"></label></div>' +
    '<label class="field">Maintenance interval (print hours)<input id="peInt" type="number" value="' + (p.maintenance?.intervalH || 200) + '"></label><label class="field">Moonraker URL (optional, HTTPS)<input id="peMr" value="' + esc(p.moonraker_url || '') + '" placeholder="https://printer1.example.com"></label><button class="btn primary big" id="peSave">Save printer</button>');
  $('#peSave').onclick = async () => { const name = $('#peName').value.trim(); if (!name) return A.toast('Name required');
    Object.assign(p, { name, model: $('#peModel').value.trim(), branch_id: $('#peBr').value || null, moonraker_url: $('#peMr').value.trim() || null, filament: [{ ...f, material: $('#peMat').value.trim(), color: $('#peCol').value.trim(), remainingG: +$('#peG').value || 0 }], maintenance: { ...(p.maintenance || {}), intervalH: +$('#peInt').value || 200 } });
    await savePrinter(p); $('#sheet').classList.add('hidden'); render(); };
}

/* =============== 11 + 8. management dashboard (multi-branch reports) =============== */
const daysBetween = (a, b) => (new Date(b) - new Date(a)) / 864e5;
function deliveredAt(o) { const w = wfOf(o); return w.deliveredAt || (o.statusHistory || []).find(h => h.status === 'delivered')?.at || null; }
function printedAt(o) { const w = wfOf(o); return w.printedAt || (o.statusHistory || []).find(h => h.status === 'ready')?.at || null; }
function scanAt(c, o) { const before = (c.scanHistory || []).map(h => h.date).filter(d => d && new Date(d) <= new Date(o.date)).sort(); return before.length ? before[before.length - 1] : o.date; }
export function renderReports(body, ctx) {
  CTX = ctx; const A = ctx.A, money = !A.cloudOn() || A.Cloud.isAdmin;
  const rows = filtered().filter(({ c }) => !isTestCust(c)), live = rows.filter(({ o }) => wfOf(o).stage !== 'cancelled');
  const sales = r => r.reduce((s, { o }) => s + Math.max(0, (+o.total || 0) - (+o.payment?.discount || 0)), 0);
  const avg = a => a.length ? +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(1) : null;
  const s2d = r => r.map(({ c, o }) => { const d = deliveredAt(o); return d ? daysBetween(scanAt(c, o), d) : null; }).filter(v => v != null && v >= 0);
  const o2p = r => r.map(({ o }) => { const d = printedAt(o); return d ? daysBetween(o.date, d) : null; }).filter(v => v != null && v >= 0);
  const rep = r => r.filter(({ o }) => wfOf(o).reprintOf).length, ret = r => r.filter(({ o }) => wfOf(o).returned).length;
  const cts = r => r.flatMap(({ o }) => Object.values(wfOf(o).contact || {}).map(x => x.score)).filter(v => v != null);
  const by = keyFn => { const m = new Map(); for (const r of live) { const k = keyFn(r) || '–'; (m.get(k) || m.set(k, []).get(k)).push(r); } return [...m.entries()].sort((a, b) => b[1].length - a[1].length); };
  const row = (name, r) => '<tr><td>' + esc(name) + '</td><td>' + r.length + (money ? ' · ' + peso(sales(r)) : '') + '</td><td>' + (avg(s2d(r)) ?? '–') + ' d</td><td>' + rep(r) + ' / ' + ret(r) + '</td></tr>';
  const months = by(({ o }) => manilaDay(o.date).slice(0, 7)).sort((a, b) => a[0] < b[0] ? -1 : 1).slice(-12), mx = Math.max(1, ...months.map(([, r]) => money ? sales(r) : r.length));
  const stageCounts = STAGES.map(([k, n]) => [n, rows.filter(({ o }) => wfOf(o).stage === k).length]);
  body.innerHTML = filterBar(false) + (money ? '' : '<p class="tiny muted">Sales figures are visible to admins only.</p>') +
    '<div class="pd-kpis pd-kpis-big">' + (money ? kpi(peso(sales(live)), 'Sales') + kpi(live.length ? peso(sales(live) / live.length) : '–', 'Avg order') : '') + kpi(live.length, 'Orders') + kpi((avg(s2d(live)) ?? '–') + ' d', 'Scan → delivery') + kpi((avg(o2p(live)) ?? '–') + ' d', 'Order → printed') +
      kpi(rep(live) + (live.length ? ' (' + Math.round(rep(live) / live.length * 100) + '%)' : ''), 'Reprints') + kpi(ret(live) + (live.length ? ' (' + Math.round(ret(live) / live.length * 100) + '%)' : ''), 'Returns') + kpi((avg(cts(live)) ?? '–') + '%', 'Avg total contact') + '</div>' +
    '<div class="pd-2col"><div class="card"><h3>' + (money ? 'Sales' : 'Orders') + ' by month</h3>' + (months.length ? '<div class="pd-bars">' + months.map(([m, r]) => { const v = money ? sales(r) : r.length; return '<div><i style="height:' + Math.max(2, v / mx * 120) + 'px"></i><small>' + m.slice(2) + '</small><b>' + (money ? (v >= 1000 ? Math.round(v / 1000) + 'k' : v) : v) + '</b></div>'; }).join('') + '</div>' : '<p class="muted">No data.</p>') + '</div>' +
      '<div class="card"><h3>Pipeline now</h3><table class="params">' + stageCounts.map(([n, v]) => '<tr><td>' + n + '</td><td>' + v + '</td></tr>').join('') + '</table></div></div>' +
    '<div class="card"><h3>By product type</h3><table class="params pd-table"><tr><td><b>Type</b></td><td><b>Orders' + (money ? ' · sales' : '') + '</b></td><td><b>Scan→deliv.</b></td><td><b>Reprints / returns</b></td></tr>' + by(({ o }) => catName(catOf(o))).map(([k, r]) => row(k, r)).join('') + '</table></div>' +
    '<div class="pd-2col"><div class="card"><h3>By branch</h3><table class="params pd-table"><tr><td><b>Branch</b></td><td><b>Orders' + (money ? ' · sales' : '') + '</b></td><td><b>Scan→deliv.</b></td><td><b>Reprints / returns</b></td></tr>' + by(({ o }) => branchName(wfOf(o).branch)).map(([k, r]) => row(k, r)).join('') + '</table></div>' +
      '<div class="card"><h3>By clinician</h3><table class="params pd-table"><tr><td><b>Clinician</b></td><td><b>Orders' + (money ? ' · sales' : '') + '</b></td><td><b>Scan→deliv.</b></td><td><b>Reprints / returns</b></td></tr>' + by(({ o }) => wfOf(o).clinician || o.payment?.staffName).map(([k, r]) => row(k, r)).join('') + '</table></div></div>' +
    '<div class="card"><h3>Returns & reprints</h3>' + (live.filter(({ o }) => wfOf(o).returned || wfOf(o).reprintOf).map(({ c, o }) => { const w = wfOf(o); return '<p class="small">' + esc(o.id) + ' · ' + esc(c.name) + ' – ' + (w.returned ? '⤺ returned: ' + esc(w.returned.reason || '') : '↻ reprint of ' + esc(w.reprintOf) + ' (' + esc((w.reprintSides || []).join('+')) + '): ' + esc(w.reprintReason || '')) + '</p>'; }).join('') || '<p class="muted small">None in this period.</p>') + '</div>' +
    '<button class="btn ghost" id="rpCsv">⬇ Orders (CSV) for these filters</button><p class="tiny muted">Test customers (name contains “TEST”) are left out. Scan → delivery uses the last scan before the order and the Delivered stamp. Orders made before v15 have no branch until they are stamped.</p>';
  bindFilters(() => renderReports(body, ctx));
  $('#rpCsv').onclick = () => { const head = ['order', 'date', 'type', 'customer', 'branch', 'clinician', 'product', 'sides', 'stage', ...(money ? ['sales_php'] : []), 'scan_to_delivery_days', 'reprint_of', 'returned', 'contact_L', 'contact_R'];
    const lines = rows.map(({ c, o }) => { const w = wfOf(o), d = deliveredAt(o); return [o.id, manilaDay(o.date), catOf(o), c.name, branchName(w.branch), w.clinician || '', o.product, (o.sides || []).join('+'), stageName(w.stage), ...(money ? [Math.max(0, (+o.total || 0) - (+o.payment?.discount || 0))] : []), d ? daysBetween(scanAt(c, o), d).toFixed(1) : '', w.reprintOf || '', w.returned ? 'yes' : '', w.contact?.L?.score ?? '', w.contact?.R?.score ?? '']; });
    csvDownload(ctx, 'fixifoot-orders-report.csv', [head, ...lines]); };
}
const kpi = (v, l) => '<div class="pd-kpi"><b>' + v + '</b><small>' + l + '</small></div>';
function csvDownload(ctx, name, rows) { const csv = '\ufeff' + rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n'); ctx.A.downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name); }

/* =============== 7. labels + packing / shipping summary =============== */
async function pdfDoc(opts) { const jsPDF = await loadPdf(), F = (await import('./vendor/fonts/receipt-fonts.js')).default; const doc = new jsPDF(opts); doc.addFileToVFS('fx-r.ttf', F.regular); doc.addFont('fx-r.ttf', 'FX', 'normal'); doc.addFileToVFS('fx-b.ttf', F.bold); doc.addFont('fx-b.ttf', 'FX', 'bold'); return doc; }
const destOf = o => wfOf(o).shipTo || wfOf(o).branch || '';
export async function labelsPdf(ctx, rows) {
  CTX = ctx; const A = ctx.A; if (!rows.length) return A.toast('No orders to label');
  const doc = await pdfDoc({ unit: 'mm', format: [100, 50], orientation: 'landscape', compress: true }), L = A.logoData(); let first = true;
  for (const { c, o } of rows) for (const sd of (o.sides?.length ? o.sides : ['R'])) {
    if (!first) doc.addPage([100, 50], 'landscape'); first = false;
    const w = wfOf(o); doc.setDrawColor(0, 153, 255); doc.setLineWidth(.6); doc.roundedRect(2, 2, 96, 46, 2, 2);
    if (L.logo) try { doc.addImage(L.logo, 'PNG', 5, 4.5, 7 * (L.logoAspect || 3.5), 7); } catch { }
    doc.setFont('FX', 'bold'); doc.setFontSize(15); doc.setTextColor(22, 35, 39); doc.text(o.id, 5, 19);
    doc.setFillColor(18, 17, 71); doc.roundedRect(76, 4.5, 19, 19, 2, 2, 'F'); doc.setTextColor(255, 255, 255); doc.setFontSize(22); doc.text(sd, 85.5, 17.5, { align: 'center' }); doc.setFontSize(6.5); doc.text(sd === 'L' ? 'LEFT' : 'RIGHT', 85.5, 21.8, { align: 'center' });
    doc.setTextColor(22, 35, 39); doc.setFontSize(10.5); doc.text(doc.splitTextToSize(c.name || '–', 68)[0], 5, 25.5);
    doc.setFont('FX', 'normal'); doc.setFontSize(8); doc.text(doc.splitTextToSize((o.product || '') + (o.size ? ' · ' + o.size : '') + (o.color ? ' · ' + o.color : ''), 88)[0], 5, 30.5);
    doc.text('From: ' + branchName(w.branch) + '   →   To: ' + branchName(destOf(o)), 5, 35.5);
    doc.setTextColor(110, 120, 128); doc.setFontSize(7); doc.text('Ordered ' + dShort(o.date) + ' · ' + stageName(w.stage) + (w.reprintOf ? ' · REPRINT' : '') + (c.phone ? ' · ' + c.phone : ''), 5, 40.5);
    // simple scan code: order number in big monospace-like boxes (no barcode library needed)
    doc.setFontSize(6.5); doc.text('Fixifoot Philippines · custom orthotics', 5, 45);
  }
  A.downloadBlob(doc.output('blob'), 'fixifoot-labels-' + manilaDay(new Date().toISOString()) + '.pdf'); A.toast('Labels: ' + rows.reduce((s, r) => s + Math.max(1, r.o.sides?.length || 0), 0) + ' (100 × 50 mm)');
}
export async function packingPdf(ctx, rows) {
  CTX = ctx; const A = ctx.A; rows = rows.filter(({ o }) => wfOf(o).stage !== 'cancelled'); if (!rows.length) return A.toast('No orders');
  const doc = await pdfDoc({ unit: 'mm', format: 'a4', compress: true }), L = A.logoData(), M = 12, R = 198; let y = 14, page = 1;
  const head = () => { if (L.logo) try { doc.addImage(L.logo, 'PNG', M, y - 4, 8 * (L.logoAspect || 3.5), 8); } catch { } doc.setFont('FX', 'bold'); doc.setFontSize(13); doc.setTextColor(22, 35, 39); doc.text('Packing & shipping summary', R, y, { align: 'right' }); doc.setFont('FX', 'normal'); doc.setFontSize(8); doc.setTextColor(110, 120, 128); doc.text('Printed ' + dTime(new Date().toISOString()) + ' · ' + rows.length + ' order(s) · page ' + page, R, y + 5, { align: 'right' }); y += 13; };
  head();
  const groups = new Map(); for (const r of rows) { const k = destOf(r.o); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  for (const [dest, list] of groups) {
    if (y > 260) { doc.addPage(); page++; y = 14; head(); }
    doc.setFillColor(18, 17, 71); doc.rect(M, y - 4.5, R - M, 7, 'F'); doc.setFont('FX', 'bold'); doc.setFontSize(10); doc.setTextColor(255, 255, 255); doc.text('Deliver to: ' + branchName(dest) + '  (' + list.length + ' order(s), ' + list.reduce((s, r) => s + Math.max(1, r.o.sides?.length || 0), 0) + ' piece(s))', M + 2, y); y += 7;
    doc.setFontSize(8); doc.setTextColor(22, 35, 39); const cols = [M + 1, M + 8, M + 38, M + 88, M + 135, M + 150, M + 170];
    ['☐', 'Order', 'Customer', 'Product', 'Sides', 'Size', 'Stage'].forEach((t, i) => doc.text(t, cols[i], y)); y += 1.5; doc.setDrawColor(200, 210, 220); doc.line(M, y, R, y); y += 4;
    doc.setFont('FX', 'normal');
    for (const { c, o } of list) { if (y > 280) { doc.addPage(); page++; y = 14; head(); doc.setFont('FX', 'normal'); doc.setFontSize(8); doc.setTextColor(22, 35, 39); }
      doc.rect(cols[0], y - 3, 3.2, 3.2); [o.id, (c.name || '').slice(0, 28), (o.product || '').slice(0, 28), (o.sides || []).join('+'), o.size || '', stageName(wfOf(o).stage)].forEach((t, i) => doc.text(String(t), cols[i + 1], y)); y += 5.2; }
    y += 4;
  }
  y = Math.min(y + 4, 282); doc.setFontSize(8); doc.setTextColor(110, 120, 128); doc.text('Packed by: ____________________   Checked by: ____________________   Courier / tracking: ____________________', M, y);
  A.downloadBlob(doc.output('blob'), 'fixifoot-packing-' + manilaDay(new Date().toISOString()) + '.pdf');
}
export function packingCsv(ctx, rows) { CTX = ctx; csvDownload(ctx, 'fixifoot-packing.csv', [['deliver_to', 'order', 'customer', 'phone', 'product', 'sides', 'size', 'stage', 'from_branch', 'ordered'], ...rows.filter(({ o }) => wfOf(o).stage !== 'cancelled').map(({ c, o }) => [branchName(destOf(o)), o.id, c.name, c.phone || '', o.product, (o.sides || []).join('+'), o.size || '', stageName(wfOf(o).stage), branchName(wfOf(o).branch), manilaDay(o.date)])]); }

/* =============== 8. Android / Samsung photogrammetry capture =============== */
const CAP = { stream: null, shots: [], az: null, el: null, target: 0, cust: '', side: 'R', ori: false };
const SECT = 8, RINGS = [['low', 'Low (camera ~15 cm high)'], ['mid', 'Middle (~35 cm, 45°)'], ['high', 'High (~60 cm, from above)']];
function sharpness(c) { const w = 160, h = Math.round(c.height / c.width * 160), t = document.createElement('canvas'); t.width = w; t.height = h; const x = t.getContext('2d'); x.drawImage(c, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); let br = 0; for (let i = 0; i < w * h; i++) { g[i] = .299 * d[4 * i] + .587 * d[4 * i + 1] + .114 * d[4 * i + 2]; br += g[i]; }
  let s = 0, s2 = 0, n = 0; for (let y = 1; y < h - 1; y++) for (let xx = 1; xx < w - 1; xx++) { const i = y * w + xx, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; s += l; s2 += l * l; n++; } const m = s / n; return { sharp: Math.round(s2 / n - m * m), bright: Math.round(br / (w * h)) }; }
export function renderCapture(body, ctx) {
  CTX = ctx; const A = ctx.A, custs = A.crmAll(), cov = new Set(CAP.shots.map(s => s.slot)), total = SECT * RINGS.length;
  const ring = Math.floor(CAP.target / SECT), sec = CAP.target % SECT;
  body.innerHTML = '<div class="card"><h3>📷 Photo scan (Android / Samsung)</h3><p class="small muted">Guided photogrammetry capture for phones without a depth sensor. Take ' + total + ' photos in 3 rings around the foot; the set is uploaded for 3D reconstruction and the resulting mesh comes back as a normal scan.</p>' +
    '<div class="pd-g3"><label class="field">Customer<select id="capC"><option value="">– choose –</option>' + custs.map(c => '<option value="' + esc(c.id) + '" ' + (CAP.cust === c.id ? 'selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select></label><div class="seg small" id="capSide" style="margin-top:18px"><button class="seg-btn ' + (CAP.side === 'L' ? 'active' : '') + '" data-s="L">Left</button><button class="seg-btn ' + (CAP.side === 'R' ? 'active' : '') + '" data-s="R">Right</button></div></div>' +
    '<ol class="small pd-steps"><li>Foot flat on an <b>A4 sheet</b> (scale reference) on a textured floor, bright even light, no shadows.</li><li>Keep the whole foot and the paper in the frame. Walk around it: 8 photos per ring, 3 rings (low, middle, high).</li><li>Hold still for each photo – blurry shots are flagged.</li></ol></div>' +
    '<div class="pd-capgrid"><div class="pd-cam"><video id="capV" playsinline muted autoplay></video><canvas id="capO"></canvas>' + (CAP.stream ? '' : '<div class="pd-camoff"><button class="btn primary big" id="capStart">Start camera</button></div>') + '</div>' +
      '<div><div class="card"><b>Next: ' + RINGS[ring]?.[1] + ' · position ' + (sec + 1) + ' of ' + SECT + '</b><p class="tiny muted" id="capOri">' + (CAP.ori ? 'Phone direction detected – sectors fill automatically.' : 'Move to the highlighted position, then shoot.') + '</p>' +
        '<div class="pd-ring">' + RINGS.map((r, ri) => '<div><small>' + r[0] + '</small>' + Array.from({ length: SECT }, (_, si) => { const k = ri * SECT + si; return '<i class="' + (cov.has(k) ? 'on' : '') + (k === CAP.target ? ' cur' : '') + '"></i>'; }).join('') + '</div>').join('') + '</div>' +
        '<p><b>' + cov.size + ' / ' + total + '</b> positions · ' + CAP.shots.length + ' photos' + (CAP.shots.filter(s => s.blurry).length ? ' · <span class="pd-red">' + CAP.shots.filter(s => s.blurry).length + ' blurry</span>' : '') + '</p>' +
        '<div class="pd-actions"><button class="btn primary big" id="capShot" ' + (CAP.stream ? '' : 'disabled') + '>◉ Take photo</button><button class="btn ghost" id="capUndo" ' + (CAP.shots.length ? '' : 'disabled') + '>Undo last</button><button class="btn ghost" id="capStop">Stop camera</button></div></div>' +
      '<div class="card"><div class="pd-thumbs">' + CAP.shots.map((s, i) => '<img src="' + s.url + '" class="' + (s.blurry || s.dark ? 'bad' : '') + '" title="#' + (i + 1) + ' sharp ' + s.sharp + ' bright ' + s.bright + '">').join('') + '</div>' +
        '<div class="pd-actions"><button class="btn primary" id="capUp" ' + (CAP.shots.length >= 12 ? '' : 'disabled') + '>☁ Upload for reconstruction</button><button class="btn ghost" id="capZip" ' + (CAP.shots.length ? '' : 'disabled') + '>⬇ Photo set (for a desktop tool)</button><button class="btn ghost" id="capImport">⬆ Import reconstructed mesh</button></div>' +
        '<p class="tiny muted">Reconstruction is not done in the browser. Upload stores the photos + a capture record; a reconstruction worker (Meshroom / COLMAP + OpenMVS on a PC with a GPU, or a cloud photogrammetry API) turns them into an STL – hook: <code>window.FIXI_RECON.endpoint</code>. Until that worker exists, use the photo set in a desktop tool, or scan with KIRI Engine / Polycam on the Samsung and import the STL.</p></div></div></div>';
  const v = $('#capV'); if (CAP.stream && v) { v.srcObject = CAP.stream; drawOverlay(); }
  $('#capC').onchange = e => { CAP.cust = e.target.value; };
  $$('#capSide button').forEach(b => b.onclick = () => { CAP.side = b.dataset.s; renderCapture(body, ctx); });
  $('#capStart') && ($('#capStart').onclick = async () => { try { CAP.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false }); startOri(); renderCapture(body, ctx); } catch (e) { A.toast('Camera not available: ' + e.message, 4500); } });
  $('#capStop').onclick = () => { CAP.stream?.getTracks().forEach(t => t.stop()); CAP.stream = null; renderCapture(body, ctx); };
  $('#capShot').onclick = () => { const vid = $('#capV'); if (!vid?.videoWidth) return; const sc = Math.min(1, 1600 / Math.max(vid.videoWidth, vid.videoHeight)), c = document.createElement('canvas'); c.width = Math.round(vid.videoWidth * sc); c.height = Math.round(vid.videoHeight * sc); c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height);
    const q = sharpness(c); c.toBlob(b => { const slot = CAP.ori && CAP.az != null ? slotFromOri() : CAP.target; CAP.shots.push({ blob: b, url: URL.createObjectURL(b), slot, ...q, blurry: q.sharp < 60, dark: q.bright < 55, az: CAP.az, el: CAP.el, at: new Date().toISOString() });
      const cov2 = new Set(CAP.shots.map(s => s.slot)); let t = 0; while (cov2.has(t) && t < SECT * RINGS.length) t++; CAP.target = Math.min(t, SECT * RINGS.length - 1); if (q.sharp < 60) A.toast('That photo looks blurry – hold still and retake', 3000); renderCapture(body, ctx); }, 'image/jpeg', .88); };
  $('#capUndo').onclick = () => { const s = CAP.shots.pop(); if (s) URL.revokeObjectURL(s.url); renderCapture(body, ctx); };
  $('#capZip').onclick = async () => { const files = await Promise.all(CAP.shots.map(async (s, i) => ({ name: 'foot-' + CAP.side + '-' + String(i + 1).padStart(2, '0') + '.jpg', data: new Uint8Array(await s.blob.arrayBuffer()) }))); files.push({ name: 'capture.json', data: JSON.stringify(meta(), null, 2) }); A.downloadBlob(new Blob([zipStore(files)], { type: 'application/zip' }), 'fixifoot-photoscan-' + CAP.side + '.zip'); };
  $('#capUp').onclick = () => upload(ctx).then(() => renderCapture(body, ctx));
  $('#capImport').onclick = () => { if (CAP.cust) { const c = custs.find(x => x.id === CAP.cust); if (c) A.loadCustomer(c); } A.state.side = CAP.side; A.show('s-scan'); A.toast('Upload the reconstructed STL / OBJ here (it is aligned like any phone scan)', 4500); };
}
const meta = () => ({ customerId: CAP.cust || null, side: CAP.side, photos: CAP.shots.map((s, i) => ({ n: i + 1, slot: s.slot, ring: RINGS[Math.floor(s.slot / SECT)]?.[0], sector: s.slot % SECT, sharp: s.sharp, bright: s.bright, azimuth: s.az, elevation: s.el, at: s.at })), reference: 'A4 sheet 210 × 297 mm under the foot', device: navigator.userAgent });
async function upload(ctx) {
  const A = ctx.A, id = crypto.randomUUID(), m = meta(); let paths = [];
  if (A.cloudOn()) { A.toast('Uploading ' + CAP.shots.length + ' photos…');
    try { for (let i = 0; i < CAP.shots.length; i++) { const p = 'captures/' + id + '/' + String(i + 1).padStart(2, '0') + '.jpg'; const r = await A.Cloud.client.storage.from('scans').upload(p, CAP.shots[i].blob, { contentType: 'image/jpeg', upsert: false }); if (r.error) throw new Error(r.error.message); paths.push(p); } }
    catch (e) { return A.toast('Upload failed: ' + e.message, 5000); } }
  const row = { id, customer_id: CAP.cust && /^[0-9a-f-]{36}$/i.test(CAP.cust) ? CAP.cust : null, side: CAP.side, photo_paths: paths, photo_count: CAP.shots.length, quality: { blurry: CAP.shots.filter(s => s.blurry).length, dark: CAP.shots.filter(s => s.dark).length, coverage: new Set(CAP.shots.map(s => s.slot)).size, meta: m }, status: paths.length ? 'awaiting_reconstruction' : 'local_only', device: navigator.userAgent.slice(0, 200), created_at: new Date().toISOString() };
  try { await stores.captures.insert(row); } catch (e) { console.warn(e); }
  const R = window.FIXI_RECON; if (R?.endpoint && paths.length) fetch(R.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ captureId: id, photoPaths: paths, bucket: 'scans', side: CAP.side, customerId: row.customer_id }) }).catch(e => console.warn('recon', e));
  FixiHooks.emit('capture.uploaded', { captureId: id, photos: CAP.shots.length, side: CAP.side });
  A.toast(paths.length ? 'Uploaded – capture ' + id.slice(0, 8) + ' is waiting for reconstruction' : 'Saved on this device only (sign in to upload)', 4500);
}
function startOri() { if (startOri.on) return; startOri.on = true; const h = e => { if (e.alpha == null) return; CAP.ori = true; CAP.az = Math.round(e.alpha); CAP.el = Math.round(e.beta); drawOverlay(); }; window.addEventListener('deviceorientationabsolute', h); window.addEventListener('deviceorientation', h); }
function slotFromOri() { const ring = CAP.el > 62 ? 2 : CAP.el > 38 ? 1 : 0; const sec = Math.floor((((CAP.az % 360) + 360) % 360) / (360 / SECT)); return ring * SECT + sec; }
function drawOverlay() { const c = $('#capO'), v = $('#capV'); if (!c || !v) return; c.width = c.clientWidth; c.height = c.clientHeight; const x = c.getContext('2d'), W = c.width, H = c.height; x.clearRect(0, 0, W, H);
  x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 2; x.setLineDash([8, 6]); const fw = W * .34, fh = H * .62; x.beginPath(); x.ellipse(W / 2, H / 2, fw / 2, fh / 2, 0, 0, 7); x.stroke(); x.setLineDash([]);
  x.strokeStyle = 'rgba(255,210,46,.95)'; x.strokeRect(W / 2 - fw * .75, H / 2 - fh * .62, fw * 1.5, fh * 1.24); x.fillStyle = '#fff'; x.font = 'bold 13px sans-serif'; x.fillText('Foot + A4 sheet inside the frame', 12, 22);
  if (CAP.ori) { const s = slotFromOri(); x.fillText('Position: ' + RINGS[Math.floor(s / SECT)][0] + ' ring · sector ' + (s % SECT + 1), 12, 40); } }

/* =============== 8. POS / inventory + telemetry hooks =============== */
export function renderIntegrations(body, ctx) {
  CTX = ctx; const A = ctx.A, pos = window.FIXI_POS, rec = window.FIXI_RECON, prs = stores.printers.cached();
  const stock = prs.flatMap(p => (p.filament || []).map(f => ({ p, f })));
  body.innerHTML = '<div class="pd-2col"><div class="card"><h3>🔌 POS & inventory hook</h3><p class="small">Every production event is emitted on <code>window.FixiHooks</code> and, when configured, POSTed as JSON to your POS / inventory system.</p>' +
    '<table class="params"><tr><td>Webhook (config.js <code>window.FIXI_POS.webhookUrl</code>)</td><td>' + (pos?.webhookUrl ? esc(pos.webhookUrl) : '<span class="muted">not set – events stay in the app</span>') + '</td></tr><tr><td>Reconstruction worker (<code>window.FIXI_RECON.endpoint</code>)</td><td>' + (rec?.endpoint ? esc(rec.endpoint) : '<span class="muted">not set</span>') + '</td></tr><tr><td>Printer telemetry</td><td>Klipper / Moonraker per printer (HTTPS) – ' + prs.filter(p => p.moonraker_url).length + ' configured</td></tr></table>' +
    '<p class="tiny muted">Events: order.created, order.stage (with filament estimate on printing), order.delivered, reprint.created, return.recorded, printer.status, capture.uploaded. Payload: <code>{ event, at, branch, payload }</code>. In code: <code>FixiHooks.on("order.delivered", e => …)</code>.</p></div>' +
    '<div class="card"><h3>Filament stock (all printers)</h3>' + (stock.length ? '<table class="params">' + stock.map(({ p, f }) => '<tr><td>' + esc(p.name) + ' · ' + esc(branchName(p.branch_id)) + '</td><td class="' + (+f.remainingG < 150 ? 'pd-red' : '') + '">' + esc(f.material || '') + ' ' + esc(f.color || '') + ' · ' + Math.round(+f.remainingG || 0) + ' g</td></tr>').join('') + '</table>' : '<p class="muted small">No printers yet.</p>') + '<p class="tiny muted">Starting a print deducts an estimate (insole ≈ 40 g, flip-flop ≈ 110 g, clog ≈ 220 g per piece) until real usage comes from the printer.</p></div></div>' +
    '<div class="card"><h3>Recent events (this device)</h3>' + (FixiHooks.log.slice(0, 25).map(e => '<p class="tiny"><b>' + esc(e.event) + '</b> · ' + dTime(e.at) + ' · <code>' + esc(JSON.stringify(e.payload)).slice(0, 160) + '</code></p>').join('') || '<p class="muted small">No events yet.</p>') + '</div>';
}
