import { getStaffKey, promptStaffKey, ACK_REQUIRED, footWarnings, latestValue, currentWarnings, orderWarnings, currentWarningBlock, orderWarningBlock, currentAck, setCurrentAck, writeOrderAck, warningsHtml, approvalsOf, renderInto, staffWho, gcodeReviewBlocked } from './engine-warnings.js';
import { currentEngineFit, engineFitFields, engineFitBlock, fitThreshold } from './engine-fit.js';
import { engineRateLimitWaiting } from './engine-retry.js';
// Fixifoot – UI / flow
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { TrackballControls } from 'three/addons/TrackballControls.js';
import { STLLoader } from 'three/addons/STLLoader.js';
import { OBJLoader } from 'three/addons/OBJLoader.js';
import { PLYLoader } from 'three/addons/PLYLoader.js';
import { STLExporter } from 'three/addons/STLExporter.js';
import { toCreasedNormals } from 'three/addons/BufferGeometryUtils.js';
import { loadEngraver, engraverReady, planText, engraveBodies, cleanText, measureText, ensureClosed, TEXT_RULES } from './engrave.js';
import { buildFoot, buildProduct, buildPrintableSole, printableRows, drawFootprint, adaptTemplate, wrapFoot, heatColor } from './geometry.js';
import { OPENING_PRESETS, HOLE_DIAMETERS, defaultAllow } from './openings.js';
import { buildTwoMaterial, bodiesToPrint, build3MF, zipStore } from './multi.js';
import { customerRecommendation, syncAssessmentVisibility, hasShoeSizeEstimate } from './v20.js';
import { Cloud, initCloud, pingCloud, updateOrderPaymentCloud, updateOrderStatusCloud, updateOrderEngineCloud, scanSig, signedUrl, onCloudChange, signIn, signUp, signOut, resetPassword, fetchCustomers, saveCustomerCloud, insertOrderCloud, deleteCustomerCloud, listStaff, setRole, upsertVisitCloud, deleteVisitCloud , clearScanPendingCloud } from './cloud.js';
import { buildFittingPdf } from './receipt.js';
import { PAY_METHODS, bizSettings, saveBizSettings, bizConfigured, buildReceiptPdf, downloadBlob, shareBlob, printBlob, isIOS, isStandalone } from './receipt.js';
import { SCAN_ACCEPT, MAX_TRIS, loadScanFile, decimateGeometry, triangleCount, disposeObject } from './scanio.js';
import { measureFoot, prescribe, applyCorrections, rearfootFromMesh } from './orthotic.js';
import { buildFootwear, measureUpper, sandalNotch, bedFit, rotateOnBed, surfaceArea, printEstimate, toBed, BEDS, currentBed } from './footwear.js';
import { applyRx, applyEdit } from './rx.js';
import { engineUrl, defaultEngineUrl, setEngineUrl, testEngine, STAFF_PARAMS, clampStaff } from './engine.js';
import { fetchAnalysisDiagnostics, kpiEvent, setAnalysisOverride, resetAnalysisOverrides, setRunSideChoice, runSideChoice, snapshotEngineSession, restoreEngineSession, approveGcode, sliceStatus, sliceFields, footGateOk, isSlicingReason, setRunRequestProvider, syncRunSettings, runSettingsStale, modelMismatch, incompleteScanDetails, reasonText, overrideIncompleteScans, scanQuality, isIncompleteReason, incompleteOverridden } from './analysis21.js';
import { orderEngineBlock, fitValueBlock, fitMinimum, hasFitBelowThreshold } from './production-gate.js'; // v21 analysis diagnostics + KPI
import { scanStore, readSession, writeSession, clearSession, setsToArrays } from './persist.js'; // v21 refresh persistence // v15.4 engine settings // v15 structured clinical prescription
import { alignScan, rasterizePlantar, deriveModel, encodeGrid, decodeGrid, buildContactSole, morphTemplate, toPrintable, fitCheck, colorByGap, drawFitMap, ALLOW } from './fit.js';

const R = window.FixiRules;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const SCREENS_ALL = ['s-crm'];
const SCREENS = ['s-welcome', 's-catalog', 's-design', 's-summary', 's-scan', 's-preview', 's-analysis', 's-health', 's-products', 's-result', 's-order'];
const peso = n => '₱' + n.toLocaleString('en-PH');

const state = {
  side: 'L', feet: {}, archOverride: {}, fitOver: {}, uploaded: {},
  answers: { diabetes: 'no', heelPain: 'no', jointPain: 'no', standing: '0-4', activity: 'moderate', weight: '60-90', lldMm: 5, lldSide: 'left' },
  conditions: new Set(), sources: {}, qa: {}, qIndex: 0, staffAdds: new Set(), staffRemoves: new Set(), staff: sessionStorage.getItem('fxStaff') === '1' && !(window.FIXI_CLOUD?.url && window.FIXI_CLOUD?.anonKey),
  sizeMode: 'scan', base: '', product: null, color: null, strapColor: null, integrate: true, showZones: false, highlight: null, // v18.1: default = natural matte-black printed TPU view; Zones toggle reveals support zones
  history: ['s-welcome'], lastParams: null,
  look: { heat: true, wire: false, scan: false }, previewSide: 'both', totalContact: true, customerId: null, archFill: null, rawScans: {}, nudge: {}, alignSide: 'R', fitSide: 'R',
  heelStrap: true, // v13: Comfort Clog heel strap (optional)
  twoMat: true, // v8: show the 2-material split (both bodies in their colours) for the insole line
  openings: { on: false, density: 'med', d: 3.5 }, // v18.1: solid shell by default (matches Fixifoot matte-black TPU); staff can opt-in to openings
  design: null // v9: { productId, colors: { base, top } (palette ids), text, size, keptSuggestion } – chosen BEFORE the scan
};
window.__fixifoot = state; // handy for debugging

/* ---------------- 3D viewer ---------------- */
const Viewers = new Set();
function resizeAllViewers() { for (const v of Viewers) try { v.resize(); } catch (e) {} }
window.addEventListener('orientationchange', () => setTimeout(() => { resizeAllViewers(); updateCrmSplit(); }, 250));
window.addEventListener('resize', () => { resizeAllViewers(); });
visualViewport?.addEventListener('resize', () => resizeAllViewers());
class Viewer {
  constructor(el, opts = {}) {
    this.el = el; this.free = !!opts.free; this.labels = []; this.tween = null;
    const pad = isIOS() || isStandalone();
    this.renderer = new THREE.WebGLRenderer({ antialias: !pad, alpha: true, preserveDrawingBuffer: false, powerPreference: pad ? 'low-power' : 'default' });
    this.renderer.setPixelRatio(Math.min(pad ? 1.5 : 2, window.devicePixelRatio || 1)); // v14: cap pixel ratio on iPad to stay under Safari's memory limit
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.prepend(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.addEventListener('webglcontextlost', ev => { ev.preventDefault(); this._lost = true; toast('The 3D view ran out of memory and reset. The scan is still here – rotate the view to redraw, or upload a smaller file.', 5000); });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => { this._lost = false; this.renderer.setPixelRatio(Math.min(pad ? 1.5 : 2, window.devicePixelRatio || 1)); this.resize(); if (this.obj) this.renderer.render(this.scene, this.camera); });
    Viewers.add(this);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    if (this.free) {
      // full 360° in every direction (incl. straight under the sole): trackball, no polar limits
      this.controls = new TrackballControls(this.camera, this.renderer.domElement);
      Object.assign(this.controls, { rotateSpeed: 3.2, zoomSpeed: 1.1, noPan: true, staticMoving: false, dynamicDampingFactor: 0.12, minDistance: 110, maxDistance: 1500 });
      this.autoSpin = false;
      this.controls.addEventListener('start', () => { this.autoSpin = false; this.tween = null; el.classList.add('interacted'); el.dispatchEvent(new CustomEvent('viewchange', { detail: 'free' })); });
    } else {
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      Object.assign(this.controls, { enableDamping: true, enablePan: false, autoRotate: false, autoRotateSpeed: 1.0, minDistance: 150, maxDistance: 1200, minPolarAngle: 0, maxPolarAngle: Math.PI });
      this.controls.addEventListener('start', () => (this.controls.autoRotate = false));
    }
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xc9d8e6, 1.3));
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0xeef3f7);
      const l1 = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })); l1.position.set(0, 5, 4); l1.lookAt(0, 0, 0); envScene.add(l1);
      const l2 = new THREE.Mesh(new THREE.PlaneGeometry(10, 5), new THREE.MeshBasicMaterial({ color: 0xdbe9f4, side: THREE.DoubleSide })); l2.position.set(-5, 3, -3); l2.lookAt(0, 0, 0); envScene.add(l2);
      this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
      pmrem.dispose();
    } catch {}
    const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(200, 400, 250); this.scene.add(d);
    const d2 = new THREE.DirectionalLight(0x67e8f9, 0.72); d2.position.set(-300, 170, -220); this.scene.add(d2);
    const d3 = new THREE.DirectionalLight(0xffffff, this.free ? 0.7 : 0.25); d3.position.set(80, -400, -120); this.scene.add(d3); // light the sole from below
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
    const gr = x.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(10,40,80,.26)'); gr.addColorStop(1, 'rgba(10,40,80,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.scene.add(this.shadow);
    new ResizeObserver(() => this.resize()).observe(el); this.resize();
    const v = new THREE.Vector3();
    const loop = t => {
      requestAnimationFrame(loop);
      if (this.el.offsetParent === null) return;
      if (this.free && this.obj) {
        if (this.autoSpin) this.obj.rotation.y += 0.0065;
        if (this.tween) {
          const rm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          const k = rm ? 1 : Math.min(1, (performance.now() - this.tween.t0) / 600), e = 1 - Math.pow(1 - k, 3);
          this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e); this.camera.up.lerpVectors(this.tween.u0, this.tween.u1, e).normalize();
          this.obj.rotation.y = this.tween.r0 * (1 - e); this.camera.lookAt(this.controls.target);
          if (k >= 1) this.tween = null;
        }
        this.obj.traverse(o => o.userData.shimmer && o.userData.shimmer(t / 1000));
      }
      if (!this.tween) this.controls.update();
      this.renderer.render(this.scene, this.camera);
      if (this.labels.length && this.obj) for (const L of this.labels) {
        v.copy(L.pos).applyMatrix4(this.obj.matrixWorld).project(this.camera);
        L.el.style.transform = `translate(-50%,-50%) translate(${(v.x * .5 + .5) * this.el.clientWidth}px,${(-v.y * .5 + .5) * this.el.clientHeight}px)`;
        L.el.style.opacity = v.z < 1 ? 1 : 0;
        const dot=this.el.querySelector(':scope > .fit-zone-dot');
        if(dot&&L.el.dataset.zone&&window.FixiWizard?.state?.selectedZone===L.el.dataset.zone){
          const cr=this.renderer.domElement.getBoundingClientRect(),vr=this.el.getBoundingClientRect();
          const x=cr.left-vr.left-this.el.clientLeft+(v.x*.5+.5)*cr.width;
          const y=cr.top-vr.top-this.el.clientTop+(-v.y*.5+.5)*cr.height;
          dot.style.left=x+'px';dot.style.top=y+'px';
        }
      }
    };
    requestAnimationFrame(loop);
  }
  resize() { const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); if (this.free) this.controls.handleResize(); }
  setLabels(list) {
    this.labels.forEach(L => L.el.remove());
    this.labels = list.map(({ text, pos }) => { const el = document.createElement('span'); el.className = 'v-label'; el.textContent = text; this.el.appendChild(el); return { el, pos }; });
  }
  set(obj, keepView = false, view = 'top') {
    if (this.obj) { this.scene.remove(this.obj); disposeObject(this.obj); }
    this.obj = obj; this.scene.add(obj);
    const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    this.shadow.scale.set(size.x * 1.6, size.z * 1.25, 1); this.shadow.position.set(ctr.x, box.min.y - 0.5, ctr.z);
    if (this.free) { this.home = ctr.clone(); this.radius = box.getBoundingSphere(new THREE.Sphere()).radius; if (!keepView) this.view('iso', false); this.autoSpin = false; return; }
    if (!keepView) {
      const r = Math.max(size.x, size.y, size.z);
      this.controls.target.set(ctr.x, ctr.y * 0.6, ctr.z);
      if (view === 'sole') this.camera.position.set(ctr.x + r * 1.0, ctr.y - r * 0.95, ctr.z + r * 1.4);
      else this.camera.position.set(ctr.x + r * 0.78, ctr.y + r * 0.88, ctr.z + r * 1.05);
      this.shadow.visible = view !== 'sole';
      this.controls.autoRotate = false;
    }
    this.controls.update();
  }
  // preset camera views for the free (trackball) viewer. v18: enforces Left on screen left / Right on screen right in ALL views including Bottom & Front
  view(name, animate = true, medialX = -1) {
    if (!this.obj) return;
    const swapLR = (name === 'bottom' || name === 'front') && this.labels.length >= 2;
    if (this.obj.userData?.pairFeet) {
      const sign = swapLR ? -1 : 1;
      for (const item of this.obj.userData.pairFeet) {
        const x = (item.side === 'R' ? 1 : -1) * 68 * sign;
        item.mesh.position.x = x;
        const lbl = this.labels.find(l => l.el.textContent === (item.side === 'L' ? 'Left' : 'Right'));
        if (lbl) lbl.pos.x = x;
      }
    }
    const D = { iso: [[0.16, 1, 0.5], [0, 1, 0]],
       top: [[0, 1, 0.0001], [0, 0, -1]], bottom: [[0, -1, 0.0001], [0, 0, -1]], inside: [[medialX, 0.08, 0], [0, 1, 0]], outside: [[-medialX, 0.08, 0], [0, 1, 0]], back: [[0, 0.12, 1], [0, 1, 0]], front: [[0, 0.12, -1], [0, 1, 0]] }[name] || [[0.16, 1, 0.5], [0, 1, 0]];
    const dir = new THREE.Vector3(...D[0]).normalize(), up = new THREE.Vector3(...D[1]);
    const fit = this.radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * (this.camera.aspect < 1 ? 1.0 / Math.max(.62, this.camera.aspect) * 0.8 : 0.95);
    const p1 = this.home.clone().addScaledVector(dir, fit);
    this.controls.target.copy(this.home); this.autoSpin = false;
    const rm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!animate || rm) {
      this.camera.position.copy(p1); this.camera.up.copy(up); this.obj.rotation.y = 0; this.camera.lookAt(this.home); this.tween = null;
      this.assertLeftRight();
      return;
    }
    this.tween = { t0: performance.now(), p0: this.camera.position.clone(), p1, u0: this.camera.up.clone(), u1: up, r0: ((this.obj.rotation.y + Math.PI) % (2 * Math.PI)) - Math.PI };
    setTimeout(() => this.assertLeftRight(), 640);
  }
  assertLeftRight() {
    if (!this.obj || this.labels.length < 2) return true;
    const L = this.labels.find(l => l.el.textContent === 'Left'), R = this.labels.find(l => l.el.textContent === 'Right');
    if (!L || !R) return true;
    this.obj.updateMatrixWorld(true); this.camera.updateMatrixWorld();
    const sx = l => l.pos.clone().applyMatrix4(this.obj.matrixWorld).project(this.camera).x;
    const ok = sx(L) < sx(R);
    if (!ok) console.error('[Fixifoot] Left/Right orientation violated in current view');
    return ok;
  }
}
let footViewer, productViewer;

/* ---------------- navigation ---------------- */
function show(id, push = true) {
  if ((id === 's-order' || id === 's-analysis') && !['L', 'R'].some(s => state.feet?.[s])) {
    $('#orderBtn') && ($('#orderBtn').disabled = true);
    id = 's-scan';
  }
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  if (push && state.history[state.history.length - 1] !== id) state.history.push(id);
  const step = SCREENS.indexOf(id);
  $('#stepsFill').style.width = (step < 0 ? 100 : step / (SCREENS.length - 1) * 100) + '%';
  const STAGE_MAP = { 's-catalog': [1, 'Choose'], 's-products': [1, 'Choose'], 's-design': [2, 'Design'], 's-summary': [2, 'Design'], 's-scan': [3, 'Scan'], 's-preview': [3, 'Scan'], 's-analysis': [4, 'Assessment'], 's-health': [4, 'Assessment'], 's-result': [5, 'Your pair'], 's-order': [5, 'Your pair'] };
  let st = STAGE_MAP[id];
  if (id === 's-products' && Object.keys(state.feet).length) st = [5, 'Your pair']; // v21: model choice after the assessment
  const rail = $('#stepRail'), lbl = $('#stepLabel');
  if (rail) {
    rail.classList.toggle('hidden', !st || state.staff);
    if (st) rail.querySelectorAll('li').forEach(li => { const n = +li.dataset.stage; li.classList.toggle('done', n < st[0]); if (n === st[0]) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
  }
  if (lbl) lbl.textContent = st && !state.staff ? `Step ${st[0]} of 5 · ${st[1]}` : '';
  requestAnimationFrame(() => window.__fxSyncSegs?.(true));
  $('#backBtn').classList.toggle('hide', id === 's-welcome'); document.body.classList.toggle('on-staff', ['s-staff', 's-align', 's-fit', 's-crm', 's-prod', 's-wiz'].includes(id)); updateCrmSplit(); document.body.classList.toggle('on-welcome', id === 's-welcome'); renderBanner();
  { const lg = document.querySelector('#topbar .brand-logo'); if (lg) { const want = 'assets/logo-light.png'; if (!lg.getAttribute('src').endsWith(want)) lg.setAttribute('src', want); } } // v16.3: light logo on the dark Orders/Production screen
  window.scrollTo(0, 0);
  onEnter[id]?.(); syncTestMode();
  checkRunConfiguration();
}
$('#backBtn').onclick = () => { if ($('#s-health').classList.contains('active') && prevQuestion()) return; if (state.history.length > 1) { state.history.pop(); show(state.history[state.history.length - 1], false); } };
$$('[data-go]').forEach(b => b.addEventListener('click', () => { if (b.dataset.v20model) { const p = R.PRODUCTS.find(x => x.id === b.dataset.v20model); if (p) { if (state.product?.id !== p.id) { state.product = p; state.color = p.colors?.[0]; state.strapColor = p.strapColors?.[0]; } if (state.design) state.design.productId = p.id; } } show(b.dataset.go); }));

function placeToast() {
  const t = $('#toast'); if (!t) return;
  t.classList.remove('toast-inline');
  if (t.parentElement !== document.body) document.body.appendChild(t);
  const vh = window.innerHeight;
  let bottom = 0;
  for (const e of $$('#topbar, #modeBanner, #stepRail, #steps, .screen.active .st-top, .screen.active .scan-steps')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue;
    if (r.bottom > 0 && r.top < vh) bottom = Math.max(bottom, r.bottom);
  }
  const sheetOpen = $('#sheet') && !$('#sheet').classList.contains('hidden');
  const scope = sheetOpen ? $('#sheet') : document;
  const selector = 'header, nav, .topbar, .st-top, .scan-steps, button, a.btn, [role="button"], [role="switch"], .df, .df-cta, .fs-cta, .bottom-actions, .wz-bottom';
  const obstacles = [];
  for (const e of scope.querySelectorAll(selector)) {
    if (e === t || t.contains(e)) continue;
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= window.innerWidth) continue;
    obstacles.push(r);
  }
  const tr = t.getBoundingClientRect();
  const w = t.offsetWidth || tr.width || Math.min(320, window.innerWidth - 24);
  const h = t.offsetHeight || tr.height || 44;
  const x = (window.innerWidth - w) / 2;
  const initial = Math.ceil(bottom + 12);
  const candidates = [initial, 12, vh - h - 12];
  for (const r of obstacles) candidates.push(Math.ceil(r.bottom + 10), Math.floor(r.top - h - 10));
  for (let y = 12; y <= vh - h - 8; y += 16) candidates.push(y);
  const valid = y => y >= 8 && y + h <= vh - 8 && !obstacles.some(r =>
    x < r.right + 6 && x + w > r.left - 6 && y < r.bottom + 6 && y + h > r.top - 6);
  let chosen = candidates.find(valid);
  if (chosen === undefined) {
    // No free overlay space: reserve a separate row in the page instead of covering controls.
    const active = sheetOpen ? $('#sheetBody') : $('.screen.active');
    if (active) {
      active.prepend(t);
      t.classList.add('toast-inline');
      return;
    }
    chosen = Math.max(8, Math.min(initial, vh - h - 8));
  }
  t.style.setProperty('--v21-toast-top', Math.ceil(chosen) + 'px');
}
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg;
  placeToast();
  t.classList.add('show'); clearTimeout(t._h); clearInterval(t._place);
  requestAnimationFrame(() => { if (t.classList.contains('show')) placeToast(); });
  t._place = setInterval(() => { if (t.classList.contains('show')) placeToast(); else clearInterval(t._place); }, 400);
  t._h = setTimeout(() => {
    t.classList.remove('show'); clearInterval(t._place);
    if (t.classList.contains('toast-inline')) { t.classList.remove('toast-inline'); document.body.appendChild(t); }
  }, ms);
}
['scroll', 'resize'].forEach(ev => window.addEventListener(ev, () => { if ($('#toast')?.classList.contains('show')) placeToast(); }, { passive: true }));
function sheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').classList.remove('hidden'); }
$('#sheetClose').onclick = () => $('#sheet').classList.add('hidden');
$('#sheet').onclick = e => { if (e.target.id === 'sheet') $('#sheet').classList.add('hidden'); };

/* ---------------- helpers ---------------- */
const sideName = s => (s === 'L' ? 'Left' : 'Right');
const archOf = side => state.archOverride[side] || state.feet[side]?.archType || Object.values(state.feet)[0]?.archType || 'normal';
function sizeFromLength(L) { const eu = Math.round((L / 10 + 1.5) * 1.5); return { eu, usM: eu - 33, usW: +(eu - 31.5).toFixed(1) }; }
function lengthFromEU(eu) { return Math.round((eu / 1.5 - 1.5) * 10); }
// product outline dimensions in mm (scan or chosen shoe size) – insole/sole is a bit longer than the foot
function productDims(side) {
  const f = state.feet[side] || mainFoot() || genericFoot();
  const footL = state.sizeMode === 'scan' ? f.length : lengthFromEU(+state.sizeMode);
  const footW = state.sizeMode === 'scan' ? f.width : Math.round(footL * f.width / f.length);
  const allow = state.product && state.product.kind !== 'insole' ? 12 : 6;
  return { footL, L: footL + allow, W: footW + 4, eu: sizeFromLength(footL).eu };
}
// v9: generic foot for the designer (before the scan): chosen EU size or EU 41
function genericFoot() { const eu = +(state.design?.size || 41), L = lengthFromEU(eu); return { side: 'R', length: L, width: Math.round(L * .39), archType: 'normal', source: 'generic' }; }
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function mainFoot() { return state.feet[state.side] || Object.values(state.feet)[0]; }
function longestFoot() { return Object.values(state.feet).reduce((a, b) => (!a || b.length > a.length ? b : a), null); }

/* ---------------- scan screen (v10: real 3D scan upload, right then left; staff: manual measurements / sample feet) ---------------- */
const SRC_LABEL = { file: '3D scan', self: 'customer size (scan pending)', manual: 'manual measurements', sample: 'sample feet (test)', demo: 'sample feet (test)', generic: 'standard size' };
const testMode = () => localStorage.getItem('fxStaffTest') === '1';
function syncSideSeg() {
  $$('#scanSteps span').forEach(s => { const sd = s.dataset.side; s.classList.toggle('on', sd === state.side); s.classList.toggle('done', !!state.feet[sd]); });
  $('#uploadTxt').textContent = `Upload ${sideName(state.side).toLowerCase()} foot scan`;
  renderScanFeet();
}
function renderScanFeet() {
  const el = $('#scanFeet'); if (!el) return;
  el.innerHTML = ['L', 'R'].map(sd => { const f = state.feet[sd], cur = sd === state.side && !f;
    return `<div class="sf ${f ? 'done' : ''} ${cur ? 'cur' : ''}"><div class="sf-ic">${f ? '✓' : sd === 'L' ? '①' : '②'}</div><div><b>${sideName(sd)} foot</b><small>${f ? `${esc(SRC_LABEL[f.source] || f.source)}${f.file ? ' · ' + esc(f.file) : ''} · ${f.length} mm` : cur ? 'Upload this scan now' : 'Waiting'}</small></div></div>`; }).join('');
  for (const sd of pendingRescans()) el.children[sd === 'L' ? 0 : 1]?.classList.add('v21-rescan-focus');
  updateScanContinue();
}
// after a foot is captured: right -> "now your left foot" -> both feet preview
function afterCapture(side) {
  const other = side === 'R' ? 'L' : 'R';
  if (!state.feet[other]) {
    if (!$('#s-scan').classList.contains('active')) show('s-scan');
    state.side = other; syncSideSeg(); window.scrollTo({ top: 0, behavior: 'smooth' });
    toast(`${sideName(side)} foot ✓ – now upload your ${sideName(other).toLowerCase()} foot`, 3200);
  } else { state.side = 'L'; toast('Both feet ready 🎉'); kpiEvent('scan_done', { feet: Object.keys(state.feet).length }); show('s-preview'); }
}
// staff test tool only (Settings → Test tools): plausible sample feet, clearly marked "sample" everywhere
function makeSampleFoot(side) {
  const other = state.feet[side === 'L' ? 'R' : 'L'];
  const r = rng(Date.now() ^ (side === 'L' ? 77 : 11));
  let archType;
  if (other && other.source === 'sample' && r() < 0.5) archType = other.archType; // feet can differ
  else { const x = r(); archType = x < 0.15 ? 'high' : x < 0.5 ? 'normal' : x < 0.8 ? 'low' : 'flat'; }
  const L = other ? other.length + Math.round(r() * 6 - 3) : Math.round(232 + r() * 50);
  const csiRange = { high: [5, 19], normal: [22, 44], low: [46, 59], flat: [61, 78] }[archType];
  const ahi = { high: .37, normal: .34, low: .315, flat: .29 }[archType] + (r() - .5) * .012;
  state.feet[side] = {
    side, source: 'sample', archType, length: L, width: Math.round(L * (0.385 + r() * 0.03)),
    csi: Math.round(csiRange[0] + r() * (csiRange[1] - csiRange[0])), ahi: +ahi.toFixed(3), peakForefootPressure: +(0.6 + r() * 0.4).toFixed(2)
  };
  delete state.archOverride[side]; delete state.uploaded[side]; delete state.rawScans[side];
}
function archFromCSI(csi) { return csi < 20 ? 'high' : csi <= 45 ? 'normal' : csi <= 60 ? 'low' : 'flat'; }
$('#sampleFeetBtn').onclick = () => { if (!state.staff || !testMode()) return; makeSampleFoot('R'); makeSampleFoot('L'); toast('🧪 Sample feet loaded (staff test – not a customer scan)', 3000); state.side = 'R'; show('s-preview'); };
// staff fallback: manual measurements (Brannock / tape) per foot
function manualFoot(side, L, W, archType) {
  const csi = { high: 12, normal: 33, low: 52, flat: 68 }[archType];
  state.feet[side] = { side, source: 'manual', archType, length: Math.round(L), width: Math.round(W), csi, ahi: { high: .37, normal: .34, low: .315, flat: .29 }[archType], peakForefootPressure: .8, enteredBy: staffName() || 'staff' };
  delete state.archOverride[side]; delete state.uploaded[side]; delete state.rawScans[side]; delete modelCache[side];
}
$('#manualBtn').onclick = () => {
  if (!state.staff) return;
  const row = sd => { const f = state.feet[sd]?.source === 'manual' ? state.feet[sd] : null; return `<div class="mm-foot"><b>${sideName(sd)} foot</b>
    <label class="field">Foot length (mm)<input type="number" id="mmL${sd}" min="120" max="340" step="1" inputmode="numeric" value="${f?.length || ''}" placeholder="e.g. 255"></label>
    <label class="field">Foot width at the ball (mm)<input type="number" id="mmW${sd}" min="50" max="140" step="1" inputmode="numeric" value="${f?.width || ''}" placeholder="e.g. 100"></label>
    <label class="field">Arch type<select id="mmA${sd}">${Object.entries(R.ARCH_TYPES).map(([k, v]) => `<option value="${k}" ${(f?.archType || 'normal') === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label></div>`; };
  sheet(`<h3>📏 Manual measurements</h3><p class="tiny muted">Staff fallback when no 3D scan is possible. Measure standing, heel to longest toe, and the widest part of the ball of the foot. Orders are marked “manual measurements”.</p>${row('R')}${row('L')}<p class="tiny" id="mmMsg" style="color:#c0392b;min-height:1.2em"></p><button class="btn primary big" id="mmOk">Use these measurements</button>`);
  $('#mmOk').onclick = () => {
    const vals = ['R', 'L'].map(sd => ({ sd, L: +$('#mmL' + sd).value, W: +$('#mmW' + sd).value, a: $('#mmA' + sd).value }));
    const ok = v => v.L >= 120 && v.L <= 340 && v.W >= 50 && v.W <= 140 && v.W < v.L * .55;
    const bad = vals.find(v => (v.L || v.W) && !ok(v)); if (bad) { $('#mmMsg').textContent = `${sideName(bad.sd)} foot: length 120–340 mm, width 50–140 mm, please check.`; return; }
    const good = vals.filter(ok); if (!good.length) { $('#mmMsg').textContent = 'Enter at least one foot.'; return; }
    good.forEach(v => manualFoot(v.sd, v.L, v.W, v.a)); $('#sheet').classList.add('hidden');
    toast(`Manual measurements saved (${good.map(v => sideName(v.sd)).join(' + ')})`); state.side = 'R';
    if (state.feet.R && state.feet.L) show('s-preview'); else { state.side = state.feet.R ? 'L' : 'R'; syncSideSeg(); }
  };
};
// v11.1: customer "Continue without scan" – shoe size / foot length + width + arch self-select (no staff login needed)
const NEEDS_SCAN_SRC = ['self', 'manual'];
const needsScanFeet = (feet = state.feet) => Object.values(feet || {}).some(f => NEEDS_SCAN_SRC.includes(f.source));
const SIZE_UNITS = { eu: { label: 'EU', min: 19, max: 50, step: 0.5, ph: 'e.g. 42', toL: v => (v / 1.5 - 1.5) * 10 }, usm: { label: 'US Men', min: 1, max: 16, step: 0.5, ph: 'e.g. 9', toL: v => ((v + 33) / 1.5 - 1.5) * 10 },
  usw: { label: 'US Women', min: 2, max: 14, step: 0.5, ph: 'e.g. 7', toL: v => ((v + 31.5) / 1.5 - 1.5) * 10 }, uk: { label: 'UK', min: 1, max: 15, step: 0.5, ph: 'e.g. 8', toL: v => ((v + 33.5) / 1.5 - 1.5) * 10 },
  cm: { label: 'Foot length (cm)', min: 15, max: 33, step: 0.1, ph: 'e.g. 25.5', toL: v => v * 10 } };
const WIDTH_K = { narrow: 0.365, normal: 0.39, wide: 0.42 };
const archSvg = k => { const band = { flat: [14, 32], normal: [31, 15], high: [41, 6] }[k]; return `<svg viewBox="0 0 60 112" class="arch-pic" aria-hidden="true"><g fill="#0099ff"><ellipse cx="30" cy="34" rx="19" ry="20"/><ellipse cx="31" cy="92" rx="14" ry="17"/><rect x="${band[0]}" y="44" width="${band[1]}" height="40" rx="${Math.min(8, band[1] / 2)}"/><circle cx="17" cy="9" r="6"/><circle cx="29" cy="7" r="4.2"/><circle cx="38" cy="9" r="3.6"/><circle cx="45" cy="13" r="3.2"/><circle cx="50" cy="19" r="2.8"/></g></svg>`; };
function selfFoot(side, L, widthKey, archType, entered) {
  const csi = { high: 12, normal: 33, flat: 68 }[archType];
  state.feet[side] = { side, source: 'self', archType, length: Math.round(L), width: Math.round(L * WIDTH_K[widthKey]), widthClass: widthKey, csi, ahi: { high: .37, normal: .34, flat: .29 }[archType], peakForefootPressure: .8, entered };
  delete state.archOverride[side]; delete state.uploaded[side]; delete state.rawScans[side]; delete modelCache[side];
}
$('#noScanBtn').onclick = () => {
  const prev = state.feet.R?.source === 'self' ? state.feet.R.entered : null, prevL = state.feet.L?.source === 'self' ? state.feet.L.entered : null;
  const ns = { unit: prev?.unit || 'eu', width: state.feet.R?.widthClass || 'normal', arch: state.feet.R?.source === 'self' ? state.feet.R.archType : 'normal', diff: !!(prev && prevL && prev.value !== prevL.value) };
  const draw = () => { const u = SIZE_UNITS[ns.unit];
    sheet(`<h3>👟 Continue without scan</h3><p class="small muted" style="margin-top:-4px">Tell us your size – we build your insoles from it now and check the fit with a scan before printing.</p>
      <h4 class="crm-h">1 · Your size</h4><div class="unit-seg" id="nsUnit">${Object.entries(SIZE_UNITS).map(([k, x]) => `<button class="${k === ns.unit ? 'on' : ''}" data-u="${k}">${k === 'cm' ? 'cm' : x.label}</button>`).join('')}</div>
      <label class="field">${ns.diff ? 'Right foot' : 'Both feet'} – ${u.label}<input type="number" id="nsR" inputmode="decimal" min="${u.min}" max="${u.max}" step="${u.step}" placeholder="${u.ph}" value="${prev?.unit === ns.unit ? prev.value : ''}"></label>
      <label class="switch"><input type="checkbox" id="nsDiff" ${ns.diff ? 'checked' : ''}> My left foot is a different size</label>
      ${ns.diff ? `<label class="field">Left foot – ${u.label}<input type="number" id="nsL" inputmode="decimal" min="${u.min}" max="${u.max}" step="${u.step}" placeholder="${u.ph}" value="${prevL?.unit === ns.unit ? prevL.value : ''}"></label>` : ''}
      ${ns.unit === 'cm' ? '<p class="tiny muted">Stand on paper, mark heel and longest toe, measure the distance.</p>' : '<p class="tiny muted">Use the size of shoes that fit you well.</p>'}
      <h4 class="crm-h">2 · Foot width <span class="muted small">(optional)</span></h4><div class="unit-seg" id="nsWidth">${['narrow', 'normal', 'wide'].map(k => `<button class="${k === ns.width ? 'on' : ''}" data-w="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
      <h4 class="crm-h">3 · Your arch</h4><p class="tiny muted" style="margin-top:-4px">Wet your foot and step on paper or a dry floor – which footprint looks most like yours?</p>
      <div class="arch-pick" id="nsArch">${[['flat', 'Flat', 'Whole sole touches the floor'], ['normal', 'Normal', 'Half of the middle touches'], ['high', 'High', 'Only a thin outside line']].map(([k, n, d]) => `<button class="${k === ns.arch ? 'on' : ''}" data-a="${k}">${archSvg(k)}<b>${n}</b><small>${d}</small></button>`).join('')}</div>
      <p class="tiny" id="nsMsg" style="color:#c0392b;min-height:1.2em"></p>
      <button class="btn primary big" id="nsOk">Continue →</button><p class="tiny muted center">Fit from measurements is approximate – we recommend a scan before printing.</p>`);
    const keep = () => { ns.vR = $('#nsR').value; ns.vL = $('#nsL')?.value; };
    $$('#nsUnit button').forEach(b => b.onclick = () => { ns.unit = b.dataset.u; draw(); });
    $$('#nsWidth button').forEach(b => b.onclick = () => { ns.width = b.dataset.w; keep(); $$('#nsWidth button').forEach(x => x.classList.toggle('on', x === b)); });
    $$('#nsArch button').forEach(b => b.onclick = () => { ns.arch = b.dataset.a; $$('#nsArch button').forEach(x => x.classList.toggle('on', x === b)); });
    $('#nsDiff').onchange = e => { keep(); ns.diff = e.target.checked; draw(); if (ns.vR) $('#nsR').value = ns.vR; };
    $('#nsOk').onclick = () => {
      const vR = +$('#nsR').value, vL = ns.diff ? +$('#nsL').value : vR;
      const bad = v => !(v >= u.min && v <= u.max);
      if (bad(vR) || bad(vL)) { $('#nsMsg').textContent = `Please enter a ${u.label} value between ${u.min} and ${u.max}.`; return; }
      [['R', vR], ['L', vL]].forEach(([sd, v]) => selfFoot(sd, u.toL(v), ns.width, ns.arch, { unit: ns.unit, unitLabel: u.label, value: v, width: ns.width }));
      $('#sheet').classList.add('hidden'); state.side = 'L';
      toast(`Size saved – ${state.feet.R.length} mm foot length · scan pending`, 3200); show('s-preview');
    };
  };
  draw();
};
function showLoadProg(msg) { const b = $('#loadProg'), t = $('#loadProgTxt'); if (!b) { toast(msg); return; } b.classList.remove('hidden'); if (t) t.textContent = msg || 'Loading scan…'; }
function hideLoadProg() { $('#loadProg')?.classList.add('hidden'); }
$('#loadProg') && ($('#loadProg').onclick = hideLoadProg);
function bindScanInput(el) { if (el) el.setAttribute('accept', SCAN_ACCEPT); }
// v14: read STL / OBJ / PLY / ZIP, downsample huge meshes, then align
let lastScanFile = null, restoringSession = false, persistReady = false;
const scanFiles = {};
async function ingestScan(file, { progress } = {}) {
  if (file && !file.__fxRestored) lastScanFile = file;
  const note = m => { showLoadProg(m); progress?.(m); };
  try {
    const { obj, name } = await loadScanFile(file, { onProgress: note });
    let raw = objToGeo(obj);
    disposeObject(obj);
    const n = triangleCount(raw);
    if (n > MAX_TRIS) {
      const slim = decimateGeometry(raw, MAX_TRIS, note);
      if (slim !== raw) { raw.dispose(); raw = slim; }
    }
    note('Fitting the scan…');
    const res = alignScan(raw, name);
    return { raw, res, name, triangles: triangleCount(raw) };
  } finally { hideLoadProg(); }
}

// uploaded scans: auto-align (units, floor plane, heel/toe, left/right, trim ankle) -> 2 mm plantar map
function objToGeo(obj) {
  if (obj.isBufferGeometry) { const g = obj.index ? obj.toNonIndexed() : obj; if (!g.attributes.position?.count) throw new Error('No mesh found in the file'); const h = new THREE.BufferGeometry(); h.setAttribute('position', g.attributes.position); return h; } // STL / PLY (PLY may be indexed, with colours)
  const parts = []; obj.updateMatrixWorld(true);
  obj.traverse(m => { if (m.isMesh) { let g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld); g = g.index ? g.toNonIndexed() : g; const h = new THREE.BufferGeometry(); h.setAttribute('position', g.attributes.position); parts.push(h); } });
  if (!parts.length) throw new Error('No mesh found in the file');
  const n = parts.reduce((s, g) => s + g.attributes.position.count, 0), arr = new Float32Array(n * 3); let o = 0;
  for (const g of parts) { arr.set(g.attributes.position.array, o); o += g.attributes.position.array.length; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(arr, 3)); return out;
}
function heightColored(geo) {
  const g = geo.clone(), P = g.attributes.position, col = new Float32Array(P.count * 3);
  const skin = new THREE.Color('#e3b69c');
  for (let i = 0; i < P.count; i++) { const y = P.getY(i), c = y < 16 ? heatColor(Math.max(0, 1 - y / 14)).lerp(skin, THREE.MathUtils.smoothstep(y, 10, 16)) : skin; col.set([c.r, c.g, c.b], 3 * i); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true }));
}
function applyAligned(res, name, raw, slot = null) {
  if (!restoringSession) {
    window.__fixiV21Analysis = null; window.__fixiV21Print = null;
    window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1;
    delete state.diagnostics;
    resetAnalysisOverrides();
  }
  const md = res.model, side = slot === 'L' || slot === 'R' ? slot : md.side, archType = archFromCSI(md.csi);
  state.uploaded[side] = heightColored(res.geo);
  state.rawScans[side] = { geo: raw, name, info: res.info };
  if (lastScanFile) { scanFiles[side] = lastScanFile; if (!restoringSession) scanStore.put(side, { blob: lastScanFile, name: lastScanFile.name || name, kind: 'file' }); }
  else if (raw && !restoringSession) { try { const pos = raw.attributes.position.array; scanStore.put(side, { buf: pos.slice().buffer, name, kind: 'geo' }); } catch (e) { console.warn('scan store geo', e); } }
  state.feet[side] = { side, source: 'file', file: name, archType, length: Math.round(md.L), width: Math.round(md.W), heelWidth: Math.round(md.heelW), csi: md.csi, ahi: { high: .37, normal: .34, low: .315, flat: .29 }[archType], peakForefootPressure: 0.8, triangles: res.info.triangles,
    units: res.info.units, archHeightMm: md.archH, map: encodeGrid(md.grid), mapId: Date.now() + Math.random(), align: { ...res.info } };
  const rf = rearfootFromMesh(res.geo, md); if (rf != null) state.feet[side].rearfootDeg = rf;
  try { state.feet[side].upper = measureUpper(res.geo, md); } catch (e) { console.warn('upper envelope', e); } // v13: top-of-foot envelope for straps / clog upper // v12 orthotist: heel valgus/varus from the 3D heel
  delete state.archOverride[side]; delete modelCache[side]; if (state.fitOver) delete state.fitOver[side];
  if (state.pendingRescan) state.pendingRescan = state.pendingRescan.filter(x => x !== side);
  return side;
}
function realign(side, nudge) {
  const r = state.rawScans[side]; if (!r) return side;
  const res = alignScan(r.geo, r.name, nudge);
  const ns = res.model.side;
  lastScanFile = scanFiles[side] || null;
  if (ns !== side && state.feet[ns]) {
    toast('The ' + sideName(ns).toLowerCase() + ' foot already has a scan. This scan stays in the ' + sideName(side).toLowerCase() + ' foot slot.', 5000);
    return applyAligned(res, r.name, r.raw, side);
  }
  if (ns !== side) { delete state.feet[side]; delete state.uploaded[side]; delete state.rawScans[side]; state.nudge[ns] = nudge; delete state.nudge[side]; }
  return applyAligned(res, r.name, r.geo);
}
bindScanInput($('#fileInput'));
$('#fileInput').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  if (scanUploadBusy) { toast('Please wait for the current scan to finish uploading.'); return; }
  scanUploadBusy = true;
  const chosen = ['L', 'R'].includes(state.side) ? state.side : 'L';
  try {
    const { raw, res, name } = await ingestScan(f, { progress: toast });
    clearScanConflict();
    const detected = res.model.side;
    let slot = detected === 'L' || detected === 'R' ? detected : chosen;
    if (detected !== 'L' && detected !== 'R' && state.feet[slot]) slot = ['L', 'R'].find(x => !state.feet[x]) || slot;
    if (state.feet[slot]?.source === 'file') {
      showScanConflict({ raw, res, name, file: f, detected: slot });
      return;
    }
    lastScanFile = f;
    const side = applyAligned(res, name, raw, slot);
    state.nudge[side] = {};
    toast(`${name}: ${sideName(side)} foot detected · ${res.info.units} → mm · ${Math.round(res.model.L)} mm long`, 3600);
    if (state.staff) { state.alignSide = side; state.alignThen = true; show('s-align'); }
    else afterCapture(side);
  } catch (err) { console.warn(err); toast("We couldn't read this 3D scan file. Please check that it's a valid STL file and try again.", 5000); } /* v17.0 L3 */
  finally { scanUploadBusy = false; hideLoadProg(); syncSideSeg(); }
};


// v21.2: an upload never silently replaces a scan that is already saved.
let conflictingScan = null, scanUploadBusy = false;
function missingScanText() {
  const missing = ['L', 'R'].filter(s => !state.feet[s]);
  if (!missing.length) return conflictingScan ? 'Choose what to do with the new scan to continue' : '';
  if (missing.length === 2) return 'Add your left and right foot scans to continue';
  return 'Add your ' + sideName(missing[0]).toLowerCase() + ' foot scan to continue';
}
function updateScanContinue() {
  const btn = $('#scanContinueBtn'); if (!btn) return;
  const msg = missingScanText();
  btn.disabled = !!msg;
  for (const [b, h] of [[btn, $('#scanContinueHint')], [$('#s-preview .bottom-actions [data-go="s-analysis"]'), $('#previewContinueHint')]]) {
    if (b) b.disabled = !!msg;
    if (h) { h.textContent = msg; h.classList.toggle('hidden', !msg); }
  }
}
function styleUploadForConflict(active) {
  const u = $('#uploadLbl'); if (!u) return;
  u.classList.toggle('primary', !active);
  u.classList.toggle('ghost', active);
  u.classList.toggle('v21-conflict-upload', active);
}
function clearScanConflict() {
  conflictingScan = null;
  $('#scanConflict')?.remove();
  styleUploadForConflict(false);
  updateScanContinue();
}
function showScanConflict(conflict) {
  conflictingScan = conflict;
  $('#scanConflict')?.remove();
  const detected = conflict.detected, other = detected === 'L' ? 'R' : 'L';
  const dn = sideName(detected).toLowerCase(), on = sideName(other).toLowerCase();
  if (!$('#s-scan').classList.contains('active')) show('s-scan');
  const b = document.createElement('div');
  b.id = 'scanConflict'; b.className = 'v21-lr-banner v21-scan-conflict'; b.setAttribute('role', 'alert'); b.tabIndex = -1;
  b.innerHTML = '<p>This scan looks like another ' + dn + ' foot. Please check which foot you scanned.</p><div class="v21-conflict-acts"><button type="button" class="btn primary" data-conflict="rescan">Rescan ' + dn + ' foot</button><button type="button" class="btn ghost" data-conflict="other">Use as ' + on + ' foot</button></div>';
  $('#scanFeet').insertAdjacentElement('beforebegin', b);
  styleUploadForConflict(true);
  b.querySelector('[data-conflict="rescan"]').onclick = () => {
    clearScanConflict();
    rescanSlot(detected);
    toast('Upload a new scan for the ' + dn + ' foot.');
  };
  b.querySelector('[data-conflict="other"]').onclick = () => {
    const c = conflictingScan; if (!c) return;
    if (state.feet[other]?.source === 'file' && !confirm('Replace the scan already saved for the ' + on + ' foot?')) return;
    try {
      lastScanFile = c.file;
      applyAligned(c.res, c.name, c.raw, other);
      state.nudge[other] = {};
      clearScanConflict();
      syncSideSeg();
      try { recompute(); } catch (e) {}
      saveSessionNow();
      if (state.feet.L && state.feet.R) show('s-analysis');
      else afterCapture(other);
    } catch (err) {
      console.warn(err);
      toast("We couldn't save this 3D scan. Please try uploading it again.", 5000);
    }
  };
  $('#toast')?.classList.remove('show');
  syncSideSeg();
  b.focus({ preventScroll: true });
  b.scrollIntoView({ block: 'center' });
}
$('#scanContinueBtn').onclick = () => {
  if (missingScanText()) { updateScanContinue(); return; }
  show('s-preview');
};

/* ---------------- preview: both feet side by side ---------------- */
function footObject(side) {
  const f = state.feet[side]; if (!f) return null;
  const up = state.uploaded[side];
  let o;
  if (up) { const g = up.geometry.clone(), heat = g.attributes.color.array.slice(), skin = new Float32Array(heat.length); const c = new THREE.Color('#e3b69c'); for (let i = 0; i < skin.length; i += 3) skin.set([c.r, c.g, c.b], i); o = wrapFoot(g, skin, heat); }
  else o = buildFoot({ L: f.length, W: f.width, archType: archOf(side), side, peak: f.peakForefootPressure });
  o.userData.look?.(state.look);
  return o;
}
function renderFoot() {
  footViewer ||= (() => { const v = new Viewer($('#footViewer'), { free: true }); $('#footViewer').addEventListener('viewchange', () => $$('#pvViews button').forEach(b => b.classList.remove('on'))); return v; })();
  const avail = ['L', 'R'].filter(s => state.feet[s]);
  if (state.previewSide !== 'both' && !state.feet[state.previewSide]) state.previewSide = 'both';
  const sides = state.previewSide === 'both' ? avail : [state.previewSide];
  const g = new THREE.Group(), labels = [], pairFeet = [];
  sides.forEach(s => { const o = footObject(s), f = state.feet[s]; if (sides.length > 1) { o.position.x = (s === 'R' ? 1 : -1) * 68; pairFeet.push({ side: s, mesh: o }); } g.add(o); labels.push({ text: sideName(s), pos: new THREE.Vector3(o.position.x, f.length * 0.5, 0) }); });
  if (pairFeet.length === 2) g.userData.pairFeet = pairFeet;
  footViewer.set(g, false);
  footViewer.setLabels(labels);
  footViewer.medialX = sides.length === 1 && sides[0] === 'L' ? 1 : -1;
  const srcs = [...new Set(sides.map(s => state.feet[s].source))], allFile = srcs.every(x => x === 'file');
  $('#previewTitle').textContent = allFile ? 'Your 3D feet' : 'Your feet';
  $('#previewSource').textContent = (sides.length > 1 ? 'Both feet' : sideName(sides[0]) + ' foot') + ' · ' + (allFile ? '3D scan' : srcs.some(x => NEEDS_SCAN_SRC.includes(x)) ? 'Illustration from measurements' : srcs.includes('file') ? 'Scan + illustration' : 'Sample feet');
  $$('#pvSide button').forEach(b => { b.classList.toggle('active', b.dataset.v === state.previewSide); b.disabled = b.dataset.v !== 'both' && !state.feet[b.dataset.v]; });
  $$('#pvLook button').forEach(b => b.classList.toggle('on', !!state.look[b.dataset.k]));
  $$('#pvViews button').forEach(b => b.classList.toggle('on', b.dataset.view === 'iso'));
  $('#pvLegend').classList.toggle('hidden', !state.look.heat);
}
$$('#pvSide button').forEach(b => b.onclick = () => { state.previewSide = b.dataset.v; renderFoot(); });
$$('#pvViews button').forEach(b => b.onclick = () => {
  if (!footViewer) return;
  $$('#pvViews button').forEach(x => x.classList.toggle('on', x === b));
  if (b.dataset.view === 'spin') { footViewer.view('iso', true, footViewer.medialX); setTimeout(() => (footViewer.autoSpin = true), 560); }
  else footViewer.view(b.dataset.view, true, footViewer.medialX);
});
$$('#pvLook button').forEach(b => b.onclick = () => {
  state.look[b.dataset.k] = !state.look[b.dataset.k]; b.classList.toggle('on', state.look[b.dataset.k]);
  footViewer?.obj?.traverse(o => o.userData.look && o.userData.look(state.look));
  $('#pvLegend').classList.toggle('hidden', !state.look.heat);
});
function feetStatus() {
  updateScanContinue();
  $('#feetStatus').innerHTML = ['L', 'R'].map(s => { const f = state.feet[s]; return `<span class="tag ${f ? '' : 'warn'}">${sideName(s)}: ${f ? (state.staff ? R.ARCH_TYPES[archOf(s)].short : R.ARCH_FRIENDLY[archOf(s)]) + ' · EU ' + sizeFromLength(f.length).eu : 'not scanned'}</span>`; }).join('');
}
$('#rescanBtn').onclick = () => { state.feet = {}; state.uploaded = {}; state.side = 'L'; show('s-scan'); };

/* ---------------- analysis ---------------- */
function renderAnalysis() {
  if (!['L', 'R'].some(s => state.feet?.[s])) {
    for (const sel of ['#analysisSideSeg', '#compareRow', '#scanSuggest']) { const e = $(sel); if (e) e.innerHTML = ''; }
    for (const sel of ['#anSize', '#anArch', '#mLen', '#mWid', '#mAhi', '#mSize', '#metricSource']) { const e = $(sel); if (e) e.textContent = '–'; }
    if ($('#archTitle')) $('#archTitle').textContent = 'Scan your feet to see your assessment';
    if ($('#archExplain')) $('#archExplain').textContent = 'Please upload a new scan to continue.';
    return;
  }
  const sides = ['L', 'R'].filter(s => state.feet[s]);
  if (!state.feet[state.side]) state.side = sides[0];
  $('#analysisSideSeg').innerHTML = sides.map(s => `<button class="seg-btn ${s === state.side ? 'active' : ''}" data-s="${s}">${sideName(s)} foot</button>`).join('');
  $('#analysisSideSeg').classList.toggle('hidden', sides.length < 2);
  $$('#analysisSideSeg .seg-btn').forEach(b => { b.setAttribute('aria-pressed', b.dataset.s === state.side ? 'true' : 'false'); b.onclick = () => { state.side = b.dataset.s; renderAnalysis(); }; });
  requestAnimationFrame(() => window.__fxSyncSegs?.(true));
  $('#compareRow').innerHTML = sides.length > 1 ? ['L', 'R'].map(s => `<div class="cf"><span>${sideName(s)} foot</span><b>${state.staff ? R.ARCH_TYPES[archOf(s)].short : R.ARCH_FRIENDLY[archOf(s)]}</b><span>${state.feet[s].length} mm · EU ${sizeFromLength(state.feet[s].length).eu}</span></div>`).join('') : '';
  const f = state.feet[state.side], a = archOf(state.side), sz = sizeFromLength(f.length);
  if ($('#anSize')) $('#anSize').textContent = 'EU ' + sz.eu + (sides.length > 1 ? '' : ' · ' + sideName(state.side));
  if ($('#anArch')) $('#anArch').textContent = state.staff ? R.ARCH_TYPES[a].short : R.ARCH_FRIENDLY[a];
  $('#mLen').textContent = f.length + ' mm'; $('#mWid').textContent = f.width + ' mm';
  $('#mAhi').textContent = state.staff ? f.ahi.toFixed(2) : R.ARCH_FRIENDLY[a].replace(' arch', '').replace(' feet', ''); $('#mSize').textContent = 'EU ' + sz.eu;
  $('#metricSource').textContent = f.source === 'file'
    ? `Measured from ${f.file}. Arch estimated from footprint contact (Chippaux-Smirak index ${f.csi}%). Arch height index is an estimate.`
    : f.source === 'self' ? `From your ${esc(f.entered?.unitLabel || 'size')} ${esc(f.entered?.value ?? '')}${f.widthClass && f.widthClass !== 'normal' ? ' (' + f.widthClass + ')' : ''} – no 3D scan yet. Arch type chosen by you; the 3D foot is an illustration. Approximate fit – we recommend a scan before printing.`
    : f.source === 'manual' ? `Manual measurements entered by ${esc(f.enteredBy || 'staff')} (no 3D scan). Arch type chosen by staff; the 3D foot is an illustration. Size ≈ EU ${sz.eu} / US M ${sz.usM} / US W ${sz.usW}.`
    : `Sample feet (staff test – not a customer scan). Contact index (CSI) ${f.csi}%. Size ≈ EU ${sz.eu}.`;
  drawFootprint($('#footprintCanvas'), { archType: a, peak: f.peakForefootPressure, side: state.side, W: 100 });
  const at = R.ARCH_TYPES[a];
  $('#archTitle').innerHTML = (state.staff ? at.label : R.ARCH_FRIENDLY[a]) + (state.archOverride[state.side] ? ' <small class="tag">staff override</small>' : '');
  $('#archExplain').textContent = state.staff ? at.explain : R.ARCH_FRIENDLY_TEXT[a];
  $$('#archScale span').forEach(s => s.classList.toggle('on', s.dataset.a === a));
  $('#archOverride').value = a;
  try { window.__fixiV20?.renderV20Analysis(); } catch (e) { console.warn('v20 analysis', e); } // v20 diagnosis blocks
  const sug = R.suggestFromScan({ ...f, archType: a });
  $('#scanSuggest').innerHTML = sug.length ? `<div class="alert info"><b>${state.staff ? 'Scan suggests:' : 'We noticed:'}</b> ${sug.map(id => state.staff ? R.CONDITIONS.find(c => c.id === id).name : R.FRIENDLY[id]).join(', ')}. ${state.staff ? 'Pre-selected in the checklist.' : "We'll take care of this in your design."}</div>` : '';
}
$('#archOverride').onchange = e => { state.archOverride[state.side] = e.target.value; recompute(); renderAnalysis(); };

/* ---------------- health ---------------- */
const BASE_ANSWERS = { diabetes: 'no', heelPain: 'no', jointPain: 'no', standing: '0-4', activity: 'moderate', weight: '60-90' };
// conditions = scan suggestions + questionnaire answers + staff edits
function recompute() {
  const { ids, answers } = R.conditionsFromQA(state.qa);
  const src = {};
  Object.keys(state.feet).forEach(s => R.suggestFromScan({ ...state.feet[s], archType: archOf(s) }).forEach(id => (src[id] = 'scan')));
  ids.forEach(id => (src[id] = 'answers'));
  state.staffAdds.forEach(id => (src[id] = src[id] || 'staff'));
  state.staffRemoves.forEach(id => delete src[id]);
  state.sources = src; state.conditions = new Set(Object.keys(src));
  state.answers = { ...BASE_ANSWERS, ...answers, lldMm: state.answers.lldMm, lldSide: state.answers.lldSide };
  if (state.conditions.has('diabetic')) state.answers.diabetes = 'yes';
}
/* ---------------- one-page questionnaire (chips) ---------------- */
function renderQuestionnaire() {
  $('#qForm').innerHTML = R.QUESTIONS.map(q => {
    const cur = state.qa[q.id], sel = v => (Array.isArray(cur) ? cur.includes(v) : cur === v);
    return `<div class="q-sec q-${q.type}" data-q="${q.id}"><h4>${q.title}${q.help ? ` <small>${q.help}</small>` : ''}</h4>
      <div class="q-chips">${q.options.map(o => `<button class="q-chip ${sel(o.v) ? 'on' : ''}" data-v="${o.v}">${o.label}${o.sub ? `<small>${o.sub}</small>` : ''}</button>`).join('')}</div></div>`;
  }).join('');
  const sn = $('#staffQaNotes'); if (sn) { sn.value = state.qa._notes || ''; sn.oninput = () => { state.qa._notes = sn.value.slice(0, 500); }; }
  const lc = $('#staffLldChk'); if (lc) { lc.checked = state.conditions.has('leg_length'); lc.onchange = () => { if (lc.checked) { state.staffRemoves.delete('leg_length'); state.staffAdds.add('leg_length'); } else { state.staffAdds.delete('leg_length'); state.staffRemoves.add('leg_length'); } recompute(); renderConditions(); }; }
  $$('#qForm .q-sec').forEach(sec => sec.querySelectorAll('.q-chip').forEach(b => b.onclick = () => {
    const q = R.QUESTIONS.find(x => x.id === sec.dataset.q), v = b.dataset.v, cur = state.qa[q.id];
    if (q.type === 'single') state.qa[q.id] = cur === v ? undefined : v;
    else {
      const opt = q.options.find(o => o.v === v); let arr = Array.isArray(cur) ? [...cur] : [];
      if (opt.none) arr = arr.includes(v) ? [] : [v];
      else { arr = arr.filter(x => !q.options.find(o => o.v === x).none); arr = arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]; }
      state.qa[q.id] = arr;
    }
    if (q.id === 'diabetes' && v === 'yes' && state.qa.diabetes === 'yes') toast('Noted – your insole will be extra soft, with no hard edges.');
    sec.querySelectorAll('.q-chip').forEach(x => { const c2 = state.qa[q.id]; x.classList.toggle('on', Array.isArray(c2) ? c2.includes(x.dataset.v) : c2 === x.dataset.v); });
    recompute(); renderConditions();
  }));
}
$('#seeResultsBtn').onclick = () => { recompute(); toast('Thank you.'); if (state.design) { applyDesign(); show('s-result'); } else show('s-products'); };
function prevQuestion() { return false; }
function modsText(c) {
  const m = c.mods, out = [];
  const map = { heelCupDepth: v => `Heel cup ${v} mm`, heelCushion: () => 'Soft heel cushion', heelCutout: () => 'Heel spur pocket', archHeight: v => `Arch support ~${v} mm`, heelLift: v => v === 'llD' ? 'Heel / full lift (up to 6 mm in insole)' : `Heel lift ${v} mm`, metPad: v => v === 'neuroma' ? 'Met pad behind 3rd–4th met heads' : 'Metatarsal dome', forefootExtraWidth: v => `Forefoot +${v} mm wider`, firstMTPRelief: () => 'Big-toe joint relief', mortonExtension: () => "Morton's extension", rocker: () => 'Rocker shape', sesamoidCutout: () => "Dancer's pad cutout", toeCrest: () => 'Toe crest', topCover: v => `Soft top cover ${v} mm`, medialPost: v => `Medial post ${v}°`, medialHeelSkive: v => `Medial heel skive ${v}°`, lateralWedge: v => `Lateral wedge ${v}°`, lateralSupport: () => 'Lateral support', shockAbsorb: () => 'Shock absorption', fullContact: () => 'Full contact', lateralFlare: () => 'Lateral heel flare', lateralFlange: () => 'Lateral flange', noHardEdges: () => 'No seams / hard edges', offloadPockets: () => 'Offloading pockets', referClinician: () => 'Clinician check', shore: v => ({ soft: 'Softer TPU', medium: 'Medium 90A', firm: 'Firmer TPU', forceSoft: 'Soft TPU 85A (always)' })[v] };
  for (const [k, v] of Object.entries(m)) if (map[k]) out.push(map[k](v));
  return out;
}
function renderConditions() {
  const groups = {};
  R.CONDITIONS.forEach(c => (groups[c.group] ||= []).push(c));
  const html = Object.entries(groups).map(([g, list]) => `<div class="cond-group"><h4>${g}</h4>${list.map(c => {
    const on = state.conditions.has(c.id), src = state.sources[c.id];
    const badge = on && src === 'scan' ? '<span class="badge">from scan</span>' : on && src === 'answers' ? '<span class="badge">from answers</span>' : on && src === 'staff' ? '<span class="badge">staff</span>' : '';
    return `<div class="cond ${on ? 'on' : ''}" data-id="${c.id}"><span class="box">${on ? '✓' : ''}</span><span class="txt">${R.FRIENDLY[c.id] || c.name}${badge}<small>${c.name} · ${c.signs}</small></span><button class="info-btn" data-info="${c.id}" aria-label="Info">i</button></div>`;
  }).join('')}</div>`).join('');
  $('#condList').innerHTML = html; $('#staffCondList').innerHTML = html;
  $$('#condList .cond, #staffCondList .cond').forEach(el => el.onclick = e => {
    if (e.target.closest('.info-btn')) return;
    const id = el.dataset.id;
    if (state.conditions.has(id)) { state.staffAdds.delete(id); state.staffRemoves.add(id); } else { state.staffRemoves.delete(id); state.staffAdds.add(id); }
    recompute(); renderConditions(); if ($('#s-staff').classList.contains('active')) renderStaff();
  });
  $$('#condList .info-btn, #staffCondList .info-btn').forEach(b => b.onclick = () => {
    const c = R.CONDITIONS.find(x => x.id === b.dataset.info);
    sheet(`<h3>${c.name}</h3><p class="muted"><b>Signs:</b> ${c.signs}</p><p>${c.explain}</p><b>What we change in the insole:</b><ul>${modsText(c).map(t => `<li>${t}</li>`).join('')}</ul><p class="disclaimer small">Comfort product – not a medical diagnosis.</p>`);
  });
  $('#lldBox').classList.toggle('hidden', !state.conditions.has('leg_length')); const lc = $('#staffLldChk'); if (lc) lc.checked = state.conditions.has('leg_length');
}
$('#lldMm').oninput = e => { state.answers.lldMm = +e.target.value; $('#lldVal').textContent = e.target.value; };
$('#lldSide').onchange = e => { state.answers.lldSide = e.target.value; };

/* ---------------- products ---------------- */
// Legacy products remain defined in rules.js for existing orders, but are not offered for new selection.
const isCustomerInsole = p => !!p && p.kind === 'insole' && ['everyday', 'sport', 'work'].includes(p.id);
// v7: rule engine picks the best model for this customer (diabetes -> Diabetic Care, 8+ h standing -> Work, sporty -> Sport, small foot -> Kids)
function recommendNow() {
  const f = longestFoot(), base = R.recommendProduct([...state.conditions], state.answers, f ? f.length : null);
  // v21: engine diagnostics recommendation wins when present
  const engineModel = window.__fixiV21Analysis?.json?.recommended_model;
  if (is2xx(window.__fixiV21Analysis?.status) && ['everyday','sport','work'].includes(engineModel)) {
    const reasons = window.__fixiV21Analysis.json.recommendation_reasons;
    const why = Array.isArray(reasons) ? reasons.filter(x => typeof x === 'string').join(' ') : typeof reasons === 'string' ? reasons : '';
    return { ...base, id: engineModel, why: why || base.why, fromEngine: true };
  }
  try { let g = null; try { g = window.__fixiV20?.getDiagnostics?.(); } catch (e) {} const rec = g?.recommendation?.model ? g.recommendation : state.diagnostics?.recommendation; const m = rec?.model; if (m && ['everyday', 'sport', 'work'].includes(m)) return { ...base, id: m, why: rec.reason || base.why, fromEngine: true }; } catch (e) {}
  return base;
}
function renderProducts() {
  const f = longestFoot(), sz = f ? sizeFromLength(f.length) : null, rec = recommendNow();
  const active = R.PRODUCTS.filter(isCustomerInsole);
  const list = [...active.filter(p => p.id === rec.id), ...active.filter(p => p.id !== rec.id && p.line === 'v7'), ...active.filter(p => p.id !== rec.id && p.line !== 'v7')];
  $('#productList').innerHTML = list.map(p => `<div class="product ${state.product?.id === p.id ? 'on' : ''} ${p.id === rec.id ? 'rec' : ''}" data-id="${p.id}">
    <img src="${p.image}" alt="${p.name}" loading="lazy" class="${p.illustration ? 'p-illus' : ''}">${p.detail ? `<button type="button" class="p-detail" data-swap="${p.detail.image}" data-alt="${p.image}" title="${esc(p.detail.label)}"><img src="${p.detail.image}" alt="${esc(p.detail.label)}" loading="lazy"><span>${esc(p.detail.label)}</span></button>` : ''}${p.illustration ? `<div class="illus-cap">${esc(p.illusCap || 'Illustration – your insole is custom-made from your scan')}</div>` : ''}<div class="p-body">${p.id === rec.id ? `<span class="rec-badge">⭐ Recommended for you</span>` : ''}<b>${p.name}</b>${p.tagline ? `<small class="p-tag">${p.tagline}</small>` : ''}<p>${p.desc}</p>${p.id === rec.id ? `<p class="tiny rec-why">${rec.fromEngine ? `<span class="cust-only">${esc(customerRecommendation(rec))}</span><span class="staff-only">${esc(rec.why)}</span>` : rec.why}</p>` : ''}
    <div class="p-meta"><div class="swatches v21-mat-line"><span class="v21-mat-sw" aria-hidden="true"></span>Matte-black TPU</div><span class="tag">${sz ? 'Size EU ' + sz.eu + ' (from scan)' : ''}</span></div></div></div>`).join('');
  $$('#productList .p-detail').forEach(b => b.onclick = e => { e.stopPropagation(); const card = b.closest('.product'), main = card.querySelector('img'), thumb = b.querySelector('img'), a = b.dataset.swap, c = b.dataset.alt; main.src = a; thumb.src = c; b.dataset.swap = c; b.dataset.alt = a; });
  $$('#productList .product').forEach(el => el.onclick = () => {
    const p = R.PRODUCTS.find(x => x.id === el.dataset.id);
    if (!isCustomerInsole(p)) return;
    if (state.product?.id !== p.id) { state.product = p; state.color = p.colors[0]; state.strapColor = p.strapColors?.[0]; }
    kpiEvent('model_chosen', { model: p.id });
    if (state.design && state.design.productId !== p.id) { state.design.productId = p.id; delete state.design.snapshot; applyDesign(); }
    renderProducts(); $('#toResultBtn').disabled = false;
  });
  $('#toResultBtn').disabled = !isCustomerInsole(state.product);
}
$('#toResultBtn').onclick = () => { if (isCustomerInsole(state.product)) show('s-result'); else renderProducts(); };

/* ---------------- result ---------------- */
const PARAM_ROWS = [
  ['Arch height', p => p.archHeight + ' mm'], ['Heel cup depth', p => p.heelCupDepth + ' mm'], ['Medial post', p => p.medialPost ? p.medialPost + '°' : 'none'],
  ['Medial heel skive', p => p.medialHeelSkive ? p.medialHeelSkive + '°' : 'none'], ['Lateral wedge', p => p.lateralWedge ? p.lateralWedge + '°' : 'none'],
  ['Heel lift', p => p.heelLift ? p.heelLift + ' mm' : 'none'], ['Shore hardness', p => 'TPU ' + p.shore + (p.dualDensity ? ' + soft top' : '')], ['Infill', p => p.infill],
  ['Top cover', p => p.topCover + ' mm soft'], ['Metatarsal pad', p => p.metPad ? (p.metPad === 'neuroma' ? '3rd–4th (neuroma)' : 'central dome') : 'none'],
  ['Forefoot width', p => p.forefootExtraWidth ? '+' + p.forefootExtraWidth + ' mm' : 'standard'],
  ['Special features', p => [p.fullContact && 'full contact', p.heelCushion && 'heel cushion', p.heelCutout && 'spur pocket', p.sesamoidCutout && "dancer's pad", p.firstMTPRelief && '1st MTP relief', p.mortonExtension && "Morton's ext.", p.toeCrest && 'toe crest', p.rocker && 'rocker', p.lateralFlange && 'lateral flange', p.lateralFlare && 'lateral flare', p.offloadPockets && 'offload pockets', p.noHardEdges && 'rounded edges', p.shockAbsorb && 'shock absorb'].filter(Boolean).join(', ') || '–']
];
const ZONE_FRIENDLY = { heel: 'Heel cup', heelCenter: 'Soft heel spot', heelLift: 'Heel lift', medialHeel: 'Inner heel support', medialArch: 'Arch support', lateralArch: 'Outer support', lateralEdge: 'Ankle guard', metPad: 'Ball-of-foot pad', neuromaPad: 'Toe-nerve pad', metHeads: 'Ball of foot', firstMTP: 'Big-toe space', sesamoid: 'Big-toe relief', hallux: 'Big-toe plate', toeCrest: 'Toe support', forefoot: 'Roomy toes', rocker: 'Rolling toe', fullLength: 'All-over cushion' };
function renderFeetSummary(spec) {
  const pills = [R.ARCH_FRIENDLY[spec.archType], ...spec.conditions.filter(id => !['standing_worker', 'athlete'].includes(id) || true).map(id => R.FRIENDLY[id])];
  const uniq = [...new Set(pills)];
  const ben = R.benefits(spec.params);
  $('#feetSummary').innerHTML = `<div class="fs-label">Your feet</div><div class="fs-pills">${uniq.map((p, i) => `${i ? '<span class="fs-plus">+</span>' : ''}<span class="fs-pill">${p}</span>`).join('')}</div>
    <div class="fs-label">We'll add</div><ul class="benefits">${ben.map(([ic, t], i) => `<li style="animation-delay:${i * 70}ms"><span>${ic}</span>${t}</li>`).join('')}</ul>
    ${spec.params.referClinician ? '<div class="care-note">💚 Because of diabetes we keep everything extra soft. Please also show your feet to a doctor or podiatrist.</div>' : ''}`;
}
function currentSpec(side = state.side) {
  const ans = { ...state.answers };
  ans.lldMm = 0; // v12: the orthotist engine prescribes the heel lift (shorter leg only, capped) – see fittingFor()
  const res = R.combine(archOf(side), [...state.conditions], ans);
  const condLift = res.params.heelLift || 0; // lift from other problems (e.g. Achilles), not leg length
  const pr = state.product;
  if (pr?.model) { // v7 insole line: the chosen model sets its own clinical params (thickness profile, cup, edges, pads, material)
    const keep = { metPad: res.params.metPad };
    Object.assign(res.params, pr.params || {});
    if (keep.metPad && !pr.params?.metPad) res.params.metPad = keep.metPad; // prescribed met pad is kept
    if (pr.model.archFill) res.params.archFill = pr.model.archFill;
    const fl = state.feet[side]?.length;
    if (pr.model.scaleWithSize && fl) res.params.heelCupDepth = Math.round(res.params.heelCupDepth * Math.min(1, Math.max(.75, fl / 240)));
    res.params.model = pr.id;
    if ((res.params.referClinician || state.conditions.has('diabetic')) && pr.id !== 'diabetic') res.conflicts.push(`Diabetes: "${pr.name}" uses TPU ${res.params.shore} – the Fixifoot Diabetic Care model (extra soft, no hard edges, offload pockets) is recommended.`);
    res.notes.push(`Model ${pr.name}: ${pr.model.summary}. Smooth toe area (v6.1), no ridges between the toes.`);
  }
  if (state.archFill != null) res.params.archFill = state.archFill;
  if (pr?.shoe) res.notes.push(`Model ${pr.name}: ${pr.shoe.summary}.`);
  // v12 orthotist engine: measurements -> per-foot prescription -> params (staff overrides win)
  const fit = fittingFor(side);
  if (fit) {
    const over = state.fitOver?.[side] || {}, archFill0 = res.params.archFill ?? 100;
    applyCorrections(res.params, fit.corrections, over);
    if (over.archFill == null) res.params.archFill = Math.min(archFill0, res.params.archFill ?? 100); // model / staff slider can lower it further
    if (over.heelLift == null) res.params.heelLift = Math.max(condLift, res.params.heelLift);
    const mb = pr?.model?.archBoost || 0; if (mb && over.archBoost == null) res.params.archBoost = Math.max(0, +(res.params.archBoost - mb).toFixed(1)); // the model already adds its own arch
    res.fitting = { ...fit, over, applied: { archBoost: res.params.archBoost, archFill: res.params.archFill, heelCupDepth: res.params.heelCupDepth, medialPost: res.params.medialPost, lateralWedge: res.params.lateralWedge, metPad: !!res.params.metPad, heelLift: res.params.heelLift, offloadPockets: !!res.params.offloadPockets, firstMTPRelief: !!res.params.firstMTPRelief }, modelArch: mb };
    res.notes.unshift(`Orthotist engine${fit.measurements.approx ? ' (APPROX – no scan)' : ''}: ${fit.corrections.filter(c => (over[c.id] ?? c.value)).map(c => c.label + ' ' + fmtCorr(c, over[c.id] ?? c.value)).join(', ') || 'no corrections'} – starting prescription, to be reviewed by a licensed orthotist / podiatrist.`);
  }
  if (pr?.shoe) { res.params.heelCupDepth = Math.max(res.params.heelCupDepth || 0, pr.shoe.minCup || 0); if (pr.shoe.toeBar) res.params.toeCrest = true; if (pr.shoe.toeBarMm) res.params.toeCrestMm = pr.shoe.toeBarMm; if (pr.shoe.rim) res.params.shoeRim = pr.shoe.rim; if (pr.shoe.tread) res.params.tread = pr.shoe.tread; res.params.shore = '95A + 85A top'; } // v13 footwear: deep cup, raised toe bar
  if (state.rx?.[side]) { const ap = applyRx(res.params, state.rx[side], footModel(side)); res.rxApplied = ap; if (ap.length) res.notes.unshift('Clinical prescription (v15): ' + ap.map(x => x.label).join(', ') + '.'); } if (state.edit?.[side]) { const ed = applyEdit(res.params, state.edit[side]); res.rxApplied = [...(res.rxApplied || []), ...ed]; } // v15: the clinician's prescription wins over the engine
  // v19: Clinical Relief & Offloading pads (wired to live 3D geometry & STL export)
  const rel = state.design?.relief || state.relief;
  if (rel && (rel.metPad || rel.heelSpur || rel.woundOffload)) {
    res.params._relief = { ...rel };
    if (rel.metPad) res.params.metPad = 'central';
    if (rel.heelSpur) res.params.heelCutout = true;
    if (rel.woundOffload) res.params.offloadPockets = true;
  }
  const md = pr?.shoe ? shoeData(side).md : scanModel(side);
  if (md) { res.totalContact = true; res.scanArchH = md.archH; res.notes.unshift(`Total contact: top surface = scanned plantar surface (2 mm grid, heel → toe sulcus), arch filled ${res.params.archFill ?? 100}%; clinical modifications added on top.`); }
  return res;
}
/* ---------------- v12 orthotist engine glue ---------------- */
const fmtCorr = (c, v) => c.kind === 'bool' ? (v ? 'yes' : 'no') : `${v}${c.unit === '%' ? '%' : c.unit ? ' ' + c.unit : ''}`;
const ARCH_WORD = { flat: 'Flat', low: 'Low', normal: 'Normal', high: 'High' };
const FIT_DISCLAIMER = 'These corrections are a starting prescription calculated from the 3D scan (or measurements) using published rules of thumb (see ORTHOTIC_RULES.md). They are not a diagnosis. A licensed orthotist / podiatrist must review and approve them before the device is used, especially for diabetes, children, rigid deformities or pain.';
function fitMeasureRows(fit) {
  const m = fit.measurements, ctx = fit.ctx || {}, P = m.pressure, pc = v => Math.round(v * 100) + '%';
  return [
    ['Source', (SRC_LABEL[m.source] || m.source || '–') + (m.approx ? ' – APPROX' : '')],
    ['Foot length', m.lengthMm + ' mm'], ['Ball width / heel width', `${m.ballWidthMm} mm / ${m.heelWidthMm} mm`],
    ['Arch height (plantar apex)', m.archHeightMm != null ? `${m.archHeightMm} mm · index ${m.archHeightIndex}% of length (typical ≈${m.normalArchMm} mm)${m.approx ? ' – estimated from a typical foot, no scan' : ''}` : 'not measured (no scan)'],
    ['Chippaux-Smirak index', m.csi != null ? m.csi + '%' : '–'], ['Arch type', (ARCH_WORD[m.archType] || m.archType) + ' – ' + (m.archMethod || '')],
    ['Rearfoot alignment', `${m.rearfootDeg > 0 ? '+' : ''}${m.rearfootDeg}° ${m.rearfootDeg > 4 ? 'valgus (pronated)' : m.rearfootDeg < -2 ? 'varus (supinated)' : 'neutral range'} – ${m.rearfootMethod}`],
    ['Met-head line', `${m.metLineMm} mm from the heel`], ['Toe length (met heads to tip)', m.toeLengthMm + ' mm'],
    ['Left / right length difference', ctx.footDiffMm != null ? ctx.footDiffMm + ' mm' : 'one foot only'],
    ['Leg-length difference (reported)', ctx.lldMm ? `${ctx.lldMm} mm, shorter: ${ctx.lldSide}` : 'none'],
    ['Pressure zones (contact share)', P ? `heel ${pc(P.heel)} · midfoot ${pc(P.midfoot)} · met heads ${pc(P.metHeads)} · hallux ${pc(P.hallux)}` : 'not available (no scan map)'],
    ['Flags', [ctx.diabetic && 'diabetes', ctx.kid && 'child', ctx.kind && ctx.kind !== 'insole' && ctx.kind + ' footbed'].filter(Boolean).join(', ') || '–']
  ];
}
function fitSummary(fit) {
  if (!fit) return null; const over = fit.over || {};
  return { approx: !!fit.measurements.approx, measurements: Object.fromEntries(fitMeasureRows(fit)), raw: fit.measurements,
    corrections: fit.corrections.map(c => ({ id: c.id, label: c.label, unit: c.unit, prescribed: c.value, value: over[c.id] ?? c.value, overridden: over[c.id] != null, reason: c.reason })),
    applied: fit.applied, notes: fit.notes, review: 'Must be reviewed by a licensed orthotist / podiatrist.' };
}
function renderFitReport(side, spec) {
  const el = $('#fitBody'); if (!el) return;
  const fit = spec.fitting; if (!fit) { el.innerHTML = '<p class="muted small">No foot data.</p>'; return; }
  const over = fit.over || {}, m = fit.measurements;
  $('#fitApprox').classList.toggle('hidden', !m.approx);
  el.innerHTML = `<p class="tiny muted">${sideName(side)} foot · switch foot above. Change any value to override the prescription before export – the 3D model, STL and 3MF update.</p>
    <h4 class="crm-h">Measurements</h4><table class="params fit-meas">${fitMeasureRows(fit).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(String(v))}</td></tr>`).join('')}</table>
    <h4 class="crm-h">Corrections</h4>
    <div class="fit-corr">${fit.corrections.map(c => { const v = over[c.id] ?? c.value, ov = over[c.id] != null;
      const inp = c.kind === 'bool' ? `<label class="switch"><input type="checkbox" data-fx="${c.id}" ${v ? 'checked' : ''}> ${v ? 'yes' : 'no'}</label>`
        : `<input type="number" data-fx="${c.id}" value="${v}" min="${c.min}" max="${c.max}" step="${c.step}" inputmode="decimal"><span class="tiny">${esc(c.unit)}</span>`;
      return `<div class="fx-row ${ov ? 'ov' : ''} ${(c.kind === 'bool' ? v : +v) ? 'on' : ''}" data-fxrow="${c.id}"><div class="row-between"><b class="small">${esc(c.label)}</b><span class="fx-in">${inp}</span></div>
        <p class="tiny">${esc(c.reason)}</p>${ov ? `<p class="tiny fx-ov">Staff override · prescribed ${esc(fmtCorr(c, c.value))} <button class="linkbtn tiny" data-fxreset="${c.id}">reset</button></p>` : ''}</div>`; }).join('')}</div>
    ${fit.modelArch ? `<p class="tiny muted">Model ${esc(state.product?.name || '')} already adds +${fit.modelArch} mm arch – the engine adds only the rest (now +${fit.applied.archBoost} mm).</p>` : ''}
    ${fit.notes.length ? `<ul class="tiny">${fit.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <div class="alert warn tiny">⚕️ ${esc(FIT_DISCLAIMER)}</div>
    <div class="staff-top"><button class="btn ghost" id="fitReset" ${Object.keys(over).length ? '' : 'disabled'}>↺ Reset to prescription</button><button class="btn primary" id="fitPdf">⬇ Fitting report (PDF)</button></div>`;
  const setOv = (id, val) => { const c = fit.corrections.find(x => x.id === id); state.fitOver[side] ||= {};
    if (c.kind !== 'bool') { val = Math.min(c.max, Math.max(c.min, +val)); if (!isFinite(val)) return; }
    if (val === c.value || (c.kind === 'bool' && !!val === !!c.value)) delete state.fitOver[side][id]; else state.fitOver[side][id] = val;
    renderStaff(); };
  el.querySelectorAll('[data-fx]').forEach(i => i.onchange = () => setOv(i.dataset.fx, i.type === 'checkbox' ? (i.checked ? 1 : 0) : i.value));
  el.querySelectorAll('[data-fxreset]').forEach(b => b.onclick = () => { delete state.fitOver[side]?.[b.dataset.fxreset]; renderStaff(); });
  $('#fitReset').onclick = () => { delete state.fitOver[side]; renderStaff(); toast(sideName(side) + ': prescription restored'); };
  $('#fitPdf').onclick = fittingPdf;
}
async function fittingPdf() {
  const cust = crmAll().find(x => x.id === state.customerId);
  const feet = ['L', 'R'].filter(s => state.feet[s]).map(s => { const fit = currentSpec(s).fitting; if (!fit) return null; const over = fit.over || {};
    return { side: sideName(s), approx: fit.measurements.approx, measurements: fitMeasureRows(fit), notes: fit.notes,
      corrections: fit.corrections.map(c => ({ label: c.label, value: fmtCorr(c, over[c.id] ?? c.value), rx: fmtCorr(c, c.value), overridden: over[c.id] != null, reason: c.reason })) }; }).filter(Boolean);
  try { const r = await buildFittingPdf({ estimatedFromShoeSize: hasShoeSizeEstimate(), customer: { name: cust?.name || 'Walk-in customer', phone: cust?.phone }, date: new Date().toISOString(), product: ensureProduct()?.name, staffName: staffName(), feet, disclaimer: FIT_DISCLAIMER, ...logoData() });
    downloadBlob(r.blob, r.name); toast('Fitting report downloaded'); } catch (e) { toast('Could not create the report: ' + e.message, 4000); }
}
function fittingFor(side) {
  const f = state.feet[side]; if (!f) return null;
  try {
    const md = footModel(side), pr = state.product, other = state.feet[side === 'L' ? 'R' : 'L'];
    const m = measureFoot({ ...f, side }, md, { archOverride: state.archOverride[side] });
    if (state.archOverride[side]) m.archOverride = true;
    const ALIGN = ['overpronation', 'pttd', 'supination', 'pes_cavus', 'ankle_instability'];
    const conds = [...state.conditions].filter(id => !(ALIGN.includes(id) && state.sources?.[id] === 'scan')); // the engine measures alignment itself; only staff / questionnaire alignment problems add posting
    const ctx = { kind: pr?.kind || 'insole', kid: pr?.id === 'kids', diabetic: conds.includes('diabetic') || state.answers.diabetes === 'yes', conditions: conds,
      lldMm: conds.includes('leg_length') ? +state.answers.lldMm || 0 : 0, lldSide: state.answers.lldSide, footDiffMm: other ? Math.abs((f.length || 0) - (other.length || 0)) : null };
    const rx = prescribe(m, ctx);
    return { measurements: m, corrections: rx.corrections, notes: rx.notes, ctx: { kind: ctx.kind, kid: ctx.kid || m.lengthMm < 215, diabetic: ctx.diabetic, lldMm: ctx.lldMm, lldSide: ctx.lldSide, footDiffMm: ctx.footDiffMm } };
  } catch (e) { console.warn('orthotist', e); return null; }
}
/* ---------------- scan-accurate model (plantar map) ---------------- */
const modelCache = {};
function footModel(side) {
  const f = state.feet[side]; if (!f) return null;
  const key = [f.source, f.length, f.width, archOf(side), f.peakForefootPressure, f.mapId || ''].join('|');
  if (modelCache[side]?.key === key) return modelCache[side].md;
  let md = null;
  try {
    if (f.map) md = deriveModel(decodeGrid(f.map));
    else { const o = buildFoot({ L: f.length, W: f.width, archType: archOf(side), side, peak: f.peakForefootPressure }); let mesh = null; o.traverse(m => { if (!mesh && m.isMesh) mesh = m; }); md = deriveModel(rasterizePlantar(mesh.geometry)); }
  } catch (e) { console.warn('foot model', e); }
  modelCache[side] = { key, md }; return md;
}
const scanModel = side => (state.totalContact ? footModel(side) : null);
// v13 footwear: foot model + top-of-foot envelope (scan when it has the instep, else the model foot of the same length / width / arch -> APPROX)
const isShoe = p => !!p?.shoe;
const synthCache = new Map();
function synthFoot(L, W, arch, side, peak = .8) {
  const key = [L, W, arch, side, peak].join('|'); if (synthCache.has(key)) return synthCache.get(key);
  const o = buildFoot({ L, W, archType: arch, side, peak }); let mesh = null; o.traverse(m => { if (!mesh && m.isMesh) mesh = m; });
  const md = deriveModel(rasterizePlantar(mesh.geometry)), v = { md, env: measureUpper(mesh.geometry, md) };
  if (synthCache.size > 12) synthCache.clear(); synthCache.set(key, v); return v;
}
function shoeData(side) {
  const f = state.feet[side];
  if (f) { const md = footModel(side);
    if (md && f.map && f.upper?.valid) return { md, env: f.upper, envSrc: 'scan', key: 'scan|' + f.mapId };
    const syn = synthFoot(f.length, f.width, archOf(side), side, f.peakForefootPressure ?? .8);
    return { md: md || syn.md, env: syn.env, envSrc: f.map ? 'estimated (scan has no top-of-foot data)' : 'model foot (no scan – APPROX)', key: [f.source, f.length, f.width, archOf(side), f.mapId || ''].join('|') }; }
  const o = state.feet[side === 'L' ? 'R' : 'L'] || genericFoot(), syn = synthFoot(o.length, o.width, o.archType || 'normal', side);
  return { md: syn.md, env: syn.env, envSrc: 'model foot (mirrored / generic – APPROX)', key: ['mir', o.length, o.width, o.archType, side].join('|') };
}
function lastLenFor(kind) { if (state.sizeMode === 'scan') return null; const a = ALLOW[kind] || ALLOW.insole; return lengthFromEU(+state.sizeMode) + a.heel + a.toe; }
const tplKind = p => p.kind === 'insole' && !p.model; // v7 line models are always built from the scan / parametric surface (no template)
const thickFor = p => (p.id === 'perforated' ? 2.2 : p.id === 'fullcontact' ? 3.6 : undefined);
// one place that builds the product for display (zones) or for printing / fit check
const openingMode = p => p?.id === 'perforated' || p?.model?.openings === 'holes' ? 'holes' : (p?.id === 'slide' || p?.dual?.id === 'sport' || p?.dual?.id === 'work') ? 'lattice' : null;
function openingsFor(p) { const m = openingMode(p); if (!(m && state.openings.on)) return null;
  const o = { mode: m, density: state.openings.density, ...(m === 'holes' ? { d: state.openings.d || 3.5 } : {}) };
  if (m === 'lattice' && designText()) { const base = defaultAllow('lattice'); o.allow = (u, sn) => base(u, sn) && !(u > .06 && u < .29 && Math.abs(sn) < .82); o.labelPatch = true; } // v9: solid patch under the engraved initials
  return o; }
// v8: 2-material split of an insole-line model (two scan-fitted bodies sharing one interface)
const dualCache = {};
function dualFor(side, spec = currentSpec(side)) {
  const p = ensureProduct(); if (!p.dual) return null;
  const shoe = isShoe(p), sd = shoe ? shoeData(side) : null;
  const md = shoe ? sd.md : scanModel(side), model = p.id === 'diabetic' ? { ...p.model, recesses: [] } : p.model; // diabetic: the pockets are filled by the soft inserts
  const txt = designText(), key = JSON.stringify([p.id, side, state.sizeMode, state.totalContact, spec.params, state.openings, state.feet[side]?.mapId, state.feet[side]?.length, md?.L, state.design?.size, txt, txt && engraverReady(), shoe ? [sd.key, state.heelStrap] : 0]);
  if (dualCache[side]?.key === key) return withDesignColors(dualCache[side].v);
  let rows, lenKey, ballU, L, frame = null;
  if (md) { const kind = shoe ? p.kind : 'insole', s = buildContactSole(md, { params: { ...spec.params, _model: model, ...(shoe && p.shoe.type === 'sandal' ? { _notch: sandalNotch(md) } : {}) }, kind, zones: [], showZones: false, color: '#ffffff', lastLen: lastLenFor(kind) }); rows = s.userData.rows; frame = s.userData.frame; lenKey = 'z'; ballU = md.ballU; L = md.L; s.geometry.dispose(); }
  else { const d = productDims(side); ({ rows, lenKey } = printableRows(p, { L: d.L, W: d.W, params: spec.params, side, model })); ballU = .72; L = d.footL; }
  const pos = { met: { u: ballU + .005, sn: 0, ru: .045 * L, rsn: .66 }, hallux: { u: Math.min(ballU + .125, .93), sn: .5, ru: .045 * L, rsn: .3 }, arch: { u: .41, sn: .56, ru: .14 * L, rsn: .2 }, pad: { u: ballU - 15 / L, sn: .05, ru: 12, rsn: .36 } };
  let label = null; // v9: keep the base/top solid (no lattice cells or holes) under the engraved initials, so the letter floor stays >= 1.2 mm
  if (txt && engraverReady() && (R.DESIGN[p.id]?.text || 'top') === 'top') { const m = measureText(txt, TEXT_RULES.capMm), hw = Math.max(22, .12 * L), along = m.w > hw * .95;
    label = { u: R.DESIGN[p.id]?.textU ?? .17, du: ((along ? Math.min(m.w, .25 * L) : m.h) / 2 + 7) / L, sn: Math.min(.9, ((along ? m.h : m.w) / 2 + 7) / hw) }; }
  const v = buildTwoMaterial(rows, lenKey, p.dual, { ballU, L, pos, label, holes: openingsFor(p), allowHoles: defaultAllow('holes', spec.params, ballU) });
  if (txt) { // v9: initials engraved as real geometry into both bodies (2-colour inlay on layered models)
    const where = R.DESIGN[p.id]?.text || 'top', mode = p.dual.type === 'layer' && where === 'top' ? 'layer' : 'cut';
    if (!engraverReady()) v.engraving = { text: txt, pending: true };
    else try { const plan = planText(v.bodies.map(b => b.geometry), txt, where, R.DESIGN[p.id]?.textU); if (!plan) throw new Error('text too long for the heel at the minimum letter height');
      const r = engraveBodies(v.bodies.map(b => b.geometry), plan, mode); v.bodies.forEach((b, i) => { b.geometry.dispose(); b.geometry = r.geos[i]; }); v.engraving = r.info;
      v.stats.minThicknessMm = Object.fromEntries(Object.entries(v.stats.minThicknessMm)); v.stats.engraving = r.info;
    } catch (e) { console.warn('engrave', e); v.engraving = { text: txt, error: e.message }; }
  }
  if (shoe) { // v13: straps / clog upper / heel strap as extra printable bodies (after the engraving: initials stay on the footbed)
    try { const parts = buildFootwear(p.shoe.type, { md, rows, frame, env: sd.env, heelStrap: state.heelStrap });
      for (const part of parts) { const meta = p.dual.extras.find(e => e.id === part.id) || {}, src = p.dual.bodies[meta.colorFrom ?? 0];
        v.bodies.push({ ...meta, id: part.id, name: part.name, color: src.color, colorName: src.colorName, geometry: part.geometry, printGeometry: part.printGeometry, partStats: part.stats }); v.stats.minThicknessMm[part.id] = part.stats.thicknessMm ?? part.stats.wallMm; }
      v.stats.footwear = { envelope: sd.envSrc, parts: parts.map(x => ({ id: x.id, ...x.stats })) };
    } catch (e) { console.warn('footwear', e); v.stats.footwear = { error: e.message }; }
  }
  dualCache[side] = { key, v }; return withDesignColors(v);
}
// v9 design helpers
const PAL = id => R.PALETTE.find(c => c.id === id) || R.PALETTE[0];
const designText = () => cleanText(state.design?.text || '').trim();
function designParts(p = ensureProduct()) { const d = R.DESIGN[p.id] || R.DESIGN.everyday, c = state.design?.colors || { base: d.def[0], top: d.def[1] }; return [{ part: d.parts[0], extruder: 1, ...PAL(c.base) }, { part: d.parts[1], extruder: 2, ...PAL(c.top) }]; }
function withDesignColors(v) { if (!state.design || !v) return v; const dp = designParts(); return { ...v, bodies: v.bodies.map((b, i) => { const d = dp[b.colorFrom ?? i] || dp[0]; return { ...b, color: d.hex, colorName: d.name }; }) }; }
const PRICE_KEY = 'fxPrices_v1';
const localPrices = () => { try { return JSON.parse(localStorage.getItem(PRICE_KEY)) || {}; } catch { return {}; } };
function priceOf(id) { const loc = localPrices(), cfg = window.FIXI_PRICES || {}; const v = loc[id] ?? cfg[id] ?? cfg.default ?? R.DEFAULT_PRICE; return Math.max(0, Math.round(+v || R.DEFAULT_PRICE)); }
function applyDesign() { const ds = state.design; if (!ds) return; if (isCustomerInsole(R.PRODUCTS.find(x => x.id === ds.productId))) ds.colors = { base: 'black', top: 'black' }; const p = R.PRODUCTS.find(x => x.id === ds.productId); if (p && state.product?.id !== p.id) state.product = p; const dp = designParts(); state.color = dp[0].hex; state.strapColor = dp[1].hex; if (ds.size) state.sizeMode = String(ds.size); }
function startDesign(id) { const d = R.DESIGN[id]; const keep = state.design; state.design = { productId: id, colors: { base: d.def[0], top: d.def[1] }, text: keep?.text || '', size: keep?.size || '', relief: { ...(keep?.relief || state.relief || {}) } }; applyDesign(); }
// engraved single solid (one-piece STL / sandal sole): Y-up geometry in, engraved geometry out (or the input when no text)
function engraveSingle(geo, p) {
  const txt = designText(); if (!txt) return { geo, info: null };
  if (!engraverReady()) return { geo, info: { text: txt, error: 'engraver still loading – try again in a second' } };
  try { const where = R.DESIGN[p.id]?.text || 'top', plan = planText([geo], txt, where, R.DESIGN[p.id]?.textU); if (!plan) throw new Error('text too long for the heel');
    const r = engraveBodies([geo], plan, 'cut'); return { geo: r.geos[0], info: r.info }; } catch (e) { console.warn('engrave', e); return { geo, info: { text: txt, error: e.message } }; }
}
function dualPrint(side) { const p = ensureProduct(), dv = dualFor(side); if (!dv) return null;
  if (!isShoe(p)) return { p, dv, bodies: bodiesToPrint(dv.bodies) };
  // v13 footwear: the 2-material sole goes in the 3MF (pre-rotated to fit the bed if needed); straps / upper / heel strap = own print frames
  const BED = BEDS[currentBed()].mm; let sole = bodiesToPrint(dv.bodies.slice(0, 2)); const fit = bedFit(sole.map(b => b.geometry), BED);
  if (fit.angleDeg) { const g = rotateOnBed(sole.map(b => b.geometry), fit.angleDeg); sole = sole.map((b, i) => ({ ...b, geometry: g[i] })); const bb = new THREE.Box3(); sole.forEach(b => { b.geometry.computeBoundingBox(); bb.union(b.geometry.boundingBox); }); sole.forEach(b => b.geometry.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, 0)); }
  const extras = dv.bodies.slice(2).map(b => { const f = bedFit([b.printGeometry], BED); const g = rotateOnBed([b.printGeometry], f.angleDeg)[0]; g.computeBoundingBox(); const bb = g.boundingBox; g.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -bb.min.z); return { ...b, geometry: g, volumeMm3: b.partStats ? volOf(g) : 0, bed: f }; });
  const all = [...sole, ...extras], est = all.map(b => ({ id: b.id, name: b.name, material: b.material, ...printEstimate(b.volumeMm3, surfaceArea(b.geometry), { infill: b.id === 'sole' ? .15 : 1, flow: /85A/.test(b.material) ? 1.8 : 3 }), bed: b.bed || fit }));
  return { p, dv, bodies: all, sole, extras, bed: fit, estimate: est }; }
function volOf(g) { const P = g.attributes.position, I = g.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(); let v = 0; for (let i = 0; i < I.length; i += 3) { a.fromBufferAttribute(P, I[i]); b.fromBufferAttribute(P, I[i + 1]); c.fromBufferAttribute(P, I[i + 2]); v += a.dot(b.cross(c)) / 6; } return Math.round(Math.abs(v)); }
function build3mfFor(side, id) {
  const r = dualPrint(side); if (!r) return null; const { p, dv } = r, bodies = r.sole || r.bodies;
  const meta = { title: `${p.name} – ${sideName(side)} foot (${id})`, description: `${p.dual.look}. Two bodies assembled in place; extruder 1 = ${bodies[0].colorName} ${bodies[0].material}, extruder 2 = ${bodies[1].colorName} ${bodies[1].material}. Scan-fitted (Fixifoot).`,
    print: { model: p.name, orderId: id, side: sideName(side), ...(r.sole ? { footwear: { approx: NEEDS_SCAN_SRC.includes(state.feet[side]?.source) || !state.feet[side], envelope: dv.stats.footwear?.envelope, solePlacement: r.bed, separateParts: r.extras.map(b => ({ id: b.id, name: b.name, material: b.material, colorName: b.colorName, extruder: b.extruder, file: 'separate STL', bed: b.bed, ...b.partStats })), printTimeEstimate: r.estimate } } : {}), ...(state.design ? { design: designSummary() } : {}), ...(dv.engraving ? { engraving: dv.engraving } : {}), ...p.print, base: `Extruder 1 – ${bodies[0].colorName} ${bodies[0].material} (${bodies[0].name})`, top: `Extruder 2 – ${bodies[1].colorName} ${bodies[1].material} (${bodies[1].name})`, singleMaterialProfile: { base: p.print?.base, top: p.print?.top }, dualMaterial: { look: p.dual.look, bodies: bodies.map(b => ({ name: b.name, material: b.material, color: b.color, colorName: b.colorName, extruder: b.extruder, infill: b.infill, volumeCm3: +(b.volumeMm3 / 1000).toFixed(1) })), interface: 'shared surface – no gap / overlap', stats: dv.stats } } };
  return { name: `${id}-${p.id}-2material-${sideName(side).toLowerCase()}${NEEDS_SCAN_SRC.includes(state.feet[side]?.source) ? '-APPROX' : ''}.3mf`, data: build3MF(bodies, meta), bodies, stats: dv.stats, bed: r.bed, estimate: r.estimate, extras: r.extras };
}
function bodyStls(side, id) { const r = dualPrint(side); if (!r) return []; const ap = NEEDS_SCAN_SRC.includes(state.feet[side]?.source) ? '-APPROX' : ''; return r.bodies.map(b => ({ name: `${id}-${r.p.id}-${b.id}-${b.colorName.toLowerCase().replace(/[^a-z]+/g, '-')}-ext${b.extruder}-${sideName(side).toLowerCase()}${ap}.stl`, data: new STLExporter().parse(new THREE.Mesh(b.geometry), { binary: true }) })); }
const creasedCache = new WeakMap();
function creased(geo) { let c = creasedCache.get(geo); if (!c) { c = toCreasedNormals(geo, Math.PI / 5); creasedCache.set(geo, c); } return c.clone(); }
/* ---------------- v18.1: matte-black 3D-printed TPU look (display only – export geometry untouched) ---------------- */
const FX_PRINT = { bump: null, rough: null };
function fxPrintTextures() {
  if (FX_PRINT.bump) return FX_PRINT;
  const N = 512, mk = () => { const c = document.createElement('canvas'); c.width = c.height = N; return [c, c.getContext('2d')]; };
  const [bc, bx] = mk(), [rc, rx] = mk();
  // solid matte surface: flat base, no lattice / gyroid / Voronoi pattern
  bx.fillStyle = '#808080'; bx.fillRect(0, 0, N, N);
  rx.fillStyle = '#c8c8c8'; rx.fillRect(0, 0, N, N);
  // fine horizontal FDM layer-line micro-texture only (v follows print height)
  const pitch = 4;
  for (let y = 0; y < N; y += pitch) {
    const g = bx.createLinearGradient(0, y, 0, y + pitch);
    g.addColorStop(0, '#6a6a6a'); g.addColorStop(0.35, '#8c8c8c'); g.addColorStop(0.7, '#7a7a7a'); g.addColorStop(1, '#6a6a6a');
    bx.fillStyle = g; bx.fillRect(0, y, N, pitch);
    rx.fillStyle = 'rgba(255,255,255,.10)'; rx.fillRect(0, y, N, 1);
  }
  const t = c => { const tx = new THREE.CanvasTexture(c); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.anisotropy = 4; return tx; };
  FX_PRINT.bump = t(bc); FX_PRINT.rough = t(rc);
  return FX_PRINT;
}
function fxEnsureUv(geo) {
  if (geo.attributes.uv || !geo.attributes.position) return;
  geo.computeBoundingBox(); const b = geo.boundingBox, P = geo.attributes.position, uv = new Float32Array(P.count * 2);
  const sx = Math.max(1, b.max.x - b.min.x), sz = Math.max(1, b.max.z - b.min.z);
  // v = print height (vertical axis) everywhere, so layer lines stay horizontal on side walls and follow contours on the top
  for (let i = 0; i < P.count; i++) { uv[i * 2] = ((P.getX(i) - b.min.x) / sx + (P.getZ(i) - b.min.z) / sz) * 2; uv[i * 2 + 1] = P.getY(i) / 0.8; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
const fxTpuColor = c => { if (!c) return new THREE.Color(0x1a1d21); const hex = c.getHex(); return (hex === 0x1c1f24 || hex === 0x1d2026 || hex === 0x181a1f) ? new THREE.Color(0x1a1d21) : c.clone(); };
function forceMatteBlack(root, p) {
  if (!root || !isCustomerInsole(p)) return root;
  root.traverse(o => {
    if (!o.isMesh || !o.material || o.userData.zone || o.userData.fxZone) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
      if (!m || !m.color || m.transparent || m.isMeshBasicMaterial) continue;
      m.color.set('#0b0b0c'); if ('roughness' in m) m.roughness = 0.9; if ('metalness' in m) m.metalness = 0;
      if ('envMapIntensity' in m) m.envMapIntensity = 0.12; if ('sheen' in m) m.sheen = 0; if ('clearcoat' in m) m.clearcoat = 0;
      if ('specularIntensity' in m) m.specularIntensity = 0.2; if (m.bumpScale) m.bumpScale = Math.min(m.bumpScale, 0.12);
      m.needsUpdate = true;
    }
  });
  return root;
}
function applyPrintedTpu(root) {
  if (!root) return root;
  const tx = fxPrintTextures(), mobile = window.innerWidth <= 600;
  root.traverse(o => {
    if (!o.isMesh || !o.material || Array.isArray(o.material) || o.userData.fxPrinted) return;
    const m = o.material;
    if (!(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) || m.transparent || m.map || m.alphaMap) return;
    fxEnsureUv(o.geometry);
    const p = new THREE.MeshPhysicalMaterial({
      color: fxTpuColor(m.color), vertexColors: !!m.vertexColors,
      roughness: 0.78, metalness: 0.04, clearcoat: mobile ? 0 : 0.04, clearcoatRoughness: 0.8,
      sheen: 0.18, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x9aa3ad), envMapIntensity: 0.55,
      bumpMap: tx.bump, bumpScale: mobile ? 0.18 : 0.28, roughnessMap: tx.rough, side: m.side,
      flatShading: false, polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits,
    });
    o.material = p; o.userData.fxPrinted = true; m.dispose?.();
  });
  return root;
}

function productObject(side, spec, { display = true, zonesOn = state.showZones, openings = display } = {}) {
  const p = ensureProduct(), md = scanModel(side), useTpl = state.base && tplKind(p) && templateCache[state.base];
  if (isShoe(p) && !display) { const sd = shoeData(side); return buildContactSole(sd.md, { params: { ...spec.params, ...(p.shoe.type === 'sandal' ? { _notch: sandalNotch(sd.md) } : {}) }, kind: p.kind, zones: [], showZones: false, color: state.color, lastLen: lastLenFor(p.kind) }); }
  if (display && p.dual && (state.twoMat || isShoe(p))) { const dv = dualFor(side, spec); if (dv) { const g = new THREE.Group(); dv.bodies.forEach(b => { const m = new THREE.Mesh(dv.engraving && !dv.engraving.error && !dv.engraving.pending ? creased(b.geometry) : b.geometry.clone(), new THREE.MeshStandardMaterial({ color: b.color, roughness: .5, metalness: 0, side: THREE.DoubleSide })); m.name = b.id; g.add(m); }); g.userData.dual = dv.stats; return g; } }
  const op = openings ? openingsFor(p) : null;
  const integ = p.kind === 'insole' || state.integrate;
  const z = { zones: display ? spec.zones : [], showZones: display && zonesOn, highlight: display ? state.highlight : null };
  if (useTpl) {
    let g;
    if (md) g = morphTemplate(templateCache[state.base], md, { params: spec.params, full: TEMPLATES[state.base].full, color: state.color, lastLen: lastLenFor('insole'), ...z });
    else { g = templateGeo(side, spec, display); g.rotateX(-Math.PI / 2); }
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, side: THREE.DoubleSide })); m.userData.morphed = !!md; return m;
  }
  if (md && integ) {
    const lastLen = lastLenFor(p.kind);
    if (!display) { const s = buildContactSole(md, { params: { ...spec.params, _thick: thickFor(p), ...(p.model ? { _model: p.model } : {}) }, kind: p.kind, zones: [], showZones: false, color: state.color, lastLen, openings: op }); return s; }
    return engraveDisplay(buildProduct(p, { L: 0, W: 0, params: spec.params, side, ...z, color: state.color, strapColor: state.strapColor, upperColor: state.strapColor, integrate: true, openings: op, soleFn: o => buildContactSole(md, { ...o, lastLen }) }), p);
  }
  const d = productDims(side);
  if (!display) return buildPrintableSole(p, { L: d.L, W: d.W, params: spec.params, side, integrate: integ, openings: op });
  return engraveDisplay(buildProduct(p, { L: d.L, W: d.W, params: spec.params, side, ...z, color: state.color, strapColor: state.strapColor, upperColor: state.strapColor, integrate: integ, openings: op }), p);
}
// v9: show the engraved initials on single-body products (sandal soles, legacy insoles) in the 3D preview
const engDispCache = {};
function engraveDisplay(g, p) {
  const txt = designText(); if (!txt || !engraverReady() || !state.design) return g;
  const sole = g.children.find(o => o.name === 'sole'); if (!sole) return g;
  const key = [p.id, txt, sole.geometry.attributes.position.count, sole.geometry.attributes.position.array[0], sole.geometry.attributes.position.array[7]].join('|');
  let eg = engDispCache.k === key ? engDispCache.g : null;
  if (!eg) { const src = new THREE.BufferGeometry(); src.setAttribute('position', sole.geometry.attributes.position.clone()); src.setIndex(sole.geometry.index.clone());
    const r = engraveSingle(mergeForCsg(src), p); if (!r.info || r.info.error) { engDispCache.info = r.info; return g; } eg = toCreasedNormals(r.geo, Math.PI / 5); engDispCache.k = key; engDispCache.g = eg; engDispCache.info = r.info; }
  sole.geometry.dispose(); sole.geometry = eg.clone(); sole.material = new THREE.MeshStandardMaterial({ color: state.color, roughness: .7, side: THREE.DoubleSide });
  return g;
}
function mergeForCsg(g) { const P = g.attributes.position, I = g.index.array, map = new Map(), pos = [], idx = new Uint32Array(I.length); const remap = new Int32Array(P.count);
  for (let i = 0; i < P.count; i++) { const k = P.getX(i).toFixed(4) + ',' + P.getY(i).toFixed(4) + ',' + P.getZ(i).toFixed(4); let v = map.get(k); if (v === undefined) { v = pos.length / 3; map.set(k, v); pos.push(P.getX(i), P.getY(i), P.getZ(i)); } remap[i] = v; }
  for (let i = 0; i < I.length; i++) idx[i] = remap[I[i]]; const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setIndex(new THREE.BufferAttribute(idx, 1)); return o; }
// fit check: product top vs scanned plantar surface
const fitCache = {};
function fitFor(side) {
  const md = footModel(side); if (!md || !state.feet[side]) return null;
  const spec = currentSpec(side), key = JSON.stringify([state.product?.id, state.base, state.sizeMode, state.integrate, state.totalContact, spec.params, state.feet[side].mapId, md.L, archOf(side)]);
  if (fitCache[side]?.key === key) return fitCache[side].v;
  const obj = productObject(side, spec, { display: false, openings: false });
  const geo = obj.isMesh ? obj.geometry : null; let v = null;
  if (geo) { try { v = { md, spec, geo, fit: fitCheck(md, geo, state.product?.model ? { ...spec.params, _model: state.product.model } : spec.params), scanBased: !!scanModel(side) }; } catch (e) { console.warn('fit', e); } }
  fitCache[side] = { key, v }; return v;
}
function renderResult(keepView = true) {
  const p = state.product; if (!p) return show('s-products');
  const f = mainFoot(), spec = currentSpec(), dims = productDims(f.side);
  $('#resultTitle').textContent = p.name; $('#resultSide').textContent = sideName(f.side) + ' · EU ' + dims.eu;
  if ($('#rxSize')) $('#rxSize').textContent = 'EU ' + dims.eu + (Object.keys(state.feet).length > 1 ? '' : ' · ' + sideName(f.side));
  if ($('#rxArch')) $('#rxArch').textContent = state.staff ? R.ARCH_TYPES[spec.archType].short : R.ARCH_FRIENDLY[spec.archType];
  if ($('#rxModel')) $('#rxModel').textContent = p.name.replace(/^Fixifoot\s+/i, '');
  if ($('#rxPrice')) $('#rxPrice').textContent = peso(priceOf(p.id));
  $('#resultSideSeg').classList.toggle('hidden', Object.keys(state.feet).length < 2);
  $$('#resultSideSeg .seg-btn').forEach(b => { const on = b.dataset.s === f.side; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.onclick = () => { state.side = b.dataset.s; state.highlight = null; renderResult(); }; });
  $('#resultSide').textContent = sideName(f.side) + ' · EU ' + dims.eu; requestAnimationFrame(() => window.__fxSyncSegs?.(true));
  renderClinicalPads($('#resReliefRows'), () => renderResult(true));
  { const zt = $('#zonesToggle'); zt.classList.toggle('on', !!state.showZones); zt.setAttribute('aria-pressed', state.showZones ? 'true' : 'false'); }
  const scanEU = sizeFromLength(f.length).eu;
  $('#sizeSel').innerHTML = `<option value="scan">From scan – EU ${scanEU} (foot ${f.length} mm)</option>` + Array.from({ length: 13 }, (_, i) => 35 + i).map(eu => `<option value="${eu}">EU ${eu} · US M ${eu - 33} / W ${eu - 31.5} (${lengthFromEU(eu)} mm)</option>`).join('');
  $('#sizeSel').value = state.sizeMode;
  $('#dimsNote').textContent = `Print outline: ${dims.L} × ${dims.W} mm (foot length + ${dims.L - dims.footL} mm allowance).`;
  $('#archOverride2').value = archOf(f.side);
  $('#integrateWrap').classList.toggle('hidden', p.kind === 'insole' || isShoe(p));
  productViewer ||= new Viewer($('#productViewer'));
  const useTpl = state.base && tplKind(p) && templateCache[state.base];
  $('#templateSel').disabled = !tplKind(p);
  const obj = productObject(f.side, spec);
  applyPrintedTpu(obj); forceMatteBlack(obj, p);
  productViewer.set(obj, keepView && !!productViewer.obj); $('#templateSel').value = tplKind(p) ? state.base : '';
  renderSuggestion(p);
  // colours
  if (isCustomerInsole(p)) { $('#colorRow').innerHTML = materialRowHtml(); $('#strapRow').classList.add('hidden'); const h = $('#colorRow').closest('.card')?.querySelector('.card-title'); if (h && h.lastChild) h.lastChild.textContent = 'Material'; }
  else if (state.design) { renderDesignRows($('#colorRow'), () => renderResult()); $('#strapRow').classList.add('hidden'); }
  else $('#colorRow').innerHTML = 'Colour ' + p.colors.map(c => `<span class="sw ${c === state.color ? 'on' : ''}" data-c="${c}" style="background:${c}"></span>`).join('');
  if (!state.design) $$('#colorRow .sw').forEach(s => s.onclick = () => { state.color = s.dataset.c; renderResult(); });
  if (!state.design) $('#strapRow').classList.toggle('hidden', !p.strapColors);
  if (p.strapColors && !state.design) { $('#strapRow').innerHTML = 'Strap ' + p.strapColors.map(c => `<span class="sw ${c === state.strapColor ? 'on' : ''}" data-c="${c}" style="background:${c}"></span>`).join(''); $$('#strapRow .sw').forEach(s => s.onclick = () => { state.strapColor = s.dataset.c; renderResult(); }); }
  // zone chips
  $('#zoneChips').innerHTML = spec.zones.map(z => `<button class="zchip ${state.highlight?.length === 1 && state.highlight[0] === z.id ? 'on' : ''}" data-z="${z.id}"><i style="background:${z.color}"></i>${state.staff ? z.label : (ZONE_FRIENDLY[z.id] || z.label)}</button>`).join('');
  $$('#zoneChips .zchip').forEach(b => b.onclick = () => { const z = b.dataset.z; state.highlight = state.highlight?.length === 1 && state.highlight[0] === z ? null : [z]; state.showZones = true; $('#zonesToggle').classList.add('on'); renderResult(); });
  // condition cards
  const at = R.ARCH_TYPES[spec.archType];
  renderFeetSummary(spec);
  const cards = [{ id: '_arch', name: 'Your arch: ' + R.ARCH_FRIENDLY[spec.archType], explain: R.ARCH_FRIENDLY_TEXT[spec.archType], zones: ['medialArch', ...(spec.params.medialPost ? ['medialHeel'] : [])] },
    ...spec.conditions.map(id => R.CONDITIONS.find(c => c.id === id))];
  $('#condCards').innerHTML = cards.map(c => { const col = R.ZONES[c.zones[0]]?.color || '#0F6E8C'; const on = state.highlight && state.highlight.join() === c.zones.join();
    return `<div class="ccard ${on ? 'on' : ''}" data-zones="${c.zones.join(',')}" ><b>${R.FRIENDLY[c.id] || c.name}</b> <small class="staff-only muted">${c.id === '_arch' ? '' : c.name}</small><p>${c.explain}</p></div>`; }).join('');
  $$('#condCards .ccard').forEach(el => el.onclick = () => { const zs = el.dataset.zones.split(','); state.highlight = state.highlight?.join() === zs.join() ? null : zs; state.showZones = true; $('#zonesToggle').classList.add('on'); renderResult(); });
  // params table (flash changed values)
  const prev = state.lastParams; state.lastParams = spec.params;
  $('#paramsTable').innerHTML = PARAM_ROWS.map(([label, fn]) => { const v = fn(spec.params), changed = prev && fn(prev) !== v; return `<tr class="${changed ? 'flash' : ''}"><td>${label}</td><td>${v}</td></tr>`; }).join('');
  $('#conflictBox').innerHTML = [...spec.conflicts.map(c => `<div class="alert warn">⚖️ ${c}</div>`), spec.notes.length ? `<div class="alert info"><b>Notes for production</b><ul>${spec.notes.map(n => `<li>${n}</li>`).join('')}</ul></div>` : ''].join('');
}
$('#archOverride2').onchange = e => { state.archOverride[mainFoot().side] = e.target.value; renderResult(); toast('Support updated for ' + R.ARCH_TYPES[e.target.value].short); };
$('#zonesToggle').onclick = () => { state.showZones = !state.showZones; state.highlight = null; $('#zonesToggle').classList.toggle('on', state.showZones); renderResult(); };
const TEMPLATES = { L90: { url: 'assets/templates/fixifoot-L90-full-length-R.stl', full: true }, S90: { url: 'assets/templates/fixifoot-S90-three-quarter-R.stl', full: false } };
const templateCache = {};
async function loadTemplate(id) { if (!templateCache[id]) templateCache[id] = new STLLoader().parse(await (await fetch(TEMPLATES[id].url)).arrayBuffer()); return templateCache[id]; }
function templateGeo(side, spec, display) {
  const t = TEMPLATES[state.base], d = productDims(side);
  return adaptTemplate(templateCache[state.base], { footL: d.footL, W: d.W, params: spec.params, side, fullLengthTemplate: t.full, zones: display ? spec.zones : [], showZones: display && state.showZones, highlight: state.highlight, color: state.color });
}
$('#templateSel').onchange = async e => {
  state.base = e.target.value;
  if (state.base) { try { toast('Loading template…'); await loadTemplate(state.base); } catch (err) { toast('Could not load template: ' + err.message); state.base = ''; } }
  renderResult(false);
};
$('#sizeSel').onchange = e => { state.sizeMode = e.target.value; renderResult(); };
$('#integrateChk').onchange = e => { state.integrate = e.target.checked; renderResult(); };

/* ---------------- order ---------------- */
function priceLines(spec) {
  const p = state.product, pp = spec.params;
  if (state.design) return [[p.name + ' (pair) – your design', priceOf(p.id)]]; // v9: one price per product (₱9,999 for now), add-ons included
  const addons = [pp.metPad && 'Metatarsal pad', pp.heelLift && 'Heel lift', pp.mortonExtension && "Morton's extension", pp.lateralFlange && 'Lateral flange', pp.toeCrest && 'Toe crest', pp.sesamoidCutout && "Dancer's pad", pp.offloadPockets && 'Offloading pockets', pp.dualDensity && 'Dual density'].filter(Boolean);
  const lines = [[p.name + ' (pair)', priceOf(p.id)], ...addons.map(a => [a, R.ADDON_EXAMPLE_PRICE])];
  if (p.kind !== 'insole' && !isShoe(p) && state.integrate) lines.push(['Custom footbed built into sole', 300]);
  return lines;
}
function renderOrder() {
  if (!['L', 'R'].some(s => state.feet?.[s])) {
    const sc = $('#summaryCard'); if (sc) sc.innerHTML = '<p>Please upload a new scan to continue.</p>';
    for (const sel of ['#priceTotal', '#priceLines']) { const e = $(sel); if (e) e.innerHTML = ''; }
    if ($('#orderBtn')) $('#orderBtn').disabled = true;
    return;
  }
  const cur = crmAll().find(x => x.id === state.customerId); if (cur) { $('#custName').value ||= cur.name; $('#custPhone').value ||= cur.phone || ''; $('#custEmail').value ||= cur.email || ''; }
  const pm = $('#payMethod'); if (pm.options.length < 2) pm.innerHTML += VISIT_METHODS.map(m => `<option>${m}</option>`).join('');
  const p = state.product, f = mainFoot(), spec = currentSpec(), sz = sizeFromLength(productDims(longestFoot().side).footL), dims = productDims(f.side);
  const condNames = spec.conditions.map(id => R.CONDITIONS.find(c => c.id === id).name);
  const orderedSides = ['L', 'R'].filter(s => state.feet[s]);
  $('#summaryCard').innerHTML = `<div class="row-between" style="margin-bottom:12px"><b style="font-size:18px">${esc(p.name)}</b><span class="sw${isCustomerInsole(p) ? ' v21-mat-sw' : ''}" style="background:${isCustomerInsole(p) ? MATTE_BLACK : state.color};width:24px;height:24px;min-width:24px;min-height:24px"></span></div>
    ${state.design ? designDl() : ''}<dl>${hasShoeSizeEstimate() ? '<dt>Assessment</dt><dd>Estimated from your shoe size</dd>' : ''}<dt>Feet</dt><dd>${orderedSides.map(s => state.feet[s].source === 'self' ? sideName(s) + ' · from shoe size, scan pending' : sideName(s) + ' (' + (SRC_LABEL[state.feet[s].source] || state.feet[s].source) + ')').join(' + ')}</dd><dt>Size</dt><dd>EU ${sz.eu} · US M ${sz.usM} / W ${sz.usW}</dd>
    <dt>Arch support</dt><dd>${state.staff ? R.ARCH_TYPES[spec.archType].short : R.ARCH_FRIENDLY[spec.archType]}</dd>
    <dt class="staff-only">Print outline</dt><dd class="staff-only">${dims.L} × ${dims.W} mm</dd>
    <dt class="staff-only">Material</dt><dd class="staff-only">TPU ${spec.params.shore}${spec.params.dualDensity ? ' + soft top' : ''}</dd>
    <dt class="staff-only">Arch / heel cup</dt><dd class="staff-only">${spec.params.archHeight} / ${spec.params.heelCupDepth} mm</dd>
    <dt class="staff-only">Posting</dt><dd class="staff-only">${spec.params.medialPost ? 'medial ' + spec.params.medialPost + '°' : spec.params.lateralWedge ? 'lateral ' + spec.params.lateralWedge + '°' : 'none'}</dd>
    <dt class="staff-only">Conditions</dt><dd class="staff-only">${condNames.length ? condNames.join(', ') : 'none selected'}</dd></dl>
    ${spec.params.referClinician ? '<div class="alert warn">We recommend checking with a podiatrist or doctor before and after fitting.</div>' : ''}`;
  const lines = priceLines(spec), total = lines.reduce((s, l) => s + l[1], 0);
  $('#priceTotal').textContent = peso(total);
  $('#priceLines').innerHTML = lines.map(l => `<div class="row-between"><span>${l[0]}</span>${lines.length === 1 ? '' : `<span>${peso(l[1])}</span>`}</div>`).join('') + (state.design ? '<p>Includes your custom fit and all support features. Pay at the counter: cash, GCash, Maya, card or bank transfer.</p>' : '<p>Estimate – final price confirmed by our staff.</p>');
  $('#priceTag').classList.toggle('hidden', !!state.design);
}
function download(name, data, type) { const blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/octet-stream' }); downloadBlob(blob, name, type).then(how => { if (how === 'shared') toast('Choose “Save to Files” in the share sheet'); }).catch(e => toast('Could not save ' + name + ': ' + e.message, 4000)); }
/* ---------------- production export (shared by order + staff dashboard) ---------------- */
const newOrderId = () => 'FXF-' + Date.now().toString(36).toUpperCase();
function ensureProduct() { if (!state.product) { state.product = (is2xx(window.__fixiV21Analysis?.status) && ['L','R'].some(s => state.feet?.[s]?.source === 'file') ? recommendedRunProduct() : null) || R.PRODUCTS.find(x => x.id === 'fullcontact'); state.color = state.product.colors[0]; } return state.product; }
function buildStl(side, id) {
  const p = ensureProduct(), sp = currentSpec(side), md = isShoe(p) ? shoeData(side).md : scanModel(side);
  const useTpl = !!(state.base && tplKind(p) && templateCache[state.base]);
  const name = `${id}-${p.id}-${p.kind === 'insole' ? 'insole' : 'sole'}-${sideName(side).toLowerCase()}${NEEDS_SCAN_SRC.includes(state.feet[side]?.source) ? '-APPROX' : ''}.stl`;
  if (md && (useTpl || p.kind === 'insole' || state.integrate || isShoe(p))) {
    // scan-accurate path: total-contact sole / morphed template, converted to Z-up, Z=0, outward normals
    const obj = productObject(side, sp, { display: false, openings: true }), A = obj.userData?.anchors;
    const pts = A && p.kind === 'flipflop' ? [A.post, A.endM, A.endL] : A && p.kind === 'slide' ? [A.endM, A.endL] : [];
    const eng = engraveSingle(mergeForCsg(obj.geometry), p);
    const pr = toPrintable(eng.geo, pts), fv = fitFor(side);
    if (eng.info && !eng.info.error) { const c = ensureClosed(pr.geometry); pr.geometry = c.geo; eng.info.watertightCheck = c.fixed >= 0; if (c.fixed > 0) eng.info.sliverCleanups = (eng.info.sliverCleanups || 0) + c.fixed; }
    const info = { file: name, side: sideName(side), units: 'mm', zUp: true, restsOnZ0: true, flatBottomZ0: !useTpl, watertight: true,
      base: useTpl ? `template ${state.base} morphed to scan (piecewise u-warp heel/arch/ball/toe + width + Z conform)` : 'total-contact sole from 2 mm plantar map',
      totalContact: true, fromScan: true, archFillPct: sp.params.archFill ?? 100, ...pr.stats,
      allowanceMm: ALLOW[p.kind] || ALLOW.insole, lastLengthMm: lastLenFor(p.kind),
      landmarks: { footLengthMm: md.L, ballWidthMm: md.W, heelWidthMm: md.heelW, archApexPct: Math.round(md.archU * 100), archHeightMm: md.archH, ballLinePct: Math.round(md.ballU * 100), toeGapDetected: md.toeGap.detected },
      fit: fv ? { verdict: fv.fit.verdict, ...fv.fit.stats, placementTilt: fv.fit.tilt, modifiedZones: fv.fit.modStats.map(m => ({ name: m.name, meanGapMm: m.mean, areaCm2: m.areaCm2 })) } : null };
    if (obj.userData?.openings) info.openings = obj.userData.openings;
    if (eng.info) info.engraving = eng.info;
    if (pts.length) info.strapHolesMm = Object.fromEntries((p.kind === 'flipflop' ? ['toePost', 'medialStrap', 'lateralStrap'] : ['medialStrapEdge', 'lateralStrapEdge']).map((k, i) => [k, { x: +pr.points[i].x.toFixed(1), y: +pr.points[i].y.toFixed(1), zTop: +pr.points[i].z.toFixed(1) }]));
    eng.geo.computeBoundingBox(); const fb = eng.geo.boundingBox; info.printFrame = { side, cx: +((fb.min.x + fb.max.x) / 2).toFixed(2), cz: +((fb.min.z + fb.max.z) / 2).toFixed(2), y0: +fb.min.y.toFixed(2), sizeMm: pr.stats.sizeMm };
    return { name, info, data: tagStlFrame(new STLExporter().parse(new THREE.Mesh(pr.geometry), { binary: true }), info.printFrame) };
  }
  const d = productDims(side);
  const solid = useTpl ? (() => { const g = templateGeo(side, sp, false); const m = new THREE.Mesh(g); m.userData.stats = { ...g.userData.stats }; return m; })()
    : buildPrintableSole(p, { L: d.L, W: d.W, params: sp.params, side, integrate: p.kind === 'insole' || state.integrate, openings: openingsFor(p) });
  let engInfo = null;
  if (!useTpl && designText()) { // v9: engrave in the Y-up frame, then back to Z-up / Z=0
    const g0 = mergeForCsg(solid.geometry); g0.rotateX(-Math.PI / 2); const r = engraveSingle(g0, p); engInfo = r.info;
    if (r.info && !r.info.error) { const g1 = r.geo; g1.rotateX(Math.PI / 2); g1.computeBoundingBox(); g1.translate(0, 0, -g1.boundingBox.min.z); const c = ensureClosed(g1); r.info.watertightCheck = c.fixed >= 0; if (c.fixed > 0) r.info.sliverCleanups = (r.info.sliverCleanups || 0) + c.fixed; solid.geometry = c.geo; }
  }
  const info = { file: name, ...(engInfo ? { engraving: engInfo } : {}), side: sideName(side), totalContact: false, units: 'mm', zUp: true, restsOnZ0: true, flatBottomZ0: !useTpl, base: useTpl ? 'template ' + state.base + ' (uniform scale)' : 'parametric', fromScan: !!state.feet[side], ...solid.userData.stats, ...(solid.userData.openings ? { openings: solid.userData.openings } : {}) };
  return { name, info, data: new STLExporter().parse(solid, { binary: true }) };
}
// v15.1: the binary STL header (80 bytes) carries where the print-frame insole sits on the scan, so an STL edited in CAD and
// re-imported (or returned by the engine in the print frame) is placed exactly instead of by shape search
function tagStlFrame(dv, f) { try { const t = ('FIXIFOOT-FRAME1 ' + f.side + ' ' + f.cx + ' ' + f.cz + ' ' + f.y0).slice(0, 79), u = new Uint8Array(dv.buffer, dv.byteOffset, 80); u.fill(32); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); } catch (e) { console.warn('stl tag', e); } return dv; }
function buildSpec(id, stlInfos = []) {
  const p = ensureProduct(), feet = Object.keys(state.feet);
  const perFoot = feet.map(s => { const sp = currentSpec(s); return { side: sideName(s), fitting: fitSummary(sp.fitting), scan: { ...state.feet[s], map: state.feet[s].map ? `${state.feet[s].map.nx}×${state.feet[s].map.nz} plantar height map @ ${state.feet[s].map.res} mm (stored)` : null, plantar: undefined }, totalContact: !!sp.totalContact, archType: sp.archType, params: sp.params, clinicalRationale: R.rationale(sp, { totalContact: sp.totalContact, scanArchH: sp.scanArchH }).map(r => ({ title: r.title, value: r.value, why: r.why, sources: r.refs.map(x => x.url) })), zones: sp.zones.map(z => ({ id: z.id, label: z.label, reasons: z.reasons })), notes: sp.notes, conflicts: sp.conflicts }; });
  const spec = currentSpec(), lines = priceLines(spec);
  return { orderId: id, brand: 'Fixifoot Philippines', feetSource: Object.fromEntries(feet.map(s => [sideName(s), SRC_LABEL[state.feet[s].source] || state.feet[s].source])), testData: feet.some(s => ['sample', 'demo'].includes(state.feet[s].source)) || undefined, scanPending: needsScanFeet() || undefined, fitWarning: needsScanFeet() ? 'Approximate fit – scan recommended. Built from measurements (shoe size / foot length), not from a 3D scan.' : undefined, createdAt: new Date().toISOString(), product: { id: p.id, name: p.name, color: state.color, strapColor: state.strapColor || null, footbedIntegrated: p.kind === 'insole' || state.integrate, base: state.base || 'parametric', openings: openingsFor(p) && !(state.base && tplKind(p)) ? { ...OPENING_PRESETS[openingsFor(p).mode][state.openings.density], ...openingsFor(p) } : null },
    size: sizeFromLength(longestFoot().length), questionnaire: state.answers, questionnaireRaw: state.qa, conditions: spec.conditions, feet: perFoot,
    examplePrice: { currency: 'PHP', lines, total: lines.reduce((s, l) => s + l[1], 0), note: state.design ? 'product price (configurable per product)' : 'estimate' },
    design: state.design ? designSummary() : null,
    price: { currency: 'PHP', amount: lines.reduce((s, l) => s + l[1], 0), perProduct: state.design ? priceOf(p.id) : null },
    footwear: isShoe(p) ? Object.fromEntries(Object.keys(state.feet).map(s => { const r = dualPrint(s); return [sideName(s), r ? { envelope: r.dv.stats.footwear?.envelope, solePlacement: r.bed, parts: r.dv.stats.footwear?.parts, printTimeEstimate: r.estimate } : null]; })) : undefined,
    dualMaterial: p.dual ? { look: p.dual.look, bodies: p.dual.bodies.map(b => ({ id: b.id, name: b.name, material: b.material, color: b.color, colorName: b.colorName, extruder: b.extruder, infill: b.infill })), files: '2-material 3MF (both bodies assembled in place) + one STL per body; single-STL export kept' } : null,
    print: p.print ? { model: p.name, ...p.print, printer: 'e.g. Creality K1C (220×220 bed – place insole diagonally)', note: 'Verify in the slicer before printing' } : { material: 'TPU ' + spec.params.shore, infill: spec.params.infill, walls: 3, nozzleTempC: '220-235', printer: 'e.g. Creality K1C (220×220 bed – place insole diagonally)', note: 'Verify in the slicer before printing' },
    model: p.model ? { id: p.id, name: p.name, tagline: p.tagline, geometry: { ...p.model, recesses: (p.model.recesses || []).map(r => ({ ...r })) }, forcedParams: p.params, smoothToes: true } : null,
    recommended: recommendNow(),
    stlFiles: stlInfos,
    stlNotes: [isShoe(p) ? `STL = complete scan-fitted sole (one piece). Production files: 2-material 3MF (95A base + 85A top) + one STL per body (${p.dual.extras.map(e => e.name).join(', ')}).` : p.kind === 'flipflop' ? 'STL = sole/footbed only. Strap and toe post are separate parts.' : p.kind === 'slide' ? 'STL = sole/footbed only. Lattice upper is a separate part.' : 'STL = full insole solid.',
      openingMode(p) && openingsFor(p) && !(state.base && tplKind(p)) ? (openingMode(p) === 'holes' ? `Ventilation holes are REAL through-holes in the STL (Ø ${state.openings.d || 3.5} mm, ${OPENING_PRESETS.holes[state.openings.density].label}); heel cup, arch support and edge margin kept solid.` : `Lattice openings are REAL through-openings in the sole STL (${OPENING_PRESETS.lattice[state.openings.density].label}); solid rim and strap-anchor areas.`) : openingMode(p) ? (state.base && tplKind(p) ? 'Template base selected: ventilation holes are not cut into template models – use the parametric / scan sole for real holes.' : 'Openings switched off by staff: solid sole.') : null, state.base ? 'Template-based STL keeps the curved bottom of the original Fixifoot model.' : 'Parametric STL has a flat bottom on Z=0.'].filter(Boolean),
    disclaimer: 'Comfort product, not a medical diagnosis. See a podiatrist for diabetes or pain.' };
}
$('#sendBtn').onclick = () => {
  checkRunConfiguration();
  const warningBlock=currentWarningBlock();
  if(warningBlock){toast(warningBlock,4500);return;}
  const fit = currentFitGate();
  if (!fit.ok) {
    if ($('#sendBtn')) $('#sendBtn').disabled = true;
    toast(fit.reason,4500);
    return;
  }
  if ($('#sendBtn').disabled || $('#orderBtn')?.disabled) return;
  if (['L', 'R'].some(s => state.feet[s]?.source === 'file')) {
    const g = engineJobInfo();
    if (pendingRescans().length || analysisKind() !== 'ok' || !g.p || g.pending || (g.legacy || !g.printOk) || !currentFitGate().ok) {
      updateOrderGate(); return;
    }
  }
  const id = newOrderId(), stls = Object.keys(state.feet).map(s => buildStl(s, id)), spec = buildSpec(id, stls.map(s => s.info));
  { const g = engineJobInfo(); if (Object.keys(g.jobs).length) spec.engineJob = { job_id: g.jobId, model: g.model, jobs: g.jobs }; }
  download(`${id}-spec.json`, JSON.stringify(spec, null, 2), 'application/json');
  stls.forEach((s, i) => setTimeout(() => download(s.name, s.data, 'model/stl'), 500 * (i + 1)));
  toast(`Order ${id}: spec + ${stls.length} STL file(s) downloaded`, 4000);
  recordOrder(id, 'production', spec, stls);
};
$('#orderBtn').onclick = () => {
  checkRunConfiguration();
  if(state.staff&&currentWarningBlock()){toast(currentWarningBlock(),4500);return;}
  if ($('#orderBtn').disabled) return;
  if (['L', 'R'].some(s => state.feet[s]?.source === 'file')) {
    const g = engineJobInfo();
    if (pendingRescans().length || analysisKind() !== 'ok' || !g.p || g.pending || (g.legacy || !g.printOk) || !currentFitGate().ok) {
      updateOrderGate(); return;
    }
  }
  const name = $('#custName').value.trim(), phone = $('#custPhone').value.trim(), email = $('#custEmail').value.trim();
  if (!name) { toast('Please enter your name'); $('#custName').focus(); return; }
  const cleanPhone = phone.replace(/[\s\-().]/g, '');
  if (!/^(?:\+63|0)9\d{9}$/.test(cleanPhone)) { toast('Please enter a valid Philippine mobile number (e.g. 0917 123 4567)'); $('#custPhone').focus(); return; }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Please check your email address'); $('#custEmail').focus(); return; }
  const id = newOrderId(), cust = saveCurrentCustomer(name, phone, email); recordOrder(id, state.staff ? 'staff' : 'customer', null, [], null);
  if (state.staff) { const sp = scanPayFromForm(); if (sp.amount != null || sp.status === 'paid' || sp.method) { const v = (cust.visits || []).slice().sort((a, b) => new Date(b.date) - new Date(a.date))[0]; if (v) { v.payment = sp; saveVisit(cust.id, v); } } }
  lastOrder = { customerId: state.customerId, orderId: id }; $('#thanksNo').textContent = 'Order no. ' + id; $('#thanksScan').classList.toggle('hidden', !needsScanFeet());
  $('#thanks').classList.remove('hidden');
  const cf = $('#confetti'); if (cf) cf.innerHTML = '';
  const sc = document.querySelector('#thanks .t-success-check'); if (sc) sc.setAttribute('data-state', 'in');
};
$('#thanksDone').onclick = () => $('#thanks').classList.add('hidden');
let lastOrder = null;
function scanPayFromForm() { const a = $('#payAmount').value; return { amount: a === '' ? null : Math.max(0, Math.round(+a * 100) / 100), status: $('#payPaid').checked ? 'paid' : 'unpaid', method: $('#payMethod').value || null }; }
function payFromForm() { return { method: $('#payMethod').value || null, paid: $('#payPaid').checked, discount: Math.max(0, Math.round(+$('#payDiscount').value || 0)), notes: $('#payNotes').value.trim() || null, staffName: staffName() || null }; }
$$('#thanksReceipt [data-rc]').forEach(b => b.onclick = () => { const c = lastOrder && crmAll().find(x => x.id === lastOrder.customerId), o = c?.orders?.find(x => x.id === lastOrder.orderId); if (!o) return toast('Order not found'); receiptAction(b.dataset.rc, c, o); });
$('#restartBtn').onclick = () => { location.reload(); };

/* ---------------- staff mode (PIN) + banner ---------------- */
const STAFF_PIN = String(window.FIXI_STAFF_PIN || '1234'); // offline fallback PIN (only used when the cloud is unreachable / not configured) – set window.FIXI_STAFF_PIN in config.js
function renderBanner() {
  const onStaffScreen = $('#s-staff').classList.contains('active');
  $('#modeBanner').innerHTML = state.staff
    ? `<span class="mb-label">STAFF VIEW${Cloud.configured ? (cloudOn() ? ' · ☁️' : ' · offline') : ''}</span>${onStaffScreen ? '' : '<button class="primary" id="mbDash">Staff dashboard</button>'}<button id="mbCust">Customer view</button>`
    : `<span class="mb-label">Customer view</span><button id="mbStaff">Switch to staff view</button>`;
  $('#mbDash') && ($('#mbDash').onclick = () => show(window.FixiWizard ? 's-wiz' : 's-staff'));
  $('#mbCust') && ($('#mbCust').onclick = () => setStaff(false));
  $('#mbStaff') && ($('#mbStaff').onclick = askPin);
  $('#staffBtn').textContent = state.staff ? 'Customer view' : 'Staff view';
}
function setStaff(on) {
  state.staff = on; document.body.classList.toggle('staff', on); sessionStorage.setItem('fxStaff', on ? '1' : '0');
  try { if (on && Cloud.ready) localStorage.setItem('fxStaffCloud', '1'); else if (!on) localStorage.setItem('fxStaffCloud', '0'); } catch (e) {}
  syncTestMode();
  if (on) { $('#sheet').classList.add('hidden'); toast('Staff view on'); show(window.FixiWizard ? 's-wiz' : 's-staff'); }
  else { toast('Customer view'); if ($('#s-staff').classList.contains('active')) { state.history = state.history.filter(h => h !== 's-staff'); show(state.history[state.history.length - 1] || 's-welcome', false); } else { const act = document.querySelector('.screen.active'); if (act && onEnter[act.id] && !['s-scan', 's-wiz'].includes(act.id)) onEnter[act.id](); } }
  renderBanner();
  refreshStaffBanners();
}
async function askPin() {
  if (!Cloud.configured) return askPinLocal('Cloud sync is not set up on this device – offline mode. Customers and orders stay on this device.');
  if (Cloud.session && Cloud.ready) { $('#sheet').classList.add('hidden'); setStaff(true); return; }
  if (navigator.onLine !== false && Cloud.client) { sheet('<h3>🛠 Staff</h3><p class="muted">Connecting to the Fixifoot cloud…</p>'); if (await pingCloud()) return askLogin(); }
  askPinLocal('☁️ The Fixifoot cloud is unreachable right now (no internet?). Offline staff access with the shop PIN: customers and orders are saved on this device and can be uploaded from Customers when the cloud is back.');
}
function askLogin() {
  if (Cloud.session && Cloud.ready) { $('#sheet').classList.add('hidden'); setStaff(true); return; }
  const inp = 'style="width:100%;font-size:17px;padding:12px;border-radius:12px;border:2px solid #e2e9f1;margin:4px 0"';
  if (Cloud.session && !Cloud.ready) {
    sheet(`<h3>⏳ Waiting for approval</h3><p class="muted">You are signed in as <b>${esc(Cloud.session.user.email)}</b>, but an admin has not approved this staff account yet. Customer data stays hidden until then.</p><button class="btn primary big" id="lgRetry">Check again</button><button class="btn ghost" id="lgOut">Sign out</button>`);
    $('#lgRetry').onclick = async () => { await signOut().catch(() => {}); askLogin(); toast('Please sign in again'); };
    $('#lgOut').onclick = async () => { await signOut(); $('#sheet').classList.add('hidden'); };
    return;
  }
  sheet(`<h3>🛠 Staff sign in</h3><p class="muted small">Staff accounts are stored in Fixifoot's secure cloud. Customers don't need to sign in.</p>
    <input id="lgEmail" type="email" autocomplete="username" placeholder="Email" ${inp}><input id="lgPass" type="password" autocomplete="current-password" placeholder="Password" ${inp}>
    <input id="lgName" placeholder="Your name (for new accounts)" class="hidden" ${inp}>
    <p class="tiny" id="lgMsg" style="min-height:1.2em"></p>
    <button class="btn primary big" id="lgIn">Sign in</button>
    <div class="crm-actions"><button class="btn ghost" id="lgUp">Create staff account</button><button class="btn ghost" id="lgForgot">Forgot password</button></div>
    <p class="tiny muted">New accounts must confirm their email and be approved by an admin.</p>`);
  const msg = (t, bad) => { $('#lgMsg').textContent = t; $('#lgMsg').style.color = bad ? '#c0392b' : '#0a7d3b'; };
  const vals = () => ({ email: $('#lgEmail').value.trim(), pass: $('#lgPass').value });
  const go = async () => { const { email, pass } = vals(); if (!email || !pass) return msg('Enter email and password', true); msg('Signing in…');
    try { const p = await signIn(email, pass); if (!Cloud.ready) { msg(p ? 'Account pending admin approval.' : 'No staff profile found.', true); return; } $('#sheet').classList.add('hidden'); setStaff(true); }
    catch (e) { if (/fetch|network|Failed/i.test(e.message) && !(await pingCloud())) return askPin(); msg(e.message, true); } };
  $('#lgIn').onclick = go; $('#lgPass').onkeydown = e => e.key === 'Enter' && go();
  $('#lgUp').onclick = async () => { const nm = $('#lgName'); if (nm.classList.contains('hidden')) { nm.classList.remove('hidden'); $('#lgUp').textContent = 'Create account now'; return msg('Enter email, a password (8+ chars) and your name'); }
    const { email, pass } = vals(); if (!email || pass.length < 8) return msg('Email and a password of 8+ characters needed', true);
    try { const r = await signUp(email, pass, nm.value.trim()); msg(r.needsConfirm ? 'Check your email to confirm, then ask an admin to approve you.' : 'Account created – waiting for admin approval.'); } catch (e) { msg(e.message, true); } };
  $('#lgForgot').onclick = async () => { const { email } = vals(); if (!email) return msg('Enter your email first', true); try { await resetPassword(email); msg('Password reset email sent.'); } catch (e) { msg(e.message, true); } };
  setTimeout(() => $('#lgEmail').focus(), 50);
}
function askPinLocal(note) {
  sheet(`<h3>🛠 Staff view (offline)</h3><p class="alert warn small">${esc(note)}</p><input id="pinIn" type="password" inputmode="numeric" maxlength="6" placeholder="Enter PIN" style="width:100%;font-size:22px;padding:14px;border-radius:14px;border:2px solid #e2e9f1;text-align:center;letter-spacing:6px"><button class="btn primary big" id="pinOk">Open staff dashboard</button>`);
  const ok = () => { if ($('#pinIn').value === STAFF_PIN) { $('#sheet').classList.add('hidden'); setStaff(true); } else { $('#pinIn').value = ''; $('#pinIn').placeholder = 'Wrong PIN'; } };
  $('#pinOk').onclick = ok; $('#pinIn').onkeydown = e => e.key === 'Enter' && ok(); setTimeout(() => $('#pinIn').focus(), 50);
}
$('#staffBtn').onclick = () => (state.staff ? setStaff(false) : askPin());

/* ---------------- staff dashboard ---------------- */
let staffViewer;
function loadDemoCustomer() {
  if (!state.staff || !testMode()) return;
  makeSampleFoot('R'); makeSampleFoot('L');
  state.qa = { pain: ['heel', 'ball'], toes: ['none'], diabetes: 'no', shoewear: 'inner', standing: '8+', activity: 'moderate', weight: '60-90', other: ['none'] };
  ensureProduct(); recompute(); renderStaff(false);
}
$('#loadDemoBtn').onclick = loadDemoCustomer;
$('#emptyScanBtn').onclick = () => $('#crmNewBtn').click();
function renderStaff(keepView = true) {
  $('#approxWarn')?.classList.toggle('hidden', !needsScanFeet());
  renderSettings(); syncTestMode();
  const has = Object.keys(state.feet).length > 0;
  $('#staffEmpty').classList.toggle('hidden', has); $('#staffBody').classList.toggle('hidden', !has);
  if (!has) return;
  recompute(); const p = ensureProduct();
  if (!state.feet[state.side]) state.side = Object.keys(state.feet)[0];
  const side = state.side, f = state.feet[side], spec = currentSpec(side), d = productDims(side);
  $$('#staffSideSeg .seg-btn').forEach(b => { b.classList.toggle('active', b.dataset.s === side); b.onclick = () => { state.side = b.dataset.s; state.highlight = null; renderStaff(); }; });
  renderFitReport(side, spec);
  // customer
  $('#staffCustomer').innerHTML = `<dl class="summary"><dt>Feet</dt><dd>${['L', 'R'].map(s => state.feet[s] ? `${sideName(s)} ${state.feet[s].length}×${state.feet[s].width} mm (${SRC_LABEL[state.feet[s].source] || state.feet[s].source})` : `${sideName(s)}: not scanned`).join('<br>')}</dd>
    <dt>Size</dt><dd>EU ${sizeFromLength(longestFoot().length).eu}</dd><dt>Diabetes</dt><dd>${state.answers.diabetes}</dd><dt>On feet</dt><dd>${state.answers.standing} h</dd><dt>Activity</dt><dd>${state.answers.activity}</dd><dt>Weight</dt><dd>${state.answers.weight}</dd></dl>`;
  // arch
  $('#staffArch').innerHTML = ['L', 'R'].filter(s => state.feet[s]).map(s => `<div class="row-between" style="margin:6px 0"><b>${sideName(s)}</b><span class="tiny muted">scan: ${R.ARCH_TYPES[state.feet[s].archType].short} · CSI ${state.feet[s].csi}% · AHI ${state.feet[s].ahi}</span></div>
    <select data-side="${s}" class="staffArchSel">${Object.entries(R.ARCH_TYPES).map(([k, v]) => `<option value="${k}" ${archOf(s) === k ? 'selected' : ''}>${v.label}${state.archOverride[s] === k ? ' (override)' : ''}</option>`).join('')}</select>`).join('');
  $$('.staffArchSel').forEach(sel => sel.onchange = () => { state.archOverride[sel.dataset.side] = sel.value; renderStaff(); toast(sideName(sel.dataset.side) + ': ' + R.ARCH_TYPES[sel.value].short); });
  // problems
  $('#staffProblems').innerHTML = spec.conditions.length ? spec.conditions.map(id => { const c = R.CONDITIONS.find(x => x.id === id), src = state.sources[id]; const zs = c.zones.join(',');
    return `<button class="zchip" data-zones="${zs}"><i style="background:${R.ZONES[c.zones[0]]?.color || '#0099ff'}"></i>${c.name}<span class="badge-src ${src}">${src}</span></button>`; }).join('') : '<span class="muted">No problems detected or selected.</span>';
  $$('#staffProblems .zchip').forEach(b => b.onclick = () => { const zs = b.dataset.zones.split(','); state.highlight = state.highlight?.join() === zs.join() ? null : zs; renderStaff(); });
  renderConditions();
  // product + template
  $('#staffProduct').innerHTML = R.PRODUCTS.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${x.name}</option>`).join('');
  $('#staffTemplate').value = tplKind(p) ? state.base : ''; $('#staffTemplate').disabled = !tplKind(p);
  const om = openingMode(p); $('#openWrap').classList.toggle('hidden', !om);
  const rec = recommendNow(), pp = spec.params;
  $('#modelInfo').innerHTML = `<p class="tiny">⭐ Rule engine recommends: <b>${esc(R.PRODUCTS.find(x => x.id === rec.id)?.name || rec.id)}</b> – ${esc(rec.why)}${rec.id !== p.id ? ` <button class="linkbtn tiny" id="useRec">use it</button>` : ''}</p>` + (p.model ? `${p.preview ? `<figure class="print-prev"><img src="${p.preview}" alt="${['everyday','sport','work'].includes(p.id) ? 'Matte-black TPU render' : 'Actual print preview'} – ${esc(p.name)}"><figcaption class="tiny muted">${['everyday','sport','work'].includes(p.id) ? 'Matte-black TPU, single piece' : 'Actual print preview (rendered from the real STL) · customer card uses an illustration'}</figcaption></figure>` : ''}<table class="params"><tr><td colspan="2"><b>Model geometry</b></td></tr>
    <tr><td>Thickness</td><td>${p.model.heelT} mm heel → ${p.model.foreT} mm forefoot${p.model.scaleWithSize ? ' (scaled by foot length)' : ''}</td></tr><tr><td>Length</td><td>${p.model.length === '3/4' ? '3/4 (ends ' + (p.model.frontMm ?? 6) + ' mm past met-head line)' : 'full length'}</td></tr>
    <tr><td>Arch</td><td>${p.model.archBoost ? '+' + p.model.archBoost + ' mm strong arch' : 'scan arch'} · fill ${pp.archFill ?? 100}%</td></tr><tr><td>Heel cup</td><td>${pp.heelCupDepth} mm</td></tr>
    <tr><td>Zones</td><td>${[(p.model.recesses || []).map(r => r.label + ' (' + r.depth + ' mm)').join(', '), pp.metPad && 'met pad', p.model.openings && 'ventilation holes', 'smooth toe area'].filter(Boolean).join(' · ')}</td></tr><tr><td>Edges</td><td>${p.model.rim} mm rounded rim</td></tr>
    <tr><td colspan="2"><b>TPU print settings</b></td></tr><tr><td>Material</td><td>${esc(p.print.base)}</td></tr><tr><td>Top layer</td><td>${esc(p.print.top)}</td></tr>
    <tr><td>Infill</td><td>${esc(p.print.pattern)} ${esc(p.print.infill)} · ${p.print.walls} walls · ${p.print.topLayers}/${p.print.bottomLayers} top/bottom · ${esc(p.print.layer)}</td></tr>
    ${p.print.zones.map(z => `<tr><td>${esc(z.zone)}</td><td>${esc(z.infill)} – ${esc(z.why)}</td></tr>`).join('')}
    <tr><td>Temps / speed</td><td>nozzle ${esc(p.print.nozzleC)} °C · bed ${esc(p.print.bedC)} °C · ${esc(p.print.speed)}</td></tr><tr><td>Note</td><td>${esc(p.print.notes)}</td></tr></table>` : '');
  const ur = $('#useRec'); if (ur) ur.onclick = () => { const pr = R.PRODUCTS.find(x => x.id === rec.id); state.product = pr; state.color = pr.colors[0]; state.strapColor = pr.strapColors?.[0]; if (state.design) { state.design.productId = pr.id; state.design.changedBy = 'staff'; applyDesign(); } renderStaff(false); };
  if (om) {
    $('#openLbl').textContent = om === 'holes' ? 'Real ventilation holes (cut into the STL)' : 'Real lattice openings (cut into the STL)';
    $('#openChk').checked = state.openings.on;
    $('#openDensity').innerHTML = Object.entries(OPENING_PRESETS[om]).map(([k, v]) => `<option value="${k}" ${k === state.openings.density ? 'selected' : ''}>${v.label}</option>`).join('');
    $('#openDensity').disabled = !state.openings.on;
    $('#openDiaWrap').classList.toggle('hidden', om !== 'holes');
    $('#openDia').innerHTML = HOLE_DIAMETERS.map(d => `<option value="${d}" ${+d === +(state.openings.d || 3.5) ? 'selected' : ''}>Ø ${d} mm</option>`).join(''); $('#openDia').disabled = !state.openings.on;
  }
  // 3D with zones
  staffViewer ||= new Viewer($('#staffViewer'));
  const useTpl = state.base && tplKind(p) && templateCache[state.base];
  const obj = productObject(side, spec, { zonesOn: true });
  staffViewer.set(obj, keepView && !!staffViewer.obj);
  if (om) { let st = null; obj.traverse?.(o => { if (o.userData?.openings) st = o.userData.openings; }); if (!st && obj.userData?.openings) st = obj.userData.openings;
    $('#openInfo').innerHTML = useTpl ? '⚠️ Not cut into template models – choose the parametric model for real openings.' : !state.openings.on ? 'Off – solid sole in preview and STL.' : st ? `${st.openings} ${om === 'holes' ? 'holes' : 'cells'} · open area ${st.openAreaPct}% · min wall ${st.minWallBetweenOpeningsMm ?? '–'} mm · rim ≥ ${st.minRimMm ?? '–'} mm · ${st.triangles.toLocaleString()} triangles` : ''; }
  $('#staffZoneChips').innerHTML = spec.zones.map(z => `<button class="zchip ${state.highlight?.length === 1 && state.highlight[0] === z.id ? 'on' : ''}" data-z="${z.id}"><i style="background:${z.color}"></i>${z.label}</button>`).join('');
  $$('#staffZoneChips .zchip').forEach(b => b.onclick = () => { const z = b.dataset.z; state.highlight = state.highlight?.length === 1 && state.highlight[0] === z ? null : [z]; renderStaff(); });
  // params + conflicts
  $('#staffParams').innerHTML = `<tr><td><b>${sideName(side)} foot</b></td><td>${R.ARCH_TYPES[spec.archType].short}</td></tr>` + PARAM_ROWS.map(([label, fn]) => `<tr><td>${label}</td><td>${fn(spec.params)}</td></tr>`).join('') + `<tr><td>Print outline</td><td>${d.L} × ${d.W} mm</td></tr>`;
  $('#staffConflicts').innerHTML = [...spec.conflicts.map(c => `<div class="alert warn">⚖️ ${c}</div>`), spec.notes.length ? `<div class="alert info"><b>Notes for production</b><ul>${spec.notes.map(n => `<li>${n}</li>`).join('')}</ul></div>` : ''].join('');
  const cust = crmAll().find(x => x.id === state.customerId);
  $('#staffOrderTag').textContent = cust ? '👤 ' + cust.name : 'Not saved';
  $('#tcWrap').classList.remove('hidden'); $('#tcChk').checked = state.totalContact;
  $('#afWrap').classList.toggle('hidden', !spec.totalContact);
  $('#afRange').value = spec.params.archFill ?? 100; $('#afVal').textContent = (spec.params.archFill ?? 100) + '%' + (state.archFill == null ? ' (auto by condition)' : ' (staff)');
  const fv = fitFor(side), fs = fv?.fit.stats;
  $('#fitBadge').className = 'fit-badge ' + (fv ? fv.fit.verdict.toLowerCase() : 'na');
  $('#fitBadge').innerHTML = fv && fs ? `<b>${fv.fit.verdict}</b> mean gap ${fs.meanAbs} mm · ${fs.within1}% within 1 mm${fv.scanBased ? '' : ' · generic model'}` : 'Fit check n/a';
  $('#alignBtn').classList.toggle('hidden', !state.rawScans[side]);
  $('#staffRationale').innerHTML = R.rationale(spec, { totalContact: spec.totalContact, scanArchH: spec.scanArchH, length: useTpl && state.base === 'S90' ? '3/4 (sulcus) length – template S90' : p.kind === 'insole' ? 'full length' : 'full sole' }).map(r => `<div class="rat"><div class="row-between"><b>${r.title}</b><span class="tag">${r.value}</span></div><p>${r.why}</p>${r.refs.length ? `<small>Source: ${r.refs.map(x => `<a href="${x.url}" target="_blank" rel="noopener">${x.short}</a>`).join(' · ')}</small>` : ''}</div>`).join('');
  renderStaffDesign();
  $('#dualCard').classList.toggle('hidden', !p.dual); $('#twoMatChk').checked = state.twoMat;
  if (p.dual) { const dv = dualFor(side, spec); $('#dualInfo').innerHTML = dv ? `<p><b>${esc(p.dual.look)}</b></p><table class="params">${p.dual.bodies.map(b => `<tr><td><span class="sw" style="background:${b.color};width:14px;height:14px;display:inline-block;vertical-align:middle"></span> Extruder ${b.extruder}</td><td>${esc(b.name)} – ${esc(b.material)} (${esc(b.colorName)}), infill ${esc(b.infill)}</td></tr>`).join('')}
    <tr><td>Interface</td><td>shared surface – no gap / overlap; both bodies watertight</td></tr><tr><td>Features</td><td>${dv.stats.openings ? dv.stats.openings + ' ' + (dv.stats.tilesMode === 'holes' ? 'holes' : 'windows/cells') : ''}${dv.stats.inserts.length ? dv.stats.inserts.map(i => esc(i.label)).join(', ') : ''}${!dv.stats.openings && !dv.stats.inserts.length ? 'layered' : ''}</td></tr>
    <tr><td>Min thickness</td><td>${Object.entries(dv.stats.minThicknessMm).map(([k, v]) => k + ' ' + v + ' mm').join(' · ')}</td></tr></table>${p.actual ? `<figure class="print-prev"><img src="${p.actual}" alt="${['everyday','sport','work'].includes(p.id) ? 'Matte-black TPU render' : '2-material print preview'}"><figcaption class="tiny muted">${['everyday','sport','work'].includes(p.id) ? 'Matte-black TPU, single piece' : '2-material preview rendered from the actual print files'}</figcaption></figure>` : ''}` : ''; }
  if (isShoe(p)) { try { const r = dualPrint(side), fw = r?.dv.stats.footwear || {}, ap = needsScanFeet() || !state.feet[side] || /APPROX/.test(fw.envelope || '');
    const bedTxt = b => { const bs = b.bedMm.slice(0, 2).join('×'); return `${b.footprintMm.join(' × ')} × ${b.heightMm} mm · ${b.fits ? `fits ${bs}${b.angleDeg ? ' rotated ' + b.angleDeg + '°' : ''}` : b.fitsTight ? `⚠️ tight on ${bs}: only ${b.edgeMm} mm to the edge${b.angleDeg ? ' (rotated ' + b.angleDeg + '°)' : ''}, use a 256+ bed or check the slicer` : `⚠️ does NOT fit ${b.bedMm.join('×')}`}`; };
    $('#dualInfo').innerHTML += `<table class="params"><tr><td colspan="2"><b>Footwear parts (${sideName(side)})</b>${ap ? ' <span class="tag">APPROX</span>' : ''}</td></tr>
      ${r.extras.map(b => `<tr><td><span class="sw" style="background:${b.color};width:14px;height:14px;display:inline-block;vertical-align:middle"></span> ${esc(b.name)}</td><td>${esc(b.material)} (${esc(b.colorName)}) · ${esc(b.partStats?.orientation || '')} · ${bedTxt(b.bed)}</td></tr>`).join('')}
      <tr><td>Sole (3MF)</td><td>${bedTxt(r.bed)}</td></tr><tr><td>Instep / toe-box data</td><td>${esc(fw.envelope || '–')}</td></tr>
      <tr><td>Rough print time</td><td>${r.estimate.map(e => `${esc(e.name.replace(/ \(.*\)/, ''))} ~${e.hours} h / ${e.filamentG} g`).join(' · ')}</td></tr></table>
      <label style="display:block;margin:6px 0">Printer bed <select id="bedSel">${Object.entries(BEDS).map(([k, v]) => `<option value="${k}" ${k === currentBed() ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>
      ${p.shoe.type === 'clog' ? `<label class="switch"><input type="checkbox" id="heelStrapChk" ${state.heelStrap ? 'checked' : ''}> Heel strap (pivots on two printed pins)</label>` : ''}`;
    const bsl = $('#bedSel'); if (bsl) bsl.onchange = e => { try { localStorage.setItem('fxBed', e.target.value); } catch (er) {} renderStaff(); };
    const hc = $('#heelStrapChk'); if (hc) hc.onchange = e => { state.heelStrap = e.target.checked; renderStaff(); };
  } catch (e) { console.warn('footwear card', e); } }
  $('#dlStlL').textContent = `⬇ Download STL – Left${state.feet.L ? '' : ' (mirrored)'}`; $('#dlStlR').textContent = `⬇ Download STL – Right${state.feet.R ? '' : ' (mirrored)'}`;
  $('#dlNote').textContent = needsScanFeet() ? 'Built from measurements (no 3D scan): the sole follows a typical foot of this length, width and arch – approximate fit. Watertight, mm, Z-up, flat bottom on Z=0.' : (spec.totalContact ? (useTpl ? `Template ${state.base} morphed to the scan (non-uniform warp + top conformed to the plantar map): watertight, mm, Z-up, Z=0 bottom.` : 'Total contact from the 2 mm plantar map: watertight, mm, Z-up, flat bottom on Z=0.') : useTpl ? `Template ${state.base}: watertight, mm, Z-up, curved bottom like the original.` : 'Parametric: watertight, mm, Z-up, flat bottom on Z=0.') + (isShoe(p) ? ' STL = one-piece sole; straps / upper / heel strap are in “Body STLs”, the 95A + 85A sole in the 3MF.' : p.kind !== 'insole' ? ' Sole only – strap/upper separate.' : '');
}
$('#tcChk').onchange = e => { state.totalContact = e.target.checked; renderStaff(); toast(state.totalContact ? 'Total contact ON – follows the scanned sole' : 'Total contact OFF – parametric arch'); };
$('#afRange').oninput = e => { state.archFill = +e.target.value; renderStaff(); };
$('#afAuto').onclick = () => { state.archFill = null; renderStaff(); };
$('#fitBtn').onclick = () => { state.fitSide = state.side; show('s-fit'); };
$('#fitBadge').onclick = () => { state.fitSide = state.side; show('s-fit'); };
$('#alignBtn').onclick = () => { state.alignSide = state.side; state.alignThen = false; show('s-align'); };

/* ---------------- staff: scan alignment ---------------- */
let alignViewer = null, fitViewer = null;
function renderAlign(keepView = false) {
  const side = state.feet[state.alignSide] && state.rawScans[state.alignSide] ? state.alignSide : ['R', 'L'].find(s => state.rawScans[s]);
  if (!side) { $('#alignInfo').innerHTML = '<tr><td colspan="2" class="muted">No uploaded scan in this session. Upload an STL/OBJ on the scan screen.</td></tr>'; return; }
  state.alignSide = side;
  const f = state.feet[side], info = f.align, md = footModel(side), up = state.uploaded[side];
  $('#alignSideTag').textContent = sideName(side) + ' foot · ' + f.file;
  alignViewer ||= new Viewer($('#alignViewer'), { free: true });
  const g = new THREE.Group();
  alignViewer.renderer.localClippingEnabled = true;
  const keepBelow = new THREE.Plane(new THREE.Vector3(0, -1, 0), info.trimAboveMm);
  g.add(new THREE.Mesh(up.geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7, side: THREE.DoubleSide, clippingPlanes: [keepBelow] })));
  g.add(new THREE.Mesh(up.geometry, new THREE.MeshStandardMaterial({ color: 0x9fb7cf, transparent: true, opacity: .22, depthWrite: false, side: THREE.DoubleSide })));
  const span = Math.max(md.L, 120) * 1.25, grid = new THREE.GridHelper(span, Math.round(span / 10), 0x015ad8, 0x9fb7cf); grid.position.set((md.rowAt((md.zHeel + md.zToe) / 2).lo + md.rowAt((md.zHeel + md.zToe) / 2).hi) / 2, -0.2, (md.zHeel + md.zToe) / 2); g.add(grid);
  const trim = new THREE.Mesh(new THREE.PlaneGeometry(span * .8, span), new THREE.MeshBasicMaterial({ color: 0x0099ff, transparent: true, opacity: .12, side: THREE.DoubleSide, depthWrite: false })); trim.rotation.x = -Math.PI / 2; trim.position.set(grid.position.x, info.trimAboveMm, grid.position.z); g.add(trim);
  const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(grid.position.x + md.medialX * -(md.W * .75), 0.5, md.zHeel), md.L, 0xffd22e, 14, 8); g.add(arrow);
  alignViewer.set(g, keepView && !!alignViewer.obj);
  alignViewer.setLabels([{ text: 'Heel', pos: new THREE.Vector3(grid.position.x, 4, md.zHeel + 6) }, { text: 'Toe', pos: new THREE.Vector3(grid.position.x, 4, md.zToe - 8) }, { text: 'Medial', pos: new THREE.Vector3(grid.position.x + md.medialX * md.W * .62, 4, md.zOfU(.42)) }, { text: `trim ${info.trimAboveMm} mm`, pos: new THREE.Vector3(grid.position.x - md.medialX * md.W * .9, info.trimAboveMm, md.zOfU(.6)) }]);
  alignViewer.medialX = md.medialX;
  const n = state.nudge[side] || {};
  const rows = [['File', `${f.file} · ${info.triangles.toLocaleString()} triangles after clean-up`], ['Units', `${info.units} (largest size ${info.rawMaxDim} in file units → ×${info.scale})${n.unit ? ' · staff override' : ''}`],
    ['Floor plane', `RANSAC on lowest points · ${info.floorInliers}% inliers · tilt corrected ${info.tiltCorrectedDeg}°`], ['Heel / toe', info.heelToeMethod],
    ['Left / right', `${sideName(md.side)} – ${md.sideMethod}${n.mirror ? ' · mirrored by staff' : ''}`], ['Clean-up', `${info.removedPieces} loose piece(s) / ${info.removedTriangles.toLocaleString()} triangles removed · ankle/leg trimmed above ${info.trimAboveMm} mm (scan was ${info.heightMm} mm tall)`],
    ['Foot length', `${md.L} mm · ball width ${md.W} mm · heel width ${md.heelW} mm`], ['Arch', `apex at ${Math.round(md.archU * 100)}% of length, ${md.archH} mm high · CSI ${md.csi}% → ${R.ARCH_TYPES[archFromCSI(md.csi)].short}`],
    ['1st/2nd toe gap', md.toeGap.detected ? 'detected from toe outline' : 'not clear – estimated'], ['Plantar map', `${md.grid.nx}×${md.grid.nz} cells @ ${md.grid.res} mm`]];
  $('#alignInfo').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('');
  $('#alignNudge').textContent = Object.entries(n).filter(([, v]) => v).map(([k, v]) => `${k}: ${v === true ? 'on' : v}`).join(' · ') || 'No manual corrections';
  $('#alignUnit').value = n.unit || '';
  drawAlignMap($('#alignCanvas'), md);
}
function drawAlignMap(cv, md) {
  const ctx = cv.getContext('2d'), G = md.grid, W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
  const s = Math.min((W - 16) / (G.nx * G.res), (H - 16) / (G.nz * G.res)), ox = (W - G.nx * G.res * s) / 2, oy = (H - G.nz * G.res * s) / 2;
  for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const h = G.raw[j * G.nx + i]; if (isNaN(h)) continue; const c = heatColor(Math.max(0, 1 - h / 22)); ctx.fillStyle = '#' + c.getHexString(); ctx.fillRect(ox + i * G.res * s, oy + j * G.res * s, G.res * s + .5, G.res * s + .5); }
  ctx.fillStyle = '#162327'; ctx.font = '11px sans-serif'; ctx.fillText('toe', W / 2 - 8, 12); ctx.fillText('heel', W / 2 - 10, H - 3);
}
function nudge(k, v) {
  const side = state.alignSide, n = { ...(state.nudge[side] || {}) };
  if (k === 'reset') Object.keys(n).forEach(x => delete n[x]); else if (typeof v === 'number') n[k] = +((n[k] || 0) + v).toFixed(1); else if (k === 'unit') n.unit = v || undefined; else n[k] = !n[k];
  state.nudge[side] = n;
  try { const ns = realign(side, n); state.alignSide = ns; if (ns !== side) toast(`Now detected as ${sideName(ns)} foot`); } catch (e) { console.error(e); toast('Alignment failed: ' + e.message); }
  renderAlign(true);
}
$$('#alignNudgeBtns [data-n]').forEach(b => b.onclick = () => nudge(b.dataset.n, b.dataset.v !== undefined ? +b.dataset.v : undefined));
$('#alignUnit').onchange = e => nudge('unit', e.target.value);
$$('#alignViews button').forEach(b => b.onclick = () => alignViewer?.view(b.dataset.view, true, alignViewer.medialX));
$('#alignOk').onclick = () => { if (state.alignThen) { state.alignThen = false; afterCapture(state.alignSide); } else show('s-staff'); };

/* ---------------- staff: fit check ---------------- */
function renderFit(keepView = false) {
  const sides = ['L', 'R'].filter(s => state.feet[s]); if (!sides.length) return;
  if (!state.feet[state.fitSide]) state.fitSide = sides[0];
  const side = state.fitSide;
  $$('#fitSideSeg .seg-btn').forEach(b => { b.classList.toggle('active', b.dataset.s === side); b.disabled = !state.feet[b.dataset.s]; b.onclick = () => { state.fitSide = b.dataset.s; renderFit(true); }; });
  const fv = fitFor(side);
  if (!fv) { $('#fitStats').innerHTML = '<tr><td class="muted">Fit check not available</td></tr>'; return; }
  const { md, fit, geo } = fv, st = fit.stats || {}, p = ensureProduct();
  $('#fitVerdict').textContent = fit.verdict; $('#fitVerdict').className = 'tag fit-' + fit.verdict.toLowerCase();
  $('#fitTitle').textContent = `${sideName(side)} foot · ${p.name}${state.base && tplKind(p) ? ' · template ' + state.base : ''}`;
  // 3D: product coloured by gap + ghost foot standing on it
  fitViewer ||= new Viewer($('#fitViewer'), { free: true });
  const grp = new THREE.Group();
  const g2 = colorByGap(geo.clone(), fit); g2.computeVertexNormals();
  grp.add(new THREE.Mesh(g2, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, side: THREE.DoubleSide })));
  if ($('#fitGhost').checked) {
    let fg; if (state.uploaded[side]) fg = state.uploaded[side].geometry.clone(); else { const o = buildFoot({ L: state.feet[side].length, W: state.feet[side].width, archType: archOf(side), side, peak: state.feet[side].peakForefootPressure }); o.traverse(m => { if (!fg && m.isMesh) fg = m.geometry.clone(); }); }
    const ghost = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ color: 0xe3b69c, transparent: true, opacity: .35, depthWrite: false, side: THREE.DoubleSide }));
    ghost.position.y = fit.tilt.offsetMm; grp.add(ghost);
  }
  fitViewer.set(grp, keepView && !!fitViewer.obj); fitViewer.medialX = md.medialX;
  drawFitMap($('#fitCanvas'), md, fit);
  $('#fitStats').innerHTML = [['Contact area checked', `${st.areaCm2} cm² (${st.cells} cells @ ${md.grid.res} mm)`], ['Mean |gap|', `<b>${st.meanAbs} mm</b> (signed ${st.mean} mm)`], ['Within ±1 mm / ±2 mm', `<b>${st.within1}%</b> / ${st.within2}%`],
    ['Whole sole incl. modifications', fit.statsAll ? `${fit.statsAll.areaCm2} cm² · mean |gap| ${fit.statsAll.meanAbs} mm · ${fit.statsAll.within1}% within 1 mm` : '–'], ['Largest air gap', `${st.maxGap} mm`], ['Largest pressure (insole above foot)', `${st.maxPress} mm`], ['95th percentile |gap|', `${st.p95} mm`], ['Foot placement', `offset ${fit.tilt.offsetMm} mm · tilt ${fit.tilt.xDeg}° / ${fit.tilt.zDeg}°`],
    ['Model', fv.scanBased ? (state.base && tplKind(p) ? `template ${state.base} morphed to scan` : 'total contact from plantar map') : 'generic (total contact OFF)']].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  $('#fitMods').innerHTML = fit.modStats.length ? `<p class="tiny muted" style="margin:8px 0 4px">Intentional clinical modifications (excluded from the score, hatched on the map):</p><table class="params">${fit.modStats.map(m => `<tr><td>${m.name}</td><td>${m.areaCm2} cm² · mean ${m.mean > 0 ? '+' : ''}${m.mean} mm</td></tr>`).join('')}</table>` : '';
  $('#fitNote').textContent = fit.verdict === 'PASS' ? 'PASS: mean gap under 1 mm and at least 80% of the contact area within ±1 mm.' : fit.verdict === 'WARN' ? 'WARN: check the scan alignment, the shoe size (trimmed length) or the arch fill before printing.' : 'FAIL: the product does not follow this scan – turn total contact ON or re-check the scan.';
}
$('#fitGhost').onchange = () => renderFit(true);
$$('#fitViews button').forEach(b => b.onclick = () => fitViewer?.view(b.dataset.view, true, fitViewer.medialX));
$('#staffProduct').onchange = e => { const pr = R.PRODUCTS.find(x => x.id === e.target.value); state.product = pr; state.color = pr.colors[0]; state.strapColor = pr.strapColors?.[0]; if (state.design) { state.design.productId = pr.id; state.design.changedBy = 'staff'; applyDesign(); } renderStaff(false); };
$('#openChk').onchange = e => { state.openings.on = e.target.checked; renderStaff(); };
$('#openDensity').onchange = e => { state.openings.density = e.target.value; renderStaff(); };
$('#openDia').onchange = e => { state.openings.d = +e.target.value; renderStaff(); };
$('#staffTemplate').onchange = async e => { state.base = e.target.value; if (state.base) { try { toast('Loading template…'); await loadTemplate(state.base); } catch (err) { toast('Could not load template: ' + err.message); state.base = ''; } } renderStaff(false); };
let staffOrderId = null;
const getStaffOrderId = () => (staffOrderId ||= newOrderId());
$('#dlStlR').onclick = () => { const s = buildStl('R', getStaffOrderId()); download(s.name, s.data, 'model/stl'); toast('Right STL downloaded (' + s.info.sizeMm.join(' × ') + ' mm)' + (needsScanFeet() ? ' · ⚠ approximate fit – scan recommended' : ''), needsScanFeet() ? 4500 : undefined); };
$('#dlStlL').onclick = () => { const s = buildStl('L', getStaffOrderId()); download(s.name, s.data, 'model/stl'); toast('Left STL downloaded (' + s.info.sizeMm.join(' × ') + ' mm)' + (needsScanFeet() ? ' · ⚠ approximate fit – scan recommended' : ''), needsScanFeet() ? 4500 : undefined); };
$('#dl3mfR').onclick = () => dl3mf('R'); $('#dl3mfL').onclick = () => dl3mf('L');
function dl3mf(side) { const r = build3mfFor(side, getStaffOrderId()); if (!r) return toast('2-material export is for the Fixifoot insole line'); download(r.name, r.data, 'model/3mf'); toast(`2-material 3MF (${sideName(side)}) downloaded – ${r.bodies.map(b => b.colorName + ' → extruder ' + b.extruder).join(', ')}`, 4000); }
$('#dlBodiesR').onclick = () => dlBodies('R'); $('#dlBodiesL').onclick = () => dlBodies('L');
function dlBodies(side) { const f = bodyStls(side, getStaffOrderId()); f.forEach((s, i) => setTimeout(() => download(s.name, s.data, 'model/stl'), 400 * i)); toast(f.length + ' body STLs downloaded'); }
$('#twoMatChk').onchange = e => { state.twoMat = e.target.checked; renderStaff(); };
$('#dlSpec').onclick = () => { const id = getStaffOrderId(); const infos = ['R', 'L'].map(s => buildStl(s, id).info); download(`${id}-spec.json`, JSON.stringify(buildSpec(id, infos), null, 2), 'application/json'); toast('Spec downloaded'); };


/* ---------------- on-device CRM (localStorage; cloud when signed in) ---------------- */
const CRM_KEY = 'fxCRM_v1';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const localAll = () => { try { return JSON.parse(localStorage.getItem(CRM_KEY)) || []; } catch { return []; } };
const localSave = list => { try { localStorage.setItem(CRM_KEY, JSON.stringify(list)); } catch (e) { toast('Could not save (storage full?)'); } };
// v5: when a Supabase staff session is active the CRM lives in the cloud (cached in memory); otherwise on this device.
let cloudList = [], cloudQueue = Promise.resolve();
const cloudOn = () => Cloud.configured && Cloud.online && Cloud.ready;
const crmAll = () => cloudOn() ? cloudList : localAll();
const crmSave = list => { if (cloudOn()) cloudList = list; else localSave(list); };
const cloudJob = (label, fn) => { cloudQueue = cloudQueue.then(fn).then(() => { $('#crmSync') && ($('#crmSync').textContent = '☁️ synced ' + new Date().toLocaleTimeString('en-PH', { timeStyle: 'short' })); }).catch(e => { console.warn(label, e); toast('Cloud ' + label + ' failed: ' + e.message, 4500); }); return cloudQueue; };
const newCustId = () => cloudOn() ? crypto.randomUUID() : 'C' + Date.now().toString(36).toUpperCase();
function rawMeshFiles() {
  const out = {};
  for (const sd of ['R', 'L']) { const r = state.rawScans[sd]; if (r?.geo && state.feet[sd]?.source === 'file') out[sd] = new Blob([new STLExporter().parse(new THREE.Mesh(r.geo), { binary: true })], { type: 'model/stl' }); }
  return out;
}
async function refreshCloud() { if (!cloudOn()) return; cloudList = await fetchCustomers(); }
const fmtDate = iso => new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
function snapshot() {
  const sp = Object.fromEntries(Object.keys(state.feet).map(s => [s, currentSpec(s)]));
  return {
    feet: JSON.parse(JSON.stringify(state.feet)), archOverride: { ...state.archOverride }, fitOver: JSON.parse(JSON.stringify(state.fitOver || {})), qa: JSON.parse(JSON.stringify(state.qa)), lld: { mm: state.answers.lldMm, side: state.answers.lldSide },
    staffAdds: [...state.staffAdds], staffRemoves: [...state.staffRemoves], conditions: [...state.conditions],
    settings: { fitOver: JSON.parse(JSON.stringify(state.fitOver || {})), design: state.design ? JSON.parse(JSON.stringify(state.design)) : null, productId: state.product?.id || null, color: state.color, strapColor: state.strapColor || null, base: state.base, sizeMode: state.sizeMode, integrate: state.integrate, totalContact: state.totalContact, openings: { ...state.openings }, heelStrap: state.heelStrap,
      perFoot: Object.fromEntries(Object.entries(sp).map(([s, x]) => [s, { archType: x.archType, archHeight: x.params.archHeight, heelCupDepth: x.params.heelCupDepth, medialPost: x.params.medialPost, lateralWedge: x.params.lateralWedge, heelLift: x.params.heelLift, metPad: x.params.metPad, shore: x.params.shore }])) }
  };
}
function saveCurrentCustomer(name, phone, email) {
  const list = crmAll(), now = new Date().toISOString();
  let c = state.customerId && list.find(x => x.id === state.customerId);
  if (!c && phone) c = list.find(x => x.phone && x.phone.replace(/\D/g, '') === phone.replace(/\D/g, ''));
  if (!c) { c = { id: newCustId(), createdAt: now, orders: [] }; list.unshift(c); }
  Object.assign(c, { name: name || c.name || 'Walk-in customer', phone: phone ?? c.phone ?? '', email: email ?? c.email ?? '', updatedAt: now }, snapshot());
  // v11: keep a dated scan history (one entry per distinct scan)
  c.scanHistory = c.scanHistory || []; c.tags = c.tags || []; c.scanPending = needsScanFeet();
  const fresh = [];
  for (const [sd, f] of Object.entries(state.feet)) { const sig = scanSig(f); if (!c.scanHistory.some(h => h.sig === sig) && c.scanSig?.[sd] !== sig) { fresh.push(sd); c.scanHistory.push({ sig, side: sd, source: f.source, file: f.file || null, length: f.length, width: f.width, archType: f.archType, csi: f.csi, peakForefootPressure: f.peakForefootPressure, date: now }); } }
  // v11.2: every new scan is auto-stamped as a scan visit (date/time, feet, files) with an empty payment for staff to fill in
  let visit = null; if (fresh.length) { visit = newVisit(fresh, state.feet, fresh.map(sd => scanSig(state.feet[sd])), now); c.visits = c.visits || []; c.visits.push(visit); }
  state.customerId = c.id; crmSave(list);
  if (cloudOn()) { const files = rawMeshFiles(); cloudJob('save', async () => { await saveCustomerCloud(c, files); if (visit) { visit.refs = fresh.map(sd => c.scanIds?.[sd]).filter(Boolean); await upsertVisitCloud(c, visit); } }); }
  return c;
}
function recordOrder(id, by, spec = null, stls = [], pay = null) {
  checkRunConfiguration();
  const list = crmAll(); let c = list.find(x => x.id === state.customerId);
  if (!c) { c = saveCurrentCustomer($('#custName')?.value.trim() || 'Walk-in customer', $('#custPhone')?.value.trim() || '', $('#custEmail')?.value.trim() || ''); return recordOrder(id, by, spec, stls, pay); }
  const p = ensureProduct(), lines = priceLines(currentSpec());
  Object.assign(c, snapshot(), { updatedAt: new Date().toISOString() });
  c.orders = c.orders || []; if (!c.orders.some(o => o.id === id)) c.orders.unshift({ engineJob: (() => { const g = engineJobInfo(); return g.jobId ? { job_id: g.jobId, model: g.model ?? null, ...(window.__fixiV21Print?.warningsAck ? { warningsAck: JSON.parse(JSON.stringify(window.__fixiV21Print.warningsAck)) } : {}), sourceRx: state.rx ? JSON.parse(JSON.stringify(state.rx)) : null, sourceEdit: state.edit ? JSON.parse(JSON.stringify(state.edit)) : null, stl_sha256: g.sha, print_gate: g.gate, print_ok: Object.values(g.p?.feet || {}).some(f => f?.run && Object.prototype.hasOwnProperty.call(f.run, 'order_ok') || f?.verify && Object.prototype.hasOwnProperty.call(f.verify, 'order_ok')) ? Object.values(g.jobs).length > 0 && Object.values(g.jobs).every(j => j.print_ok === true) : g.printOk, order_ok: g.printOk, ...sliceSummary(g.jobs), jobs: g.jobs } : undefined; })(), id, date: new Date().toISOString(), productId: p.id, product: p.name, color: state.color, base: state.base || 'parametric', sides: Object.keys(state.feet), total: lines.reduce((s, l) => s + l[1], 0), by, scanPending: needsScanFeet(), status: 'new', statusHistory: [{ status: 'new', at: new Date().toISOString(), by: (state.staff ? staffName() : null) || by }], ...(state.design ? { design: designSummary() } : {}),
    feetInfo: Object.fromEntries(Object.keys(state.feet).map(s => [s, { length: state.feet[s].length, source: state.feet[s].source }])), size: 'EU ' + sizeFromLength(productDims(longestFoot().side).footL).eu,
    payment: { method: pay?.method || null, paid: !!pay?.paid, discount: pay?.discount || 0, notes: pay?.notes || null, staffName: pay?.staffName || (state.staff ? staffName() : null) || null, receiptNo: id },
    wf: window.FixiProd?.newWorkflow?.({ by, rx: state.rx, extra: state.wfExtra }) || undefined });
  state.wfExtra = null;
  const savedOrder=c.orders.find(o=>o.id===id);
  if(savedOrder&&currentAck())writeOrderAck(savedOrder,currentAck());
  crmSave(list);
  if (cloudOn()) { const o = c.orders.find(o => o.id === id), sp = spec || buildSpec(id, stls.map(x => x.info)); cloudJob('order', () => saveCustomerCloud(c, rawMeshFiles()).then(() => insertOrderCloud(c, o, sp, stls))); }
}
function loadCustomer(c) {
  state.feet = JSON.parse(JSON.stringify(c.feet || {})); state.uploaded = {}; state.archOverride = { ...(c.archOverride || {}) }; state.fitOver = JSON.parse(JSON.stringify(c.fitOver || c.settings?.fitOver || {}));
  state.qa = JSON.parse(JSON.stringify(c.qa || {})); state.staffAdds = new Set(c.staffAdds || []); state.staffRemoves = new Set(c.staffRemoves || []);
  if (c.lld) { state.answers.lldMm = c.lld.mm; state.answers.lldSide = c.lld.side; }
  const s = c.settings || {}; state.product = R.PRODUCTS.find(x => x.id === s.productId) || null; state.color = s.color || state.product?.colors[0]; state.strapColor = s.strapColor || state.product?.strapColors?.[0];
  state.design = s.design ? JSON.parse(JSON.stringify(s.design)) : null; if (state.design) applyDesign();
  state.base = s.base || ''; state.sizeMode = s.sizeMode || 'scan'; state.integrate = s.integrate !== false; state.heelStrap = s.heelStrap !== false; state.totalContact = s.totalContact !== false; state.openings = { on: false, density: 'med', d: 3.5, ...(s.openings || {}) };
  state.customerId = c.id; state.side = state.feet.L ? 'L' : 'R'; staffOrderId = null; state.rx = null; state.edit = null; recompute();
}
// v10: no fake customers in production; remove the old v1–v9 sample customers (C-DEMO*) from this device once
function seedCRM() { const l = localAll(); if (l.some(c => String(c.id).startsWith('C-DEMO'))) localSave(l.filter(c => !String(c.id).startsWith('C-DEMO'))); }
function problemNames(c) {
  // recompute problems for a stored customer without touching the live session
  const saved = { feet: state.feet, qa: state.qa, adds: state.staffAdds, rem: state.staffRemoves, ov: state.archOverride, ans: { ...state.answers }, cond: state.conditions, src: state.sources };
  state.feet = c.feet || {}; state.qa = c.qa || {}; state.staffAdds = new Set(c.staffAdds || []); state.staffRemoves = new Set(c.staffRemoves || []); state.archOverride = c.archOverride || {};
  recompute(); const out = [...state.conditions].map(id => R.CONDITIONS.find(x => x.id === id)?.name).filter(Boolean);
  out.perFoot = Object.fromEntries(Object.keys(state.feet).map(s => { const x = R.combine(state.archOverride[s] || state.feet[s].archType, [...state.conditions], state.answers).params; return [s, { archType: state.archOverride[s] || state.feet[s].archType, archHeight: x.archHeight, heelCupDepth: x.heelCupDepth, medialPost: x.medialPost, lateralWedge: x.lateralWedge, heelLift: x.heelLift, metPad: x.metPad, shore: x.shore }]; }));
  Object.assign(state, { feet: saved.feet, qa: saved.qa, staffAdds: saved.adds, staffRemoves: saved.rem, archOverride: saved.ov, answers: saved.ans, conditions: saved.cond, sources: saved.src });
  return out;
}
async function enterCRM() {
  if (cloudOn()) { $('#crmList').innerHTML = '<p class="muted center">Loading customers from the cloud…</p>'; try { await cloudQueue; await refreshCloud(); } catch (e) { toast('Could not load cloud customers: ' + e.message, 4500); } }
  renderCRM();
}
function renderCloudTools() {
  const el = $('#crmCloud'); if (!el) return;
  $('#crmTag').textContent = cloudOn() ? '☁️ Supabase cloud' : 'On this device';
  if (!cloudOn()) { el.innerHTML = ''; return; }
  const pending = localAll().filter(c => !String(c.id).startsWith('C-DEMO') && !c.seed);
  el.innerHTML = `<div class="staff-top">${pending.length ? `<button class="btn ghost" id="crmUpload">⬆️ Upload ${pending.length} on-device customer(s)</button>` : ''}${Cloud.isAdmin ? '<button class="btn ghost" id="crmStaffBtn">👥 Staff accounts</button>' : ''}<button class="btn ghost" id="crmSignOut">Sign out</button></div>`;
  $('#crmSignOut').onclick = async () => { await signOut(); cloudList = []; setStaff(false); toast('Signed out'); };
  $('#crmStaffBtn') && ($('#crmStaffBtn').onclick = openStaffAdmin);
  $('#crmUpload') && ($('#crmUpload').onclick = async () => {
    const btn = $('#crmUpload'); btn.disabled = true; btn.textContent = 'Uploading…'; let n = 0;
    for (const lc of pending) {
      try { const c = { ...JSON.parse(JSON.stringify(lc)), id: crypto.randomUUID(), scanSig: {} }; await saveCustomerCloud(c); for (const o of (lc.orders || []).slice().reverse()) await insertOrderCloud(c, o, null, []); n++; localSave(localAll().filter(x => x.id !== lc.id)); }
      catch (e) { toast('Upload failed for ' + lc.name + ': ' + e.message, 4500); break; }
    }
    toast(`${n} customer(s) uploaded to the cloud`); enterCRM();
  });
}
async function openStaffAdmin() {
  let rows = []; try { rows = await listStaff(); } catch (e) { toast(e.message); return; }
  sheet(`<h3>👥 Staff accounts</h3><p class="muted small">New sign-ups start as <b>pending</b> and see no customer data until you approve them.</p><div class="crm-orders">${rows.map(r => `<div class="row-between"><span><b>${esc(r.name || r.email)}</b><br><small class="muted">${esc(r.email)}</small></span><select data-uid="${esc(r.user_id)}" ${r.user_id === Cloud.session.user.id ? 'disabled' : ''}>${['pending', 'staff', 'admin'].map(x => `<option ${x === r.role ? 'selected' : ''}>${x}</option>`).join('')}</select></div>`).join('')}</div>`);
  $$('#sheet select[data-uid]').forEach(sel => sel.onchange = async () => { try { await setRole(sel.dataset.uid, sel.value); toast('Role updated'); } catch (e) { toast(e.message); } });
}
/* ---------------- v11 CRM: customer card, order pipeline, reminders, reports, export ---------------- */
const STATUSES = [['new', 'New'], ['printing', 'Printing'], ['ready', 'Ready for pickup'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']];
const PIPE = ['new', 'printing', 'ready', 'delivered'];
const stLabel = k => (STATUSES.find(x => x[0] === k) || STATUSES[0])[1];
const ordStatus = o => o.status || 'new';
const ordHist = o => (o.statusHistory && o.statusHistory.length) ? o.statusHistory : [{ status: ordStatus(o), at: o.date }];
const statusSince = o => { const h = ordHist(o), st = ordStatus(o); for (let i = h.length - 1; i >= 0; i--) if (h[i].status === st) return h[i].at; return o.statusAt || o.date; };
const orderNet = o => Math.max(0, (+o.total || 0) - (+o.payment?.discount || 0));
const TAG_PRESETS = ['Diabetic', 'Athlete', 'VIP'];
const TEST_SRC = ['sample', 'demo'];
const isTestCust = c => /\btest\b/i.test(c.name || '') || (c.tags || []).some(t => /^test$/i.test(t)) || Object.values(c.feet || {}).some(f => TEST_SRC.includes(f.source));
const isTestOrder = (c, o) => isTestCust(c) || Object.values(o.feetInfo || {}).some(f => TEST_SRC.includes(f.source));
const dayKey = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(iso));
const daysAgo = iso => (Date.now() - new Date(iso).getTime()) / 864e5;
const dShort = iso => new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
let crmTab = 'customers', ordView = 'board';
function crmFilters() { return { q: ($('#crmSearch').value || '').toLowerCase().trim(), tag: $('#fTag').value, product: $('#fProduct').value, status: $('#fStatus').value, scan: $('#fScan').value, from: $('#fFrom').value, to: $('#fTo').value }; }
function orderMatch(c, o, F, useQ = true) {
  if (useQ && F.q && ![c.name, c.phone, c.email, c.id, o.id, o.product].join(' ').toLowerCase().includes(F.q)) return false;
  if (F.tag && !(c.tags || []).includes(F.tag)) return false;
  if (F.scan && (F.scan === 'pending') !== !!(o.scanPending || custScanPending(c))) return false;
  if (F.product && o.productId !== F.product) return false;
  if (F.status && ordStatus(o) !== F.status) return false;
  const k = dayKey(o.date); if (F.from && k < F.from) return false; if (F.to && k > F.to) return false;
  return true;
}
function custMatch(c, F) {
  if (F.q && ![c.name, c.phone, c.email, c.id, (c.tags || []).join(' '), ...(c.orders || []).map(o => o.id + ' ' + o.product)].join(' ').toLowerCase().includes(F.q)) return false;
  if (F.tag && !(c.tags || []).includes(F.tag)) return false;
  if (F.scan && (F.scan === 'pending') !== custScanPending(c)) return false;
  if (F.product || F.status || F.from || F.to) return (c.orders || []).some(o => orderMatch(c, o, { ...F, tag: '', scan: '' }, false));
  return true;
}
const allOrders = (list = crmAll()) => list.flatMap(c => (c.orders || []).map(o => ({ c, o }))).sort((a, b) => new Date(b.o.date) - new Date(a.o.date));
function fillFilterOptions(list) {
  const keepSel = (sel, opts) => { const v = sel.value; sel.innerHTML = sel.options[0].outerHTML + opts.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join(''); sel.value = opts.some(o => o[0] === v) ? v : ''; };
  const tags = [...new Set([...TAG_PRESETS, ...list.flatMap(c => c.tags || [])])];
  keepSel($('#fTag'), tags.map(t => [t, t])); keepSel($('#fProduct'), R.PRODUCTS.map(p => [p.id, p.name])); keepSel($('#fStatus'), STATUSES);
  const F = crmFilters(), n = ['tag', 'product', 'status', 'scan', 'from', 'to'].filter(k => F[k]).length; $('#crmFilterInfo').textContent = n ? `· ${n} active` : '';
}
function readyOverdue(list = crmAll()) { return allOrders(list).filter(({ o }) => ordStatus(o) === 'ready' && daysAgo(statusSince(o)) > 3); }
function replacementDue(list = crmAll()) {
  return list.map(c => { const os = (c.orders || []).filter(o => ordStatus(o) !== 'cancelled').sort((a, b) => new Date(b.date) - new Date(a.date)); return os[0] ? { c, o: os[0], age: daysAgo(os[0].date) } : null; })
    .filter(x => x && x.age >= 182 && x.age <= 366).sort((a, b) => b.age - a.age);
}
function renderCRM() {
  const list = crmAll(), F = crmFilters();
  fillFilterOptions(list); renderCloudTools();
  $$('#crmTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === crmTab));
  $$('#s-crm .crm-panel').forEach(p => p.classList.toggle('hidden', p.dataset.p !== crmTab));
  $('#crmFilters').classList.toggle('hidden', crmTab === 'reminders');
  const remN = readyOverdue(list).length + replacementDue(list).length + list.filter(custScanPending).length; $('#remBadge').textContent = remN ? remN : '';
  const where = cloudOn() ? `in Supabase cloud · signed in as ${esc(Cloud.profile.email)} (${Cloud.profile.role}) <span id="crmSync"></span>` : Cloud.configured ? 'saved on this device (offline / not signed in)' : 'saved on this device';
  if (crmTab === 'customers') {
    const hits = list.filter(c => custMatch(c, F));
    $('#crmCount').innerHTML = `${hits.length} of ${list.length} customers · ${where}`;
    $('#crmList').innerHTML = hits.length ? hits.map(c => {
      const feet = ['L', 'R'].filter(s => c.feet?.[s]).map(s => `${s}: ${R.ARCH_TYPES[c.archOverride?.[s] || c.feet[s].archType]?.short} · ${c.feet[s].length} mm`).join(' &nbsp;|&nbsp; ');
      const last = (c.orders || [])[0];
      return `<div class="crm-item ${c.id === state.customerId ? 'on' : ''}" data-id="${esc(c.id)}"><div class="crm-av">${esc((c.name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase())}</div>
        <div class="crm-main"><b>${esc(c.name)}</b><span>${esc(c.phone || 'no phone')} · ${(c.orders || []).length} order(s)${last ? ` · <i class="st st-${ordStatus(last)}">${stLabel(ordStatus(last))}</i>` : ''}${custScanPending(c) ? ' · <i class="st st-pending">📷 Scan pending</i>' : ''}</span><small>${feet || 'no scan'}</small>${(() => { const v = visitsOf(c)[0]; return v ? `<small class="muted">Last scan ${phtDT(v.date)}${v.payment?.status === 'paid' ? ' · ✅ paid' : v.payment?.amount ? ' · unpaid' : ''}</small>` : ''; })()}${(c.tags || []).length ? `<span class="tagrow">${c.tags.map(t => `<i class="ctag ctag-${esc(t.toLowerCase())}">${esc(t)}</i>`).join('')}</span>` : ''}</div><span class="crm-go">›</span></div>`;
    }).join('') : '<p class="muted center">No customers found.</p>';
    $$('#crmList .crm-item').forEach(el => { el.classList.toggle('on', el.dataset.id === (custRoot()?.dataset.cid || $('#sheet')?.dataset.cid)); el.onclick = () => openCustomer(el.dataset.id); });
  }
  if (crmTab === 'orders') renderOrders(list, F, where);
  if (crmTab === 'reminders') renderReminders(list);
  if (crmTab === 'export') { const x = exportRows(list, F); $('#expInfo').textContent = `Will export ${x.cr.length} customer(s) and ${x.sr.length} scan visit(s) with the current filters.`; }
}
function renderOrders(list, F, where) {
  const rows = allOrders(list).filter(({ c, o }) => orderMatch(c, o, F));
  $('#ordCount').innerHTML = `${rows.length} order(s) · ${where}`;
  $$('#ordView button').forEach(b => b.classList.toggle('active', b.dataset.v === ordView));
  $('#ordBoard').classList.toggle('hidden', ordView !== 'board'); $('#ordList').classList.toggle('hidden', ordView !== 'list');
  const card = ({ c, o }) => { const st = ordStatus(o), i = PIPE.indexOf(st), d = Math.floor(daysAgo(statusSince(o)));
    return `<div class="kb-card${st === 'ready' && d > 3 ? ' late' : ''}" data-cid="${esc(c.id)}" data-oid="${esc(o.id)}"><div class="kb-top"><b>${esc(c.name)}</b></div>
      <small>${esc(o.id)} · ${esc(o.product)}${o.scanPending ? ' <i class="st st-pending">📷 Scan pending</i>' : ''}</small><small class="muted">${dShort(o.date)} · ${d < 1 ? 'today' : d + ' d'} in status</small>
      <div class="kb-move">${i > 0 ? `<button class="btn ghost" data-mv="${PIPE[i - 1]}" title="Back to ${stLabel(PIPE[i - 1])}">◀</button>` : '<span></span>'}${st !== 'cancelled' && st !== 'delivered' ? `<button class="btn ghost kb-x" data-mv="cancelled" title="Cancel order">✕</button>` : st === 'cancelled' ? `<button class="btn ghost" data-mv="new" title="Re-open">↺</button>` : ''}${i >= 0 && i < PIPE.length - 1 ? `<button class="btn primary" data-mv="${PIPE[i + 1]}">${stLabel(PIPE[i + 1])} ▶</button>` : '<span></span>'}</div></div>`; };
  if (ordView === 'board') {
    $('#ordBoard').innerHTML = STATUSES.map(([k, n]) => { const col = rows.filter(r => ordStatus(r.o) === k); return `<div class="kb-col kb-${k}" data-st="${k}"><div class="kb-h"><b>${n}</b><span>${col.length}</span></div>${col.map(card).join('') || '<p class="tiny muted center">–</p>'}</div>`; }).join('');
    $$('#ordBoard .kb-card').forEach(el => { el.onclick = e => { const b = e.target.closest('[data-mv]'); if (b) { e.stopPropagation(); setOrderStatus(el.dataset.cid, el.dataset.oid, b.dataset.mv); } else openCustomer(el.dataset.cid); }; });
  } else {
    $('#ordList').innerHTML = rows.length ? `<div class="ord-rows">${rows.map(({ c, o }) => `<div class="ord-row" data-cid="${esc(c.id)}" data-oid="${esc(o.id)}"><div class="ord-main"><b>${esc(c.name)}</b> <small class="muted">${esc(c.phone || '')}</small><br><small>${esc(o.id)} · ${esc(o.product)} · ${dShort(o.date)}${o.scanPending ? ' <i class="st st-pending">📷 Scan pending</i>' : ''}</small><br><small class="muted">since ${fmtDate(statusSince(o))}</small></div>
      <select class="st-sel st-${ordStatus(o)}">${STATUSES.map(([k, n]) => `<option value="${k}" ${k === ordStatus(o) ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`).join('')}</div>` : '<p class="muted center">No orders match.</p>';
    $$('#ordList .ord-row').forEach(el => { el.querySelector('select').onchange = e => setOrderStatus(el.dataset.cid, el.dataset.oid, e.target.value); el.querySelector('.ord-main').onclick = () => openCustomer(el.dataset.cid); });
  }
}
async function setOrderStatus(cid, oid, st) {
  const list = crmAll(), c = list.find(x => x.id === cid), o = c?.orders?.find(x => x.id === oid); if (!o || ordStatus(o) === st) return;
  if (['printing','manufacture','ready','printed','delivered'].includes(st)) {
    const from = o.wf?.stage || ({ new:'order_form', printing:'printing', ready:'printed', delivered:'delivered', cancelled:'cancelled' }[ordStatus(o)] || 'order_form');
    const already = ['manufacture','printing','printed','delivered'].includes(from);
    const block = (!already || ['printing','manufacture'].includes(st)) ? orderEngineBlock(o) : null;
    if (block) {
      toast(block, 4500); renderCRM();
      if (!$('#sheet').classList.contains('hidden') && $('#sheet').dataset.cid === cid) openCustomer(cid);
      return;
    }
  }
  const at = new Date().toISOString();
  o.statusHistory = [...ordHist(o), { status: st, at, by: staffName() || (cloudOn() ? Cloud.profile?.email : null) || 'staff' }]; o.status = st; o.statusAt = at;
  crmSave(list);
  if (cloudOn()) cloudJob('status', () => updateOrderStatusCloud(oid, st).then(r => { if (r) { o.statusHistory = r.status_history; o.statusAt = r.status_updated_at; } }));
  toast(`${oid} → ${stLabel(st)}`); renderCRM();
  if (!$('#sheet').classList.contains('hidden') && $('#sheet').dataset.cid === cid) openCustomer(cid);
}
function renderReminders(list) {
  const due = replacementDue(list), late = readyOverdue(list), needScan = list.filter(custScanPending);
  const tel = c => c.phone ? `<a class="btn ghost" href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">📞 Call</a><a class="btn ghost" href="sms:${esc(c.phone.replace(/[^\d+]/g, ''))}">💬 SMS</a>` : '<span class="tiny muted">no phone</span>';
  $('#remList').innerHTML = `<div class="card"><h3>📷 Needs scan <span class="tag">${needScan.length}</span></h3><p class="tiny muted">Ordered from shoe size / measurements – scan the feet before printing for the best fit.</p>${needScan.length ? needScan.map(c => { const po = (c.orders || []).find(o => o.scanPending); return `<div class="rem-row" data-cid="${esc(c.id)}"><div class="rem-main"><b>${esc(c.name)}</b> <small class="muted">${esc(c.phone || '')}</small><br><small>${po ? esc(po.id) + ' · ' + esc(po.product) + ' · ordered ' + dShort(po.date) : 'no order yet'} · ${esc([...new Set(Object.values(c.feet || {}).map(f => SRC_LABEL[f.source] || f.source))].join(', '))}</small></div><div class="rem-act">${tel(c)}<button class="btn primary" data-addscan="1">📷 Add scan</button></div></div>`; }).join('') : '<p class="muted small">Every customer has a 3D scan.</p>'}</div>
    <div class="card"><h3>📦 Ready but not picked up (&gt; 3 days) <span class="tag">${late.length}</span></h3>${late.length ? late.map(({ c, o }) => `<div class="rem-row" data-cid="${esc(c.id)}"><div class="rem-main"><b>${esc(c.name)}</b> <small class="muted">${esc(c.phone || '')}</small><br><small>${esc(o.id)} · ${esc(o.product)} · ready since ${dShort(statusSince(o))} (<b>${Math.floor(daysAgo(statusSince(o)))} days</b>)</small></div><div class="rem-act">${tel(c)}<button class="btn primary" data-pick="${esc(o.id)}">Delivered ✓</button></div></div>`).join('') : '<p class="muted small">Nothing waiting – all ready orders were collected within 3 days.</p>'}</div>
    <div class="card"><h3>🔁 Replacement due (last order 6–12 months ago) <span class="tag">${due.length}</span></h3><p class="tiny muted">Insoles usually need replacing after 6–12 months of daily use.</p>${due.length ? due.map(({ c, o, age }) => `<div class="rem-row" data-cid="${esc(c.id)}"><div class="rem-main"><b>${esc(c.name)}</b> <small class="muted">${esc(c.phone || '')}</small><br><small>last: ${esc(o.product)} · ${dShort(o.date)} (${Math.round(age / 30.4)} months ago)</small></div><div class="rem-act">${tel(c)}<button class="btn primary" data-re="1">↻ Reorder</button></div></div>`).join('') : '<p class="muted small">No customers in the 6–12 month window.</p>'}</div>`;
  $$('#remList .rem-row').forEach(el => { el.querySelector('.rem-main').onclick = () => openCustomer(el.dataset.cid); });
  $$('#remList [data-pick]').forEach(b => b.onclick = () => setOrderStatus(b.closest('.rem-row').dataset.cid, b.dataset.pick, 'delivered'));
  $$('#remList [data-addscan]').forEach(b => b.onclick = () => openAddScan(b.closest('.rem-row').dataset.cid));
  $$('#remList [data-re]').forEach(b => b.onclick = () => openReorder(b.closest('.rem-row').dataset.cid));
}
/* ---- export (CSV + xlsx) ---- */
function exportRows(list, F) {
  const custs = list.filter(c => custMatch(c, F));
  const ch = ['Customer ID', 'Name', 'Phone', 'Email', 'Tags', 'Staff notes', 'Customer since', 'Scan visits', 'Last scan (PHT)', 'Right foot (mm)', 'Left foot (mm)', 'Scan source', 'Scan pending', 'Test/sample'];
  const cr = custs.map(c => { const vs = visitsOf(c); return [String(c.id), c.name || '', c.phone || '', c.email || '', (c.tags || []).join(', '), c.notes || '', c.createdAt ? dayKey(c.createdAt) : '', vs.length, vs[0] ? dayKey(vs[0].date) + ' ' + phtTime(vs[0].date) : '',
    c.feet?.R?.length || '', c.feet?.L?.length || '', [...new Set(Object.values(c.feet || {}).map(f => SRC_LABEL[f.source] || f.source))].join(', '), custScanPending(c) ? 'yes' : '', isTestCust(c) ? 'yes' : '']; });
  const sh = ['Customer ID', 'Customer', 'Phone', 'Date (PHT)', 'Time (PHT)', 'Feet', 'Right foot file', 'Left foot file', 'Right length (mm)', 'Left length (mm)', 'Payment amount (PHP)', 'Payment status', 'Payment method', 'Notes'];
  const sr = custs.flatMap(c => visitsOf(c).filter(v => { const k = dayKey(v.date); return (!F.from || k >= F.from) && (!F.to || k <= F.to); }).map(v => [String(c.id), c.name || '', c.phone || '', dayKey(v.date), phtTime(v.date), FEET_LABEL[v.feet] || v.feet,
    v.files?.R || (v.sources?.R ? SRC_LABEL[v.sources.R] || v.sources.R : ''), v.files?.L || (v.sources?.L ? SRC_LABEL[v.sources.L] || v.sources.L : ''), v.lengths?.R || '', v.lengths?.L || '', v.payment?.amount ?? '', v.payment?.status === 'paid' ? 'Paid' : 'Unpaid', v.payment?.method || '', v.notes || '']))
    .sort((a, b) => (b[3] + b[4]).localeCompare(a[3] + a[4]));
  return { ch, cr, sh, sr };
}
const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (h, rows) => '\ufeff' + [h, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
const xmlEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
function sheetXml(h, rows) {
  const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };
  const cell = (v, r, i, hdr) => typeof v === 'number' && isFinite(v) ? `<c r="${col(i)}${r}"><v>${v}</v></c>` : `<c r="${col(i)}${r}" t="inlineStr"${hdr ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${h.map((x, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(40, Math.max(10, x.length + 4))}" customWidth="1"/>`).join('')}</cols><sheetData>${[h, ...rows].map((r, ri) => `<row r="${ri + 1}">${r.map((v, i) => cell(v, ri + 1, i, ri === 0)).join('')}</row>`).join('')}</sheetData></worksheet>`;
}
function buildXlsx(sheets) { // [{ name, h, rows }] -> Uint8Array
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const wbr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const st = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return zipStore([{ name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rels }, { name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: wbr }, { name: 'xl/styles.xml', data: st }, ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.h, s.rows) }))]);
}
const expStamp = () => dayKey(new Date().toISOString());
$('#expCustCsv').onclick = () => { const x = exportRows(crmAll(), crmFilters()); download(`fixifoot-customers-${expStamp()}.csv`, toCsv(x.ch, x.cr), 'text/csv;charset=utf-8'); toast(`${x.cr.length} customer(s) exported`); };
$('#expScanCsv').onclick = () => { const x = exportRows(crmAll(), crmFilters()); download(`fixifoot-scans-${expStamp()}.csv`, toCsv(x.sh, x.sr), 'text/csv;charset=utf-8'); toast(`${x.sr.length} scan visit(s) exported`); };
$('#expXlsx').onclick = () => { const x = exportRows(crmAll(), crmFilters()); download(`fixifoot-crm-${expStamp()}.xlsx`, buildXlsx([{ name: 'Customers', h: x.ch, rows: x.cr }, { name: 'Scans', h: x.sh, rows: x.sr }]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); toast('Excel workbook exported'); };
/* ---- customer card ---- */
function scanHistoryOf(c) {
  const h = (c.scanHistory || []).slice();
  for (const sd of ['R', 'L']) { const f = c.feet?.[sd]; if (f && !h.some(x => x.side === sd && ((x.sig && x.sig === scanSig(f)) || (x.meshPath && x.meshPath === f.meshPath) || (x.length === f.length && x.source === f.source && (x.file || '') === (f.file || ''))))) h.push({ side: sd, ...f, date: c.updatedAt || c.createdAt, current: true }); }
  return h.sort((a, b) => new Date(b.date) - new Date(a.date));
}
function saveCustomerMeta(c, msg = 'Saved') {
  const list = crmAll(), i = list.findIndex(x => x.id === c.id); c.updatedAt = new Date().toISOString(); if (i >= 0) list[i] = c; crmSave(list);
  if (cloudOn()) cloudJob('save', () => saveCustomerCloud(c)); toast(msg);
}
function crmSplitOn() { return window.matchMedia('(min-width: 768px) and (orientation: landscape)').matches && !!$('#crmDetail') && $('#s-crm')?.classList.contains('active'); }
function updateCrmSplit() { document.body.classList.toggle('crm-split', crmSplitOn()); if (!crmSplitOn()) return; /* move an open sheet customer card into the side panel on rotate */ if (!$('#sheet').classList.contains('hidden') && $('#sheet').dataset.cid) openCustomer($('#sheet').dataset.cid); }
function custRoot() { return crmSplitOn() ? $('#crmDetail') : $('#sheet'); }
function openCustomer(id) {
  const c = crmAll().find(x => x.id === id); if (!c) return;
  c.tags = c.tags || [];
  const probs = problemNames(c), s = c.settings || {}, pf = s.perFoot && Object.keys(s.perFoot).length ? s.perFoot : probs.perFoot;
  const tags = [...new Set([...TAG_PRESETS, ...c.tags])], hist = scanHistoryOf(c), vs = visitsOf(c);
  const card = `<div class="row-between"><h3 style="margin:0">${esc(c.name)}</h3><span class="tag" title="${esc(c.id)}">${esc(String(c.id).length > 12 ? String(c.id).slice(0, 8) : c.id)}</span></div>
    <p class="muted small" style="margin:4px 0 6px">Customer since ${fmtDate(c.createdAt)}${c.phone ? ` · <a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">📞 ${esc(c.phone)}</a>` : ''}</p>
    <div class="tagrow cc-tags">${tags.map(t => `<button class="ctag ctag-${esc(t.toLowerCase())} ${c.tags.includes(t) ? 'on' : ''}" data-tag="${esc(t)}">${c.tags.includes(t) ? '✓ ' : '+ '}${esc(t)}</button>`).join('')}<span class="cc-addtag"><input id="ccTagIn" placeholder="Custom tag" maxlength="24"><button class="btn ghost" id="ccTagAdd">Add</button></span></div>
    ${custScanPending(c) ? `<div class="warn-card cc-pending"><b>📷 Scan pending</b><p class="tiny">Built from ${esc([...new Set(Object.values(c.feet || {}).filter(f => NEEDS_SCAN_SRC.includes(f.source)).map(f => f.source === 'self' ? 'the customer’s ' + (f.entered?.unitLabel || 'size') + ' ' + (f.entered?.value ?? '') : 'manual measurements'))].join(' / '))} – approximate fit. Add the 3D scan to rebuild the print files.</p><button class="btn primary big" id="ccAddScan">📷 Add scan</button></div>` : ''}
    <div class="row-between"><h4 class="crm-h" style="margin:0">Scan visits (${vs.length})</h4><button class="btn primary small-btn" id="ccNewVisit">＋ New scan visit</button></div>
    <div class="visits">${vs.length ? vs.map((v, i) => visitHtml(c, v, i)).join('') : '<p class="muted small">No scans yet – tap “New scan visit”.</p>'}</div>
    <details class="cc-sec"><summary><b>Details</b> <span class="muted small">${esc(c.phone || '')}${c.email ? ' · ' + esc(c.email) : ''}</span></summary>
      <label class="field">Name<input id="ccName" value="${esc(c.name || '')}"></label><label class="field">Mobile<input id="ccPhone" inputmode="tel" value="${esc(c.phone || '')}"></label><label class="field">Email<input id="ccEmail" type="email" value="${esc(c.email || '')}"></label><button class="btn ghost" id="ccSaveDet">Save details</button></details>
    <h4 class="crm-h">Staff notes</h4><textarea id="ccNotes" rows="3" placeholder="Internal notes – not shown to the customer">${esc(c.notes || '')}</textarea><button class="btn ghost small-btn" id="ccSaveNotes">Save notes</button>
    <details class="cc-sec"><summary><b>Orders (${(c.orders || []).length})</b> <span class="muted small">${(c.orders || [])[0] ? stLabel(ordStatus(c.orders[0])) : ''}</span></summary>${(c.orders || []).length ? `<div class="crm-orders">${c.orders.map(o => `<div class="cc-ord"><b>${esc(o.id)}</b><br><small class="muted">${fmtDate(o.date)} · ${esc(o.product)}${o.design?.text ? ' · “' + esc(o.design.text) + '”' : ''} · ${(o.sides || []).join('+')}${o.scanPending ? ' · 📷 scan pending' : ''}</small>
      <div class="cc-st"><select class="st-sel st-${ordStatus(o)}" data-oid="${esc(o.id)}">${STATUSES.map(([k, n]) => `<option value="${k}" ${k === ordStatus(o) ? 'selected' : ''}>${n}</option>`).join('')}</select><small class="muted cc-hist">${ordHist(o).map(h => `${stLabel(h.status)} ${new Date(h.at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`).join(' → ')}</small></div></div>`).join('')}</div>` : '<p class="muted small">No orders yet.</p>'}
    <div class="cc-reorder"><button class="btn primary big" id="crmReorder">↻ Same again</button><button class="btn ghost big" id="crmReorderChg">🎨 Change product / colours</button></div><p class="tiny muted">Reorder regenerates the print files from the stored scan – no rescan needed.</p></details>
    <details class="cc-sec"><summary><b>Detected problems &amp; last settings</b></summary>
    <div class="zone-chips">${probs.length ? probs.map(n => `<span class="zchip">${esc(n)}</span>`).join('') : '<span class="muted small">none</span>'}</div>
    <table class="params">${Object.entries(pf).map(([sd, x]) => `<tr><td>${sideName(sd)}</td><td>${R.ARCH_TYPES[x.archType]?.short} · arch ${x.archHeight} mm · cup ${x.heelCupDepth} mm${x.medialPost ? ' · post ' + x.medialPost + '°' : ''}${x.lateralWedge ? ' · wedge ' + x.lateralWedge + '°' : ''}${x.heelLift ? ' · lift ' + x.heelLift + ' mm' : ''}${x.metPad ? ' · met pad' : ''} · ${x.shore}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">–</td></tr>'}
      <tr><td>Product</td><td>${esc(R.PRODUCTS.find(p => p.id === s.productId)?.name || '–')}${s.design ? ' · ' + esc(PAL(s.design.colors?.base).name) + ' / ' + esc(PAL(s.design.colors?.top).name) : ''}</td></tr></table></details>
    <div class="crm-actions"><button class="btn ghost" id="crmLoad">Open in dashboard</button><button class="btn ghost" id="crmDel"${cloudOn() && !Cloud.isAdmin ? ' disabled title="Admins only"' : ''}>Delete</button></div>
`;
  if (crmSplitOn()) { $('#crmDetail').innerHTML = card; $('#sheet').classList.add('hidden'); $('#sheet').dataset.cid = ''; document.body.classList.add('crm-has-detail'); }
  else { sheet(card); }
  bindVisits(c, vs); $('#ccNewVisit').onclick = () => openScanVisit(c.id);
  const root = custRoot(); root.dataset.cid = c.id;
  root.querySelectorAll('.cc-st select').forEach(sel => sel.onchange = () => setOrderStatus(c.id, sel.dataset.oid, sel.value));
  root.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => { const t = b.dataset.tag; c.tags = c.tags.includes(t) ? c.tags.filter(x => x !== t) : [...c.tags, t]; saveCustomerMeta(c, 'Tags updated'); openCustomer(c.id); });
  $('#ccTagAdd').onclick = () => { const t = $('#ccTagIn').value.trim().replace(/\s+/g, ' ').slice(0, 24); if (!t) return; const pre = TAG_PRESETS.find(p => p.toLowerCase() === t.toLowerCase()) || t; if (!c.tags.includes(pre)) c.tags = [...c.tags, pre]; saveCustomerMeta(c, 'Tag added'); openCustomer(c.id); };
  $('#ccSaveDet').onclick = () => { const n = $('#ccName').value.trim(); if (!n) { toast('Name is required'); return; } Object.assign(c, { name: n, phone: $('#ccPhone').value.trim(), email: $('#ccEmail').value.trim() }); saveCustomerMeta(c, 'Details saved'); openCustomer(c.id); renderCRM(); };
  $('#ccSaveNotes').onclick = () => { c.notes = $('#ccNotes').value.trim(); saveCustomerMeta(c, 'Notes saved'); };
  $('#crmLoad').onclick = () => { loadCustomer(c); $('#sheet').classList.add('hidden'); show('s-staff'); toast(c.name + ' loaded'); };
  $('#crmReorder').onclick = () => doReorder(c, null);
  $('#crmReorderChg').onclick = () => openReorder(c.id);
  $('#ccAddScan') && ($('#ccAddScan').onclick = () => openAddScan(c.id));
  $('#crmDel').onclick = async () => {
    if (cloudOn() && !Cloud.isAdmin) { toast('Only an admin can delete customers'); return; }
    if (!confirm('Delete ' + c.name + (cloudOn() ? ' (cloud record, scans and STL files)?' : ' from this device?'))) return;
    if (cloudOn()) { try { await cloudQueue; await deleteCustomerCloud(c); } catch (e) { toast('Delete failed: ' + e.message, 4500); return; } }
    crmSave(crmAll().filter(x => x.id !== c.id)); if (state.customerId === c.id) state.customerId = null; $('#sheet').classList.add('hidden'); if ($('#crmDetail')) $('#crmDetail').innerHTML = '<div class="crm-detail-empty muted">Select a customer to see their scans, visits and orders.</div>'; renderCRM(); };
}
// v11.1: add the 3D scan later for a "scan pending" customer -> regenerate the print files of the pending order(s)
const custScanPending = c => !!c.scanPending || needsScanFeet(c.feet);
function openAddScan(cid) { openScanVisit(cid); }
/* ---- v11.2 scan visits: date/time + feet + files + simple payment (the heart of the CRM) ---- */
const VISIT_METHODS = ['Cash', 'GCash', 'Card', 'Bank transfer'];
const feetCode = sides => sides.includes('R') && sides.includes('L') ? 'both' : sides.includes('L') ? 'L' : 'R';
const FEET_LABEL = { both: 'Both feet', R: 'Right foot', L: 'Left foot' };
const phtDT = iso => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const phtTime = iso => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' });
const toLocalInput = iso => new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 16);
const fromLocalInput = v => new Date(v + ':00+08:00').toISOString();
const histKey = h => h.id || h.sig || (h.side + '|' + h.date);
function newVisit(sides, feet, refs, date = new Date().toISOString()) {
  return { id: crypto.randomUUID(), date, feet: feetCode(sides), files: Object.fromEntries(sides.map(s => [s, feet[s]?.file || null])), sources: Object.fromEntries(sides.map(s => [s, feet[s]?.source || null])),
    lengths: Object.fromEntries(sides.map(s => [s, feet[s]?.length || null])), refs, payment: { amount: null, status: 'unpaid', method: null }, notes: '', by: staffName() || null };
}
// real visits + visits derived from older scans that were saved before v11.2 (grouped by minute)
function visitsOf(c) {
  const real = (c.visits || []).slice(), used = new Set(real.flatMap(v => v.refs || []));
  const groups = new Map();
  for (const h of scanHistoryOf(c)) { if (h.current && real.length) continue; const k = histKey(h); if (used.has(k)) continue; const g = String(h.date || '').slice(0, 16); const x = groups.get(g) || { date: h.date, sides: [], files: {}, sources: {}, lengths: {}, refs: [] };
    if (!x.sides.includes(h.side)) { x.sides.push(h.side); x.files[h.side] = h.file || null; x.sources[h.side] = h.source; x.lengths[h.side] = h.length; } x.refs.push(k); groups.set(g, x); }
  const derived = [...groups.values()].map(x => ({ id: null, derived: true, date: x.date, feet: feetCode(x.sides), files: x.files, sources: x.sources, lengths: x.lengths, refs: x.refs, payment: { amount: null, status: 'unpaid', method: null }, notes: '' }));
  return [...real, ...derived].sort((a, b) => new Date(b.date) - new Date(a.date));
}
function saveVisit(cid, v) {
  const list = crmAll(), c = list.find(x => x.id === cid); if (!c) return null;
  if (!v.id) { v.id = crypto.randomUUID(); delete v.derived; }
  c.visits = c.visits || []; const i = c.visits.findIndex(x => x.id === v.id); if (i >= 0) c.visits[i] = v; else c.visits.push(v);
  crmSave(list); if (cloudOn()) cloudJob('scan visit', () => upsertVisitCloud(c, v));
  return { c, v };
}
function visitHtml(c, v, i) {
  const sides = v.feet === 'both' ? ['L', 'R'] : [v.feet], p = v.payment || {};
  const fileLine = sides.map(s => `${s}: ${v.files?.[s] ? esc(v.files[s]) : esc(SRC_LABEL[v.sources?.[s]] || v.sources?.[s] || '–')}${v.lengths?.[s] ? ' · ' + v.lengths[s] + ' mm' : ''}`).join('<br>');
  return `<div class="visit ${p.status === 'paid' ? 'is-paid' : ''}" data-vi="${i}"><div class="v-top"><b>${phtDT(v.date)}</b><span class="feet-badge">${FEET_LABEL[v.feet] || v.feet}</span></div>
    <small class="v-files">${fileLine}</small>${v.notes ? `<small class="muted">📝 ${esc(v.notes)}</small>` : ''}
    <div class="v-pay"><label class="v-amt">₱<input type="number" min="0" step="1" inputmode="decimal" placeholder="Amount" value="${p.amount ?? ''}" data-f="amount"></label>
      <div class="v-st"><button data-st="paid" class="${p.status === 'paid' ? 'on' : ''}">Paid</button><button data-st="unpaid" class="${p.status !== 'paid' ? 'on' : ''}">Unpaid</button></div>
      <select data-f="method"><option value="">Method</option>${VISIT_METHODS.map(m => `<option ${m === p.method ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
    <div class="v-act">${sides.map(s => `<button class="btn ghost" data-v3s="${s}">View 3D ${s}</button>`).join('')}<button class="btn ghost" data-vedit="1">✏ Edit</button><button class="btn ghost" data-vrc="1">🧾</button></div></div>`;
}
function bindVisits(c, vs) {
  $$('#sheet .visit').forEach(el => {
    const v = vs[+el.dataset.vi], save = msg => { const r = saveVisit(c.id, v); if (r) { Object.assign(c, r.c); toast(msg + (cloudOn() ? ' (cloud)' : '')); } };
    el.querySelector('[data-f="amount"]').onchange = e => { const n = e.target.value === '' ? null : Math.max(0, Math.round(+e.target.value * 100) / 100); v.payment = { ...v.payment, amount: n }; save('Payment amount saved'); };
    el.querySelector('[data-f="method"]').onchange = e => { v.payment = { ...v.payment, method: e.target.value || null }; save('Payment method saved'); };
    el.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { v.payment = { ...v.payment, status: b.dataset.st }; el.querySelectorAll('[data-st]').forEach(x => x.classList.toggle('on', x === b)); el.classList.toggle('is-paid', b.dataset.st === 'paid'); save(b.dataset.st === 'paid' ? 'Marked paid' : 'Marked unpaid'); });
    el.querySelectorAll('[data-v3s]').forEach(b => b.onclick = () => { const s = b.dataset.v3s, h = scanHistoryOf(c).find(h => h.side === s && (v.refs || []).includes(histKey(h))) || scanHistoryOf(c).find(h => h.side === s && Math.abs(new Date(h.date) - new Date(v.date)) < 120e3) || { side: s, date: v.date, length: v.lengths?.[s], width: c.feet?.[s]?.width, archType: c.feet?.[s]?.archType, source: v.sources?.[s] }; viewScan3D(c, h); });
    el.querySelector('[data-vedit]').onclick = () => openScanVisit(c.id, v);
    el.querySelector('[data-vrc]').onclick = () => visitReceipt(c, v);
  });
}
async function visitReceipt(c, v) {
  const sides = v.feet === 'both' ? ['L', 'R'] : [v.feet], p = v.payment || {};
  const lines = [FEET_LABEL[v.feet] + ' · ' + phtDT(v.date), ...sides.map(s => `${sideName(s)}: ${v.files?.[s] || SRC_LABEL[v.sources?.[s]] || '–'}${v.lengths?.[s] ? ' · ' + v.lengths[s] + ' mm' : ''}`)];
  const d = { receiptNo: 'SV-' + dayKey(v.date).replace(/-/g, '') + '-' + String(v.id || 'X').slice(0, 4).toUpperCase(), date: v.date, customer: { name: c.name, phone: c.phone, email: c.email }, items: [{ title: 'Foot scan visit', lines, qty: '1', unit: +p.amount || 0, n: 1 }],
    discount: 0, payment: { method: p.method, paid: p.status === 'paid' }, staffName: staffName(), notes: v.notes || '', biz: bizSettings(), test: isTestCust(c), ...logoData() };
  try { const r = await buildReceiptPdf(d); downloadBlob(r.blob, r.name); toast('Receipt downloaded'); } catch (e) { toast('Could not create the receipt: ' + e.message, 4000); }
}
// add a scan visit (with optional scan files + payment) or edit an existing one
function openScanVisit(cid, edit = null) {
  const c = crmAll().find(x => x.id === cid); if (!c) return;
  const isNew = !edit, got = {}; if (isNew) loadCustomer(c);
  const form = { date: edit?.date || new Date().toISOString(), amount: edit?.payment?.amount ?? '', status: edit?.payment?.status || 'unpaid', method: edit?.payment?.method || '', notes: edit?.notes || '' };
  const keep = () => { if (!$('#svDate')) return; form.date = $('#svDate').value ? fromLocalInput($('#svDate').value) : form.date; form.amount = $('#svAmt').value; form.method = $('#svMethod').value; form.notes = $('#svNotes').value; };
  const draw = () => {
    sheet(`<div class="row-between"><h3 style="margin:0">${isNew ? '＋ New scan visit' : '✏ Scan visit'} – ${esc(c.name)}</h3><button class="btn ghost small-btn" id="svBack">← Back</button></div>
      ${isNew ? `<p class="small muted">Upload the 3D scan of one or both feet (STL, OBJ, PLY, or a ZIP of an OBJ – from the Files app, including 3d Scanner App, Polycam and Heges). Left/right is detected automatically. You can also save the visit without a file.</p>
      <div class="scan-feet">${['L', 'R'].map(sd => `<div class="sf ${got[sd] ? 'done' : ''}"><div class="sf-ic">${got[sd] ? '✓' : sd === 'L' ? '①' : '②'}</div><div><b>${sideName(sd)} foot</b><small>${got[sd] ? esc(got[sd]) + ' · ' + state.feet[sd].length + ' mm' : 'no file yet'}</small></div></div>`).join('')}</div>
      <label class="btn ghost big file-btn"><span>📂 ${Object.keys(got).length ? 'Upload the other foot' : 'Upload scan file(s)'}</span><input type="file" id="svFile" accept=".stl,.obj,.ply,.zip,application/zip,application/octet-stream,*/*" multiple></label><p class="tiny" id="svMsg"></p>`
      : `<p class="small muted">${FEET_LABEL[edit.feet]} · ${['R', 'L'].filter(s => edit.files?.[s]).map(s => esc(edit.files[s])).join(', ') || 'no file'}</p>`}
      <label class="field">Date &amp; time (Philippine time)<input type="datetime-local" id="svDate" value="${toLocalInput(form.date)}"></label>
      <h4 class="crm-h">Payment</h4>
      <div class="v-pay big"><label class="v-amt">₱<input type="number" id="svAmt" min="0" step="1" inputmode="decimal" placeholder="Amount" value="${form.amount}"></label>
        <div class="v-st" id="svSt"><button data-st="paid" class="${form.status === 'paid' ? 'on' : ''}">Paid</button><button data-st="unpaid" class="${form.status !== 'paid' ? 'on' : ''}">Unpaid</button></div>
        <select id="svMethod"><option value="">Method</option>${VISIT_METHODS.map(m => `<option ${m === form.method ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
      <label class="field">Notes<input id="svNotes" maxlength="300" value="${esc(form.notes)}" placeholder="optional"></label>
      <button class="btn primary big" id="svSave">💾 Save scan visit</button>
      ${!isNew && edit.id && (!cloudOn() || Cloud.isAdmin) ? '<button class="btn ghost" id="svDel">Delete this visit</button>' : ''}`);
    $('#svBack').onclick = () => openCustomer(c.id);
    $$('#svSt button').forEach(b => b.onclick = () => { form.status = b.dataset.st; $$('#svSt button').forEach(x => x.classList.toggle('on', x === b)); });
    if ($('#svFile')) { bindScanInput($('#svFile')); $('#svFile').onchange = async e => {
      keep();
      for (const f of [...e.target.files]) {
        try { $('#svMsg').textContent = 'Reading ' + f.name + '…';
          const { raw, res, name } = await ingestScan(f, { progress: m => $('#svMsg') && ($('#svMsg').textContent = m) });
          const sd = applyAligned(res, name, raw); state.nudge[sd] = {}; got[sd] = name;
        } catch (err) { console.warn(err); toast("We couldn't read this 3D scan file. Please check that it's a valid STL file and try again.", 5000); } /* v17.0 L3 */
        finally { hideLoadProg(); }
      }
      draw();
    }; }
    $('#svDel') && ($('#svDel').onclick = async () => {
      if (!confirm('Delete this scan visit?')) return;
      if (cloudOn()) { try { await cloudQueue; await deleteVisitCloud(edit.id); } catch (e) { toast('Delete failed: ' + e.message, 4500); return; } }
      const list = crmAll(), cc = list.find(x => x.id === c.id); cc.visits = (cc.visits || []).filter(x => x.id !== edit.id); crmSave(list); toast('Visit deleted'); openCustomer(c.id);
    });
    $('#svSave').onclick = () => {
      keep();
      const pay = { amount: form.amount === '' ? null : Math.max(0, Math.round(+form.amount * 100) / 100), status: form.status, method: form.method || null };
      if (!isNew) { const v = { ...edit, date: form.date, payment: pay, notes: form.notes.trim() }; saveVisit(c.id, v); toast('Scan visit saved' + (cloudOn() ? ' (cloud)' : '')); openCustomer(c.id); return; }
      const sides = Object.keys(got);
      if (sides.length) applyAddedScan(c, got, { date: form.date, payment: pay, notes: form.notes.trim() });
      else { const v = newVisit([], {}, [], form.date); v.feet = 'both'; v.files = {}; v.payment = pay; v.notes = form.notes.trim() || 'Visit without scan file'; saveVisit(c.id, v); toast('Scan visit saved'); openCustomer(c.id); }
    };
  };
  draw();
}
function applyAddedScan(c0, got, vi = {}) {
  const list = crmAll(), c = list.find(x => x.id === c0.id) || c0, now = new Date().toISOString();
  Object.assign(c, snapshot(), { updatedAt: now });
  c.scanHistory = c.scanHistory || [];
  for (const sd of Object.keys(got)) { const f = state.feet[sd], sig = scanSig(f); if (!c.scanHistory.some(h => h.sig === sig)) c.scanHistory.push({ sig, side: sd, source: f.source, file: f.file || null, length: f.length, width: f.width, archType: f.archType, csi: f.csi, date: now }); }
  c.scanPending = needsScanFeet(state.feet);
  const vsides = Object.keys(got), visit = newVisit(vsides, state.feet, vsides.map(sd => scanSig(state.feet[sd])), vi.date || now); if (vi.payment) visit.payment = vi.payment; visit.notes = vi.notes || '';
  c.visits = c.visits || []; c.visits.push(visit);
  const pend = (c.orders || []).filter(o => o.scanPending && ordStatus(o) !== 'cancelled'), regen = [];
  for (const o of pend) {
    const stls = Object.keys(state.feet).map(sd => buildStl(sd, o.id));
    const spec = { ...buildSpec(o.id, stls.map(x => x.info)), customer: { id: c.id, name: c.name, phone: c.phone }, regeneratedFromScan: now };
    o.scanPending = c.scanPending; o.scanAddedAt = now; o.feetInfo = Object.fromEntries(Object.keys(state.feet).map(s => [s, { length: state.feet[s].length, source: state.feet[s].source }]));
    regen.push({ o, stls, spec });
  }
  crmSave(list);
  regen.forEach(({ o, stls, spec }, k) => { setTimeout(() => download(`${o.id}-spec.json`, JSON.stringify(spec, null, 2), 'application/json'), 900 * k); stls.forEach((x, i) => setTimeout(() => download(x.name, x.data, 'model/stl'), 900 * k + 400 * (i + 1))); });
  if (cloudOn()) { const files = rawMeshFiles(); cloudJob('scan', async () => { await saveCustomerCloud(c, files); visit.refs = vsides.map(sd => c.scanIds?.[sd]).filter(Boolean); await upsertVisitCloud(c, visit); for (const { o, stls, spec } of regen) await insertOrderCloud(c, o, spec, stls); }); }
  toast(regen.length ? `Scan saved · ${regen.length} order(s) regenerated from the 3D scan${c.scanPending ? ' (one foot still pending)' : ''}` : 'Scan saved' + (c.scanPending ? ' (one foot still pending)' : ''), 4200);
  renderCRM(); openCustomer(c.id);
}
let scanViewer = null, scanViewerEl = null;
async function viewScan3D(c, h) {
  if (!h) return;
  scanViewerEl ||= Object.assign(document.createElement('div'), { className: 'viewer scan3d', id: 'scanViewer' });
  sheet(`<div class="row-between"><h3 style="margin:0">${sideName(h.side)} foot · ${dShort(h.date)}</h3><button class="btn ghost small-btn" id="sv3Back">← Back</button></div><p class="small muted" id="sv3Note">Loading…</p><div id="sv3Host"></div><p class="tiny muted">${h.length || '–'} × ${h.width || '–'} mm${h.archType ? ' · ' + esc(R.ARCH_TYPES[h.archType]?.name || h.archType) : ''}${h.csi != null ? ' · CSI ' + h.csi + '%' : ''} · drag to rotate, pinch to zoom.</p>`);
  $('#sv3Host').appendChild(scanViewerEl); $('#sv3Back').onclick = () => openCustomer(c.id);
  scanViewer ||= new Viewer(scanViewerEl, { free: true }); scanViewer.resize(); if (scanViewer.shadow) scanViewer.shadow.visible = false;
  const illus = why => { scanViewer.set(buildFoot({ L: h.length || 250, W: h.width || 95, archType: h.archType || 'normal', side: h.side, peak: h.peakForefootPressure || 0.8 }), false); scanViewer.view('outside', false, h.side === 'L' ? 1 : -1); $('#sv3Note').textContent = 'Illustration from the saved measurements' + (why ? ' – ' + why : '') + '.'; };
  if (h.meshPath && cloudOn()) {
    try { const url = await signedUrl('scans', h.meshPath), buf = await (await fetch(url)).arrayBuffer(); const raw = objToGeo(new STLLoader().parse(buf)); const res = alignScan(raw, h.file || 'scan.stl'); scanViewer.set(heightColored(res.geo), false); $('#sv3Note').textContent = 'Original 3D scan from cloud storage (heat = contact zones).'; }
    catch (e) { console.warn(e); illus('the raw scan could not be loaded (' + e.message + ')'); }
  } else illus(h.source === 'file' ? 'the raw scan file is kept only in cloud storage' : h.source === 'manual' ? 'measured by hand, no 3D scan' : h.source === 'self' ? 'from the customer’s shoe size, scan pending' : '');
}
function openReorder(cid) {
  const c = crmAll().find(x => x.id === cid); if (!c) return;
  const s = c.settings || {}, pid0 = s.design?.productId || s.productId || 'everyday', pid = R.DESIGN[pid0] ? pid0 : Object.keys(R.DESIGN)[0];
  const ds = { productId: pid, colors: { ...(s.design?.colors || { base: R.DESIGN[pid].def[0], top: R.DESIGN[pid].def[1] }) }, text: s.design?.text || '', size: s.design?.size || '' };
  const draw = () => {
    const d = R.DESIGN[ds.productId];
    sheet(`<div class="row-between"><h3 style="margin:0">↻ Reorder for ${esc(c.name)}</h3><button class="btn ghost small-btn" id="roBack">← Back</button></div><p class="small muted">Uses the saved scan – no rescan needed.</p>
      <label class="field">Product<select id="roProd">${Object.keys(R.DESIGN).map(id => `<option value="${id}" ${id === ds.productId ? 'selected' : ''}>${esc(R.PRODUCTS.find(p => p.id === id)?.name || id)}</option>`).join('')}</select></label>
      ${d.parts.map((part, i) => { const k = i ? 'top' : 'base'; return `<div class="ro-pal"><b class="small">${esc(part)}</b><div class="dz-sw">${R.PALETTE.map(pc => `<button class="sw ${pc.id === ds.colors[k] ? 'on' : ''}" data-k="${k}" data-c="${pc.id}" title="${esc(pc.name)}" style="background:${pc.hex}"></button>`).join('')}</div><small class="muted">${esc(PAL(ds.colors[k]).name)}</small></div>`; }).join('')}
      <label class="field">Initials (optional)<input id="roText" maxlength="${TEXT_RULES?.maxChars || 4}" value="${esc(ds.text)}" placeholder="e.g. JP"></label>
      <button class="btn primary big" id="roGo">Create order &amp; print files</button>`);
    $('#roBack').onclick = () => openCustomer(c.id);
    $('#roProd').onchange = e => { const nd = R.DESIGN[e.target.value]; ds.productId = e.target.value; ds.colors = { base: nd.def[0], top: nd.def[1] }; draw(); };
    $$('#sheet .ro-pal .sw').forEach(b => b.onclick = () => { ds.colors[b.dataset.k] = b.dataset.c; draw(); });
    $('#roText').oninput = e => { const v = cleanText(e.target.value); if (e.target.value.toUpperCase() !== v) e.target.value = v; ds.text = v; };
    $('#roGo').onclick = () => doReorder(c, ds);
  };
  draw();
}
async function doReorder(c, ds) {
  if (!Object.keys(c.feet || {}).length) { toast('This customer has no saved scan – take a new scan first', 4000); return; }
  $('#sheet').classList.add('hidden');
  loadCustomer(c);
  if (ds) { state.design = JSON.parse(JSON.stringify(ds)); applyDesign(); } else ensureProduct();
  if (designText() && !engraverReady()) { toast('Preparing initials…'); try { await loadEngraver(); } catch (e) { console.warn(e); } }
  const id = newOrderId(), stls = Object.keys(state.feet).map(sd => buildStl(sd, id));
  const spec = { ...buildSpec(id, stls.map(x => x.info)), customer: { id: c.id, name: c.name, phone: c.phone }, reorderFromSavedScan: true };
  download(`${id}-spec.json`, JSON.stringify(spec, null, 2), 'application/json');
  stls.forEach((x, i) => setTimeout(() => download(x.name, x.data, 'model/stl'), 400 * (i + 1)));
  recordOrder(id, 'reorder', spec, stls);
  toast(`Reorder ${id}: ${stls.length} print file(s) + spec created from the saved scan`, 4200);
  renderCRM(); openCustomer(c.id);
}
$('#crmSearch').oninput = renderCRM;
['#fTag', '#fProduct', '#fStatus', '#fScan', '#fFrom', '#fTo'].forEach(s => $(s).onchange = renderCRM);
$('#fClear').onclick = () => { ['#fTag', '#fProduct', '#fStatus', '#fScan', '#fFrom', '#fTo'].forEach(s => $(s).value = ''); renderCRM(); };
$$('#crmTabs button').forEach(b => b.onclick = () => { crmTab = b.dataset.t; renderCRM(); });
$$('#ordView button').forEach(b => b.onclick = () => { ordView = b.dataset.v; renderCRM(); });
window.__fixiCRM = { visitsOf, saveVisit, exportRows: () => exportRows(crmAll(), crmFilters()), buildXlsx, toCsv, readyOverdue, replacementDue, setOrderStatus };
$('#crmBtn').onclick = () => show('s-crm');
$('#crmSaveBtn').onclick = () => {
  const cur = crmAll().find(x => x.id === state.customerId);
  sheet(`<h3>Save customer</h3><label class="field">Name<input id="svName" value="${esc(cur?.name || '')}" placeholder="Full name"></label><label class="field">Mobile<input id="svPhone" inputmode="tel" value="${esc(cur?.phone || '')}" placeholder="09xx xxx xxxx"></label><button class="btn primary big" id="svOk">Save scans + settings</button>`);
  $('#svOk').onclick = () => { const n = $('#svName').value.trim(); if (!n) return toast('Name required'); const c = saveCurrentCustomer(n, $('#svPhone').value.trim()); $('#sheet').classList.add('hidden'); toast('Saved: ' + c.name); renderStaff(); };
};
$('#crmNewBtn').onclick = () => { state.rx = null; state.edit = null; state.feet = {}; state.uploaded = {}; state.qa = {}; state.staffAdds = new Set(); state.staffRemoves = new Set(); state.archOverride = {}; state.fitOver = {}; state.customerId = null; state.product = null; show('s-scan'); };

/* ---------------- v9: design first – catalog -> designer -> summary -> scan ---------------- */
function renderCatalog() {
  $('#catalogGrid').innerHTML = R.CATALOG.map(id => R.PRODUCTS.find(p => p.id === id)).filter(isCustomerInsole).map(p => {
    const d = R.DESIGN[p.id], c = d.def.map(PAL), soon = p.kind !== 'insole';
    return `<button class="cat-card ${soon ? 'cat-soon-card' : ''} ${state.design?.productId === p.id ? 'on' : ''}" data-id="${p.id}" data-soon="${soon ? '1' : '0'}">${soon ? '<span class="cat-soon-badge">Coming Soon</span>' : ''}<img src="${p.image}" alt="${esc(p.name)}" loading="lazy">
      <div class="cat-body"><b>${esc(p.name.replace('Fixifoot ', ''))}</b><small>${esc(p.tagline || '')}</small>
      <div class="cat-meta"><span class="cat-sw v21-mat-line"><span class="v21-mat-sw" aria-hidden="true"></span>Matte-black TPU</span><span class="cat-price">${soon ? 'Coming Soon' : peso(priceOf(p.id))}</span></div></div></button>`; }).join('');
  $$('#catalogGrid .cat-card').forEach(b => b.onclick = () => {
    if (b.dataset.soon === '1') { toast('Custom 3D-printed sandals are coming soon — explore Custom Insoles today.'); return; }
    if (state.design?.productId !== b.dataset.id) startDesign(b.dataset.id);
    show('s-design');
  });
}
let designViewer = null, dzTimer = null;
// v21: core insoles are single-piece matte-black TPU - no colour choice anywhere in the customer flow
const MATTE_BLACK = '#111111';
const materialRowHtml = () => '<div class="v21-material"><span class="v21-mat-sw" aria-hidden="true"></span><span><b>Material</b> · Matte-black TPU, single piece</span></div>';
function renderDesignRows(el, onChange) {
  if (isCustomerInsole(state.design ? R.PRODUCTS.find(x => x.id === state.design.productId) : state.product) || !state.product) { el.innerHTML = materialRowHtml(); return; }
  const dp = designParts();
  el.innerHTML = dp.map((d, i) => `<div class="dz-row"><div class="dz-lbl"><b>${esc(d.part)}</b> <span class="muted">· ${esc(d.name)}</span><span class="staff-only tiny muted"> · extruder ${d.extruder}</span></div>
    <div class="dz-sw">${R.PALETTE.map(c => `<button class="sw ${c.id === (i ? state.design.colors.top : state.design.colors.base) ? 'on' : ''}" data-k="${i ? 'top' : 'base'}" data-c="${c.id}" title="${esc(c.name)}" aria-label="${esc(d.part + ': ' + c.name)}" style="background:${c.hex}"></button>`).join('')}</div></div>`).join('');
  el.querySelectorAll('.sw').forEach(b => b.onclick = () => { state.design.colors[b.dataset.k] = b.dataset.c; applyDesign(); onChange(); });
}
function engravingNow() { const p = ensureProduct(); return p.dual ? (dualCache.R?.v?.engraving || dualCache.L?.v?.engraving || null) : (engDispCache.info || null); }
// close-up of the engraved heel: from above (or below for underside text), toes pointing up on screen so the initials read normally
function focusHeel(v, at) { const c = v.controls, below = at.where === 'bottom'; c.autoRotate = false; c.target.set(at.x, below ? 0 : 4, at.z); v.camera.position.set(at.x, below ? -165 : 175, at.z + (below ? 1 : -1) * at.dir * 100); c.update(); }
const CLIN_PADS = [
  { key: 'metPad', title: 'Metatarsal Dome', copy: 'A soft dome behind the ball of the foot spreads pressure.' },
  { key: 'heelSpur', title: 'Heel Spur Offload', copy: 'A cushioned pocket under the heel takes pressure off the sore spot.' },
  { key: 'woundOffload', title: 'Diabetic / Wound Offload', copy: 'Soft relief pockets under metatarsal heads & hallux.' },
];
// v19.1: Fixifoot Kids has a hard clinical lock of 0 Metatarsal Dome (engine: model.noMetDome)
function kidsMetLocked() { const id = state.design?.productId || state.product?.id; const p = R.PRODUCTS.find(x => x.id === id) || state.product; return id === 'kids' || !!p?.model?.noMetDome; }
function enforceKidsMetLock() {
  if (!kidsMetLocked()) return false;
  let changed = false;
  for (const rel of [state.relief, state.design?.relief]) if (rel && rel.metPad) { rel.metPad = false; changed = true; }
  if (state.relief && state.design && state.design.relief !== state.relief) state.relief.metPad = false;
  return changed;
}
function renderClinicalPads(el, onChange) {
  if (!el) return;
  const rel = (state.design ? (state.design.relief ||= {}) : (state.relief ||= {}));
  enforceKidsMetLock();
  const kidsLock = kidsMetLocked();
  el.innerHTML = CLIN_PADS.map(o => {
    const locked = kidsLock && o.key === 'metPad';
    const val = locked ? false : (rel[o.key] || false), on = !!val, lv = typeof val === 'string' ? val : 'med';
    return `<div class="clin-pad-item ${on ? 'on' : ''}${locked ? ' locked' : ''}" data-cp-card="${o.key}">
      <button type="button" class="clin-pad-toggle" role="switch" aria-checked="${on ? 'true' : 'false'}" data-cp-t="${o.key}"${locked ? ' disabled aria-disabled="true"' : ''}>
        <div><b>${o.title}</b><small>${locked ? 'Not used for Kids – the Grow model keeps a smooth forefoot.' : o.copy}</small></div>
        <span class="clin-pad-state">${locked ? 'Locked off for Kids' : on ? 'On' : 'Off'}</span>
      </button>
      <div class="clin-pad-levels" ${on ? '' : 'hidden'}>
        ${[['low', 'Low'], ['med', 'Medium'], ['high', 'High']].map(([k, lbl]) => `<button type="button" class="clin-pad-lvl ${lv === k ? 'on' : ''}" data-cp-l="${o.key}:${k}">${lbl}</button>`).join('')}
      </div>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-cp-t]').forEach(b => b.onclick = () => {
    const k = b.dataset.cpT; if (k === 'metPad' && kidsMetLocked()) { enforceKidsMetLock(); renderClinicalPads(el, onChange); return; } rel[k] = rel[k] ? false : 'med';
    state.relief = { ...rel }; if (state.design) state.design.relief = { ...rel };
    renderClinicalPads(el, onChange); onChange();
  });
  el.querySelectorAll('[data-cp-l]').forEach(b => b.onclick = () => {
    const [k, lv] = b.dataset.cpL.split(':'); if (k === 'metPad' && kidsMetLocked()) return; rel[k] = lv;
    state.relief = { ...rel }; if (state.design) state.design.relief = { ...rel };
    renderClinicalPads(el, onChange); onChange();
  });
}
function applyModelCamera(viewer, p) {
  const cam = p?.model?.profile?.camera;
  if (!viewer || !cam) return;
  const az = (cam[0] * Math.PI) / 180, el = (cam[1] * Math.PI) / 180, dist = 330;
  viewer.camera.position.set(dist * Math.cos(el) * Math.sin(az), Math.max(24, dist * Math.sin(el) + 18), dist * Math.cos(el) * Math.cos(az));
  viewer.controls?.target?.set(0, 6, 0);
  viewer.controls?.update?.();
}
function renderDesign(keepView = true) {
  const ds = state.design; if (!ds) return; const p = ensureProduct(), d = R.DESIGN[p.id];
  $('#dzTitle').textContent = p.name; $('#dzTag').textContent = p.tagline || ''; $('#dzPrice').textContent = peso(priceOf(p.id));
  renderDesignRows($('#dzRows'), () => renderDesign(true));
  if (p.shoe?.type === 'clog') { $('#dzRows').insertAdjacentHTML('beforeend', `<label class="switch dz-row"><input type="checkbox" id="dzHeelStrap" ${state.heelStrap ? 'checked' : ''}> <b>Heel strap</b> <span class="muted">· pivots up or down</span></label>`); $('#dzHeelStrap').onchange = e => { state.heelStrap = e.target.checked; renderDesign(true); }; }
  designViewer ||= new Viewer($('#designViewer'));
  const obj = productObject('R', currentSpec('R'), { zonesOn: false });
  applyPrintedTpu(obj); forceMatteBlack(obj, p);
  designViewer.set(obj, keepView && !!designViewer.obj);
  if (!keepView && p.model?.profile?.camera) applyModelCamera(designViewer, p);
  renderClinicalPads($('#dzReliefRows'), () => renderDesign(true));
  const t = $('#dzText');
  { const e = engravingNow(), k = designText() + '|' + p.id; if (e?.at && !e.error && designViewer.focusKey !== k) { designViewer.focusKey = k; focusHeel(designViewer, e.at); } else if (!designText()) designViewer.focusKey = null; } if (document.activeElement !== t) t.value = ds.text || '';
  const txt = designText(), eg = engravingNow(), where = d.text === 'bottom' ? 'on the underside of the heel (keeps the top smooth for sensitive feet)' : (d.textU || 0) > .25 ? 'into the midfoot (so it never touches a pressure zone)' : 'into the heel';
  $('#dzTextNote').innerHTML = !txt ? `Up to ${TEXT_RULES.maxChars} letters or numbers, engraved ${where}.` : !engraverReady() || eg?.pending ? 'Preparing the engraving…'
    : eg?.error ? `⚠️ ${esc(/long/.test(eg.error) ? 'Too long to fit on the heel – try fewer letters.' : 'Engraving not possible on this model – we will add it as a note for our team.')}`
    : `✓ “${esc(txt)}” engraved ${where} – ${eg?.capHeightMm ?? TEXT_RULES.capMm} mm letters, ${TEXT_RULES.depthMm} mm deep${p.dual?.type === 'layer' && d.text === 'top' ? ', shown in your ' + esc(designParts()[0].name.toLowerCase()) + ' base colour' : ''}.`;
  $('#dzSize').innerHTML = `<option value="">My scan will measure it (recommended)</option>` + Array.from({ length: 13 }, (_, i) => 35 + i).map(eu => `<option value="${eu}" ${String(ds.size) === String(eu) ? 'selected' : ''}>EU ${eu} · US M ${eu - 33} / W ${eu - 31.5}</option>`).join('');
  $('#dzNext').textContent = `Continue – ${peso(priceOf(p.id))}`;
}
$('#dzText').oninput = e => { const v = cleanText(e.target.value); if (e.target.value.toUpperCase() !== v) e.target.value = v; state.design.text = v; clearTimeout(dzTimer); dzTimer = setTimeout(() => { if (!engraverReady()) loadEngraver().then(() => renderDesign(true)); else renderDesign(true); }, 280); };
$('#dzSize').onchange = e => { state.design.size = e.target.value; state.sizeMode = e.target.value || 'scan'; renderDesign(true); };
$('#dzNext').onclick = () => {
  state.design.snapshot = null;
  try {
    if (designViewer && designViewer.obj) {
      designViewer.renderer.render(designViewer.scene, designViewer.camera);
      const glCanvas = designViewer.renderer.domElement;
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const g = c.getContext('2d');
      g.fillStyle = '#F2F5F8'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(glCanvas, 0, 0, c.width, c.height);
      // Verify snapshot is not blank/black
      const s = document.createElement('canvas'); s.width = 16; s.height = 16;
      const sg = s.getContext('2d'); sg.drawImage(glCanvas, 0, 0, 16, 16);
      const px = sg.getImageData(0, 0, 16, 16).data;
      let nonZero = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 10) nonZero++;
      if (nonZero > 4) state.design.snapshot = c.toDataURL('image/jpeg', 0.9);
    }
  } catch (e) { console.warn('snapshot', e); }
  show('s-summary');
};
function designSummary() {
  const ds = state.design, p = ensureProduct(), dp = designParts(p), mats = p.dual ? p.dual.bodies.map((b, i) => b.material + (isShoe(p) ? ' + ' + p.dual.extras.filter(e => (e.colorFrom ?? 0) === i).map(e => e.name.toLowerCase() + ' ' + e.material).join(', ') : '')).map(t => t.replace(/ \+ $/, '')) : p.kind === 'insole' ? ['TPU 90A', '–'] : ['TPU 95A (sole)', 'TPU 85A (' + (p.kind === 'slide' ? 'upper' : 'strap') + ')'];
  const eg = engravingNow(), txt = designText();
  return { productId: p.id, product: p.name, chosenBeforeScan: true, changedBy: ds.changedBy || 'customer', keptSuggestion: ds.keptSuggestion || null,
    colors: { extruder1: { part: dp[0].part, id: dp[0].id, name: dp[0].name, hex: dp[0].hex, material: mats[0] }, extruder2: { part: dp[1].part, id: dp[1].id, name: dp[1].name, hex: dp[1].hex, material: mats[1] } },
    text: txt || null, engraving: txt ? (eg && !eg.pending ? eg : { text: txt, note: 'engraving geometry is generated with the print files' }) : null,
    relief: ds.relief || null, size: ds.size ? 'EU ' + ds.size + ' (chosen)' : 'from scan', price: { currency: 'PHP', amount: priceOf(p.id) } };
}
function designDl() {
  if (isCustomerInsole(ensureProduct())) { const txt = designText(); return `<dl class="dz-dl"><dt>Material</dt><dd><span class="v21-mat-sw" aria-hidden="true"></span> Matte-black TPU, single piece</dd>${txt ? '<dt>Initials</dt><dd>“' + esc(txt) + '” engraved on the heel</dd>' : ''}</dl>`; }
  const dp = designParts(), txt = designText(), sw = c => `<span class="sw" style="background:${c.hex};width:16px;height:16px;display:inline-block;vertical-align:-3px"></span>`;
  return `<dl class="dz-dl"><dt>${esc(dp[0].part)}</dt><dd>${sw(dp[0])} ${esc(dp[0].name)}</dd><dt>${esc(dp[1].part)}</dt><dd>${sw(dp[1])} ${esc(dp[1].name)}</dd>${txt ? '<dt>Initials</dt><dd>“' + esc(txt) + '” engraved on the heel</dd>' : ''}</dl>`;
}
function renderSummary() {
  if (!state.design) return show('s-catalog', false); applyDesign();
  const p = ensureProduct(), ds = state.design;
  $('#designSummaryCard').innerHTML = `${ds.snapshot ? `<img class="ds-img" src="${ds.snapshot}" alt="Your design">` : `<img class="ds-img" src="${p.image}" alt="">`}
    <div class="row-between" style="margin:8px 0 4px"><b>${esc(p.name)}</b><span class="tag">${ds.size ? 'EU ' + esc(ds.size) : 'Size from scan'}</span></div>${designDl()}`;
  $('#dsPrice').textContent = peso(priceOf(p.id));
  const has = Object.keys(state.feet).length > 0; $('#dsScan').textContent = has ? 'Continue with my scan' : 'Next: scan my feet';
}
$('#dsScan').onclick = () => { if (Object.keys(state.feet).length) show(state.qa && Object.keys(state.qa).length ? 's-result' : 's-preview'); else show('s-scan'); };
// gentle suggestion: the rule engine may know a better model, but the customer's choice stays unless they (or staff) switch
function renderSuggestion(p) {
  const el = $('#designSuggest'); if (!el) return;
  const rec = recommendNow(), strong = rec.id !== 'everyday' || /Ball-of-foot/.test(rec.why);
  if (!state.design || rec.id === p.id || !strong || state.design.keptSuggestion === rec.id) { el.innerHTML = ''; return; }
  const rp = R.PRODUCTS.find(x => x.id === rec.id);
  el.innerHTML = `<div class="alert info suggest"><b>💡 A tip from your results</b><p>${rec.fromEngine ? `<span class="cust-only">${esc(rp.name)} may suit you even better. ${esc(customerRecommendation(rec))}</span><span class="staff-only">${esc(rp.name)} may suit you even better – ${esc(rec.why.charAt(0).toLowerCase() + rec.why.slice(1))}.</span>` : `${esc(rp.name)} may suit you even better – ${esc(rec.why.charAt(0).toLowerCase() + rec.why.slice(1))}.`} Your choice stays as it is unless you change it.</p>
    <div class="crm-actions"><button class="btn ghost" id="sgSwitch">Switch to ${esc(rp.name.replace('Fixifoot ', ''))} (keep my design)</button><button class="btn ghost" id="sgKeep">Keep ${esc(p.name.replace('Fixifoot ', ''))}</button></div></div>`;
  $('#sgSwitch').onclick = () => { state.design.productId = rp.id; state.design.switchedFrom = p.id; applyDesign(); toast('Switched to ' + rp.name); renderResult(false); };
  $('#sgKeep').onclick = () => { state.design.keptSuggestion = rec.id; renderResult(); };
}
// staff: design card + per-product prices (device setting; config.js window.FIXI_PRICES = { default: 9999, sport: 9999, … } for all devices)
function renderStaffDesign() {
  const el = $('#staffDesign'); if (!el) return;
  if (!state.design) { el.innerHTML = '<p class="tiny muted">Scan-first order (no design chosen before the scan). Colours from the product settings.</p><button class="btn ghost" id="sdStart">Start a design for this customer</button>'; $('#sdStart').onclick = () => { startDesign(ensureProduct().id); show('s-design'); }; }
  else { const d = designSummary(), eg = engravingNow();
    el.innerHTML = `<table class="params"><tr><td>Product</td><td>${esc(d.product)} · chosen by ${esc(d.changedBy)}${d.keptSuggestion ? ' · kept over suggested ' + esc(d.keptSuggestion) : ''}</td></tr>
      ${['extruder1', 'extruder2'].map((k, i) => `<tr><td>Extruder ${i + 1}</td><td><span class="sw" style="background:${d.colors[k].hex};width:14px;height:14px;display:inline-block;vertical-align:middle"></span> ${esc(d.colors[k].part)} – ${esc(d.colors[k].name)} ${esc(d.colors[k].hex)} · ${esc(d.colors[k].material)}</td></tr>`).join('')}
      <tr><td>Initials</td><td>${d.text ? `“${esc(d.text)}” – ${eg && !eg.error && !eg.pending ? `REAL geometry, ${esc(eg.location)}, ${eg.capHeightMm} mm letters, ${eg.depthMm} mm deep, min feature ${eg.minFeatureMm} mm (${esc(eg.method)})` : eg?.error ? '⚠️ ' + esc(eg.error) + ' – add by hand / note in spec' : 'generated with the print files'}` : '–'}</td></tr>
      <tr><td>Size</td><td>${esc(d.size)}</td></tr></table><button class="btn ghost" id="sdEdit">✏️ Edit design</button>`;
    $('#sdEdit').onclick = () => show('s-design'); }
  const pe = $('#priceEdit'); if (!pe) return;
  pe.innerHTML = R.CATALOG.map(id => R.PRODUCTS.find(p => p.id === id)).map(p => `<label class="price-row"><span>${esc(p.name.replace('Fixifoot ', ''))}</span><input type="number" min="0" step="1" inputmode="numeric" data-id="${p.id}" value="${priceOf(p.id)}"></label>`).join('');
}
$('#priceSave') && ($('#priceSave').onclick = () => { const o = {}; $$('#priceEdit input').forEach(i => { const v = Math.round(+i.value); if (v > 0) o[i.dataset.id] = v; }); try { localStorage.setItem(PRICE_KEY, JSON.stringify(o)); } catch { } toast('Prices saved on this device'); renderStaffDesign(); });
$('#priceReset') && ($('#priceReset').onclick = () => { localStorage.removeItem(PRICE_KEY); toast('Prices reset to ' + peso(window.FIXI_PRICES?.default ?? R.DEFAULT_PRICE)); renderStaffDesign(); });

/* ---------------- v10: staff settings, payment + PDF receipt ---------------- */
const staffName = () => (localStorage.getItem('fxStaffName') || Cloud.profile?.name || Cloud.profile?.email || '').trim();
function syncTestMode() { $$('.staff-test').forEach(e => e.classList.toggle('hidden', !(state.staff && testMode()))); }
function renderSettings() {
  const b = bizSettings(); [['bizName', 'name'], ['bizAddress', 'address'], ['bizTin', 'tin'], ['bizPhone', 'phone'], ['bizEmail', 'email']].forEach(([id, k]) => { if (document.activeElement !== $('#' + id)) $('#' + id).value = b[k]; });
  $('#bizState').textContent = bizConfigured(b) ? '· configured (PDF title “Receipt”)' : '· not set (PDF title “Acknowledgement Receipt”)';
  if (document.activeElement !== $('#staffNameIn')) $('#staffNameIn').value = staffName();
  $('#testModeChk').checked = testMode();
  if ($('#engUrlIn')) { if (document.activeElement !== $('#engUrlIn')) $('#engUrlIn').value = engineUrl(); const ov = !!localStorage.getItem('fxEngineUrl'); $('#engState').textContent = engineUrl() ? (ov ? '· custom URL on this device' : '· default URL') : '· not set'; }
  $('#offlineNote').textContent = !Cloud.configured ? 'Offline mode: cloud sync is not set up – data stays on this device (shop PIN).' : cloudOn() ? `☁️ Cloud connected · signed in as ${Cloud.profile.email}.` : '⚠️ Cloud unreachable – working offline with the shop PIN. Upload on-device customers from Customers when the cloud is back.';
}
$('#bizSave').onclick = () => { saveBizSettings({ name: $('#bizName').value.trim(), address: $('#bizAddress').value.trim(), tin: $('#bizTin').value.trim(), phone: $('#bizPhone').value.trim(), email: $('#bizEmail').value.trim() }); toast('Business details saved on this device'); renderSettings(); };
$('#staffNameIn').onchange = e => { localStorage.setItem('fxStaffName', e.target.value.trim()); toast('Staff name saved'); };
/* v15.4: engine URL settings + connection test */
if ($('#engSave')) {
  renderSettings(); // fill the engine URL even before the staff dashboard renders
  const showRes = r => { const el = $('#engTestOut'); el.textContent = r.ok ? `✅ OK – engine connected (${r.ms} ms${r.engineVersion ? ', ' + r.engineVersion : ''})` : `❌ Failed – ${r.error}${r.ms != null ? ' (' + r.ms + ' ms)' : ''}`; el.style.color = r.ok ? '#1a7f37' : '#c62828'; el.style.fontWeight = '700'; };
  $('#engSave').onclick = () => { const v = $('#engUrlIn').value.trim(); if (v && !/^https?:\/\//i.test(v)) { toast('Engine URL must start with https://'); return; } setEngineUrl(v); $('#engUrlIn').value = engineUrl(); renderSettings(); toast('Engine URL saved on this device'); };
  $('#engDefault').onclick = () => { setEngineUrl(''); $('#engUrlIn').value = defaultEngineUrl(); renderSettings(); toast('Using the default engine URL'); };
  $('#engTest').onclick = async () => { const u = $('#engUrlIn').value.trim() || defaultEngineUrl(); $('#engTestOut').textContent = 'Testing…'; $('#engTestOut').style.color = ''; const r = await testEngine(u); showRes(r); };
}
$('#testModeChk').onchange = e => { localStorage.setItem('fxStaffTest', e.target.checked ? '1' : '0'); syncTestMode(); toast(e.target.checked ? '🧪 Test tools on (staff only)' : 'Test tools off'); };
function logoData() { try { const im = $('.brand-logo'), c = document.createElement('canvas'); c.width = im.naturalWidth || 640; c.height = im.naturalHeight || 184; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return { logo: c.toDataURL('image/png'), logoAspect: c.width / c.height }; } catch { return {}; } }
function receiptData(c, o) {
  const d = o.design, fi = o.feetInfo || Object.fromEntries(Object.entries(c.feet || {}).map(([s, f]) => [s, { length: f.length, source: f.source }])), pay = o.payment || {};
  const lines = [];
  if (d?.colors) lines.push(`Colours: ${d.colors.extruder1.part} – ${d.colors.extruder1.name}; ${d.colors.extruder2.part} – ${d.colors.extruder2.name}`);
  else if (o.color) { const pc = R.PALETTE.find(x => x.hex.toLowerCase() === String(o.color).toLowerCase()); lines.push('Colour: ' + (pc ? pc.name : o.color)); }
  lines.push('Initials: ' + (d?.text ? `“${d.text}” (engraved)` : 'none'));
  const fl = ['R', 'L'].filter(s => fi[s]).map(s => `${sideName(s)} ${fi[s].length} mm`).join(' · ');
  const srcs = [...new Set(Object.values(fi).map(f => f.source))];
  lines.push(`Size: ${o.size || (fi.R || fi.L ? 'EU ' + sizeFromLength(Math.max(...Object.values(fi).map(f => f.length))).eu : '–')}${fl ? ' · foot length ' + fl : ''}`);
  lines.push(srcs.every(x => x === 'file') ? 'Custom-made from your 3D foot scan' : srcs.includes('manual') ? 'Custom-made from manual foot measurements' : srcs.includes('self') ? 'Made from your shoe size – scan pending' : 'Made to your measurements');
  const test = /\bTEST\b/i.test(c.name || '') || srcs.some(x => x === 'sample' || x === 'demo');
  return { receiptNo: pay.receiptNo || o.id, date: o.date, customer: { name: c.name, phone: c.phone, email: c.email }, items: [{ title: o.product + ' (pair)', lines, qty: '1 pair', unit: o.total, n: 1 }],
    discount: pay.discount || 0, payment: { method: pay.method, paid: !!pay.paid }, staffName: pay.staffName || staffName(), notes: pay.notes || '', biz: bizSettings(), test, ...logoData() };
}
async function receiptAction(kind, c, o) {
  try { toast('Preparing receipt…', 1200); const r = await buildReceiptPdf(receiptData(c, o));
    if (kind === 'share') { const how = await shareBlob(r.blob, r.name, 'Fixifoot receipt ' + o.id); if (how === 'downloaded') toast('Sharing not available here – PDF downloaded'); }
    else if (kind === 'print') printBlob(r.blob); else { downloadBlob(r.blob, r.name); toast('Receipt downloaded'); }
    return r;
  } catch (e) { console.warn(e); toast('Could not create the receipt: ' + e.message, 4000); }
}
window.__fixiReceipt = { receiptData, buildReceiptPdf, bizSettings };
function saveOrderPayment(cid, oid, pay) {
  const list = crmAll(), c = list.find(x => x.id === cid), o = c?.orders?.find(x => x.id === oid); if (!o) return null;
  o.payment = { ...(o.payment || {}), ...pay, receiptNo: o.payment?.receiptNo || o.id }; crmSave(list);
  if (cloudOn()) cloudJob('payment', () => updateOrderPaymentCloud(o.id, o.payment));
  return { c, o };
}
function openReceipt(cid, oid) {
  const c = crmAll().find(x => x.id === cid), o = c?.orders?.find(x => x.id === oid); if (!o) return;
  const pay = o.payment || {}, sub = o.total;
  sheet(`<h3>🧾 Receipt ${esc(o.id)}</h3><p class="muted small">${esc(c.name)} · ${esc(o.product)} · ${fmtDate(o.date)}</p>
    <label class="field">Payment method<select id="rcMethod"><option value="">Not yet chosen</option>${PAY_METHODS.map(m => `<option ${m === pay.method ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label class="switch"><input type="checkbox" id="rcPaid" ${pay.paid ? 'checked' : ''}> Paid</label>
    <label class="field">Discount (₱)<input id="rcDisc" type="number" min="0" step="1" inputmode="numeric" value="${pay.discount || ''}" placeholder="0"></label>
    <label class="field">Notes<input id="rcNotes" maxlength="200" value="${esc(pay.notes || '')}"></label>
    <label class="field">Staff<input id="rcStaff" value="${esc(pay.staffName || staffName())}"></label>
    <div class="row-between rc-total"><span>Total</span><b id="rcTotal">${peso(sub - (pay.discount || 0))}</b></div>
    <button class="btn ghost big" id="rcSave">💾 Save payment</button>
    <div class="rc-btns"><button class="btn primary" data-rc="download">⬇ Download PDF</button><button class="btn ghost" data-rc="share">↗ Share</button><button class="btn ghost" data-rc="print">🖨 Print</button></div>
    <p class="tiny muted">${bizConfigured(bizSettings()) ? 'Titled “Receipt” with your business details.' : 'Titled “Acknowledgement Receipt” – add business name, address and TIN in Staff → Settings for a full receipt. Not an official BIR receipt.'}</p>`);
  const form = () => ({ method: $('#rcMethod').value || null, paid: $('#rcPaid').checked, discount: Math.min(sub, Math.max(0, Math.round(+$('#rcDisc').value || 0))), notes: $('#rcNotes').value.trim() || null, staffName: $('#rcStaff').value.trim() || null });
  $('#rcDisc').oninput = () => ($('#rcTotal').textContent = peso(sub - form().discount));
  $('#rcSave').onclick = () => { saveOrderPayment(cid, oid, form()); toast('Payment saved' + (cloudOn() ? ' (cloud)' : '')); };
  $$('#sheet [data-rc]').forEach(b => b.onclick = () => { const r = saveOrderPayment(cid, oid, form()); if (r) receiptAction(b.dataset.rc, r.c, r.o); });
}

/* ---------------- screen enter hooks ---------------- */
const onEnter = {
  's-catalog': renderCatalog,
  's-design': () => { if (!state.design) return show('s-catalog', false); applyDesign(); requestAnimationFrame(() => renderDesign(false)); if (!engraverReady()) loadEngraver().then(() => { if (designText() && $('#s-design').classList.contains('active')) renderDesign(true); }).catch(e => console.warn('engraver', e)); },
  's-summary': renderSummary,
  's-scan': () => { state.side = state.feet.L && !state.feet.R ? 'R' : 'L'; syncSideSeg(); renderLrBanner(); renderOrientBanner(); },
  's-preview': () => { feetStatus(); renderLrBanner(); renderOrientBanner(); requestAnimationFrame(renderFoot); },
  's-analysis': () => { if (state.feet.L) state.side = 'L'; renderAnalysis(); renderLrBanner(); renderOrientBanner(); updateContinueDemotion(); kpiEvent('analysis_viewed'); fetchAnalysisDiagnostics({ state, rawMeshFiles }).then(() => { try { renderProducts(); renderLrBanner(); renderOrientBanner(); } catch (e) {} }); }, // v18.1: Left foot first (Left on left)
  's-health': () => { recompute(); renderQuestionnaire(); renderConditions(); },
  's-products': () => { recompute(); renderProducts(); },
  's-result': () => { if (state.feet.L) state.side = 'L'; recompute(); state.highlight = null; requestAnimationFrame(() => renderResult(false)); }, // v18.1: Left foot first
  's-order': () => { recompute(); renderOrder(); $('#orderScanNote').classList.toggle('hidden', !needsScanFeet()); updateOrderGate(); },
  's-staff': () => { if (!state.staff) { askPin(); return; } renderStaff(false); },
  's-crm': () => { if (!state.staff) { askPin(); return; } enterCRM(); },
  's-align': () => { if (!state.staff) { askPin(); return; } requestAnimationFrame(() => renderAlign(false)); },
  's-fit': () => { if (!state.staff) { askPin(); return; } recompute(); requestAnimationFrame(() => renderFit(false)); },
  's-wiz': () => { if (!state.staff) { askPin(); return; } window.FixiWizard?.enter(); },
  's-prod': () => { if (!state.staff) { askPin(); return; } window.FixiProd?.enter?.(); }
};

// guard: steps after scan require a foot
const guard = id => SCREENS.indexOf(id) >= SCREENS.indexOf('s-preview') && !Object.keys(state.feet).length;
const _show = show;
window.fixiGo = id => _show(id); // debug helper
$$('#s-preview [data-go="s-analysis"]').forEach(b => b.addEventListener('click', e => {
  if (missingScanText()) { e.preventDefault(); e.stopImmediatePropagation(); updateScanContinue(); }
}, true));
$$('[data-go]').forEach(b => b.addEventListener('click', e => { if (guard(b.dataset.go)) { e.stopImmediatePropagation(); toast('Please scan a foot first'); show('s-scan'); } }, true));
// demo shortcut: ?demo=flat jumps to a ready-made profile (useful for sales demos / screenshots)
const qp = new URLSearchParams(location.search);
const testHooks = !Cloud.configured || testMode(); // ?staff=1 / ?demo= only on offline/test devices, never for customers on the cloud app
if (qp.get('staff') === '1' && !Cloud.configured) state.staff = true;
document.body.classList.toggle('staff', state.staff);
if (qp.get('demo') && testHooks) {
  makeSampleFoot('R'); if (qp.get('both') === '1') makeSampleFoot('L'); const a = qp.get('demo'); if (R.ARCH_TYPES[a]) state.feet.R.archType = a;
  if (qp.get('cond')) qp.get('cond').split(',').forEach(id => state.staffAdds.add(id));
  recompute();
  if (qp.get('product')) { state.product = R.PRODUCTS.find(p => p.id === qp.get('product')); state.color = state.product?.colors[0]; state.strapColor = state.product?.strapColors?.[0]; }
}
window.__fixiFit = { alignScan, rasterizePlantar, deriveModel, buildContactSole, morphTemplate, toPrintable, fitCheck, buildFoot, STLLoader, OBJLoader, PLYLoader, STLExporter, THREE, loadTemplate, templateCache, footModel, fitFor, buildStl, state, objToGeo, currentSpec, fittingFor, productObject, scanModel, renderStaff, applyAligned, objToGeo, manualFoot, dualFor, dualPrint, build3mfFor, bodyStls, shoeData, startDesign, R, show: id => show(id), renderDesign, ingestScan, loadScanFile, decimateGeometry, triangleCount, downloadBlob, isIOS, isStandalone, SCAN_ACCEPT, MAX_TRIS, Cloud, Viewers, resizeAllViewers };
seedCRM();
// v15: production workflow (orders board, prescription, validation + total-contact check, printers, reports) – production.js
window.__fixiApp = { renderStaffWarnings,
  persistWarningSession:()=>saveSessionNow(),
  persistApprovedOrders:orders=>{if(cloudOn())for(const o of orders)cloudJob('G-code approval',()=>updateOrderEngineCloud(o.id,JSON.parse(JSON.stringify(o.engineJob))));}, isFitPrintStale: () => runSettingsStale(), fitGateKey, recordDisplayedFit, currentFitGate, ensureFitGate, currentProductionCheck, startProductionCheck, updateWizardPrintCheck, runRequestsFor, wizardSkuSize, orderEngineBlock, attachCurrentCheck, rawMeshFiles, saveCurrentCustomer, state, R, THREE, Viewer, show: id => show(id), toast, sheet, esc, fmtDate, crmAll, crmSave, cloudOn, cloudJob, refreshCloud, Cloud, loadCustomer, recompute, ensureProduct, footModel, fitFor, fittingFor, currentSpec, productObject, buildStl, buildSpec, recordOrder, newOrderId, download, downloadBlob, shareBlob, isIOS, isStandalone, staffName, openCustomer, renderCRM, doReorder, setOrderStatus, logoData, sideName, archOf, buildFoot, heightColored, objToGeo, alignScan, STLLoader, STLExporter, signedUrl, saveCustomerCloud, rawMeshFiles, applyDesign, needsScanFeet, sizeFromLength, priceLines, ingestScan, printEstimate, loadScanFile, decimateGeometry, toPrintable };
$('#prodBtn') && ($('#prodBtn').onclick = () => show('s-prod'));
window.__fixiApp.askPin = askPin;
import('./production.js').then(m => m.init(window.__fixiApp)).catch(e => console.warn('production module', e));
// v5 cloud init: no keys in config.js -> offline mode (PIN + on-device CRM); v10: PIN only when the cloud is unreachable
function showAuthNote(html, showBtn) {
  const n = $('#authNote'); if (!n) return; if (!html) { n.classList.add('hidden'); n.innerHTML = ''; return; }
  n.classList.remove('hidden'); n.innerHTML = html + (showBtn ? ' <button class="btn ghost" id="authNoteBtn" style="margin:8px 0 0;width:auto;display:inline-flex;min-height:44px;padding:8px 14px">Sign in again</button>' : '');
  $('#authNoteBtn') && ($('#authNoteBtn').onclick = () => askPin());
}
const standaloneHint = () => isStandalone() ? ' This Home Screen app keeps its own login, separate from Safari.' : '';
if (Cloud.configured) initCloud().then(() => {
  let wantStaff = false; try { wantStaff = localStorage.getItem('fxStaffCloud') === '1' || sessionStorage.getItem('fxStaff') === '1'; } catch (e) { wantStaff = sessionStorage.getItem('fxStaff') === '1'; }
  if (!Cloud.online) { if (state.staff) toast('Cloud unreachable – working offline on this device', 3500); }
  else if (Cloud.ready && wantStaff) setStaff(true);
  else if (wantStaff && !Cloud.session) showAuthNote('<b>You are signed out.</b> Sign in again to open the staff dashboard and your cloud customers.' + standaloneHint(), true);
  else if (Cloud.ready && !wantStaff) showAuthNote('<b>Signed in as ' + (Cloud.profile?.email || 'staff') + '.</b> Tap Staff view to open the dashboard. Your session stays on this app after you close it.' + standaloneHint(), false);
  onCloudChange(() => {
    if (state.staff && Cloud.online && !Cloud.ready) { setStaff(false); showAuthNote('<b>You are signed out.</b> Sign in again to keep working in the staff dashboard.' + standaloneHint(), true); }
    else if (Cloud.ready) showAuthNote('');
    renderBanner();
  });
  renderBanner();
});
show(qp.get('demo') && testHooks && qp.get('screen') ? qp.get('screen') : 's-welcome');
// branded splash
setTimeout(() => $('#splash')?.classList.add('gone'), qp.get('nosplash') ? 0 : 1100); setTimeout(() => $('#splash')?.remove(), qp.get('nosplash') ? 0 : 1700);


/* ---------------- v18 Flagship UI wire-ups ---------------- */
(function initV18Ui() {
  // 1. Progressive Disclosure accordions (21-accordion)
  document.querySelectorAll('.t-acc-head').forEach(btn => {
    btn.addEventListener('click', () => {
      const acc = btn.closest('.t-acc'); if (!acc) return;
      const open = acc.getAttribute('data-open') === 'true';
      acc.setAttribute('data-open', open ? 'false' : 'true');
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
    });
  });

  // 2. Compact Layers popover on 3D Preview
  const lBtn = $('#pvLayersBtn'), lPop = $('#pvLook');
  if (lBtn && lPop) {
    lBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = lPop.classList.toggle('hidden') === false;
      lBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', e => {
      if (!lPop.classList.contains('hidden') && !lPop.contains(e.target) && e.target !== lBtn) {
        lPop.classList.add('hidden');
        lBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // 3. Sliding pill tabs (16-tabs-sliding) for .seg controls
  function syncSegs(instant = false) {
    document.querySelectorAll('.seg').forEach(seg => {
      if (seg.offsetParent === null) return;
      let pill = seg.querySelector('.seg-pill');
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'seg-pill no-anim';
        pill.setAttribute('aria-hidden', 'true');
        seg.prepend(pill);
        seg.classList.add('has-pill');
      }
      const active = seg.querySelector('.seg-btn.active');
      if (!active) { pill.style.width = '0px'; return; }
      if (instant) pill.classList.add('no-anim');
      pill.style.transform = `translateX(${active.offsetLeft}px)`;
      pill.style.width = `${active.offsetWidth}px`;
      if (instant) { void pill.offsetWidth; pill.classList.remove('no-anim'); }
    });
  }
  window.__fxSyncSegs = syncSegs;
  document.addEventListener('click', e => { if (e.target.closest?.('.seg-btn')) requestAnimationFrame(() => syncSegs(false)); });
  window.addEventListener('resize', () => syncSegs(true));
  requestAnimationFrame(() => syncSegs(true));

  // 4. Discreet staff access: tiny footer link + 1.2s logo long-press + ?staff=1
  const sf = $('#staffFooterBtn');
  if (sf) sf.addEventListener('click', () => (state.staff ? setStaff(false) : askPin()));
  const logoWrap = $('#brandLogoWrap');
  if (logoWrap) {
    let lp = null;
    const start = () => { clearTimeout(lp); lp = setTimeout(() => { if (!state.staff) askPin(); }, 1200); };
    const end = () => clearTimeout(lp);
    logoWrap.addEventListener('pointerdown', start);
    logoWrap.addEventListener('pointerup', end);
    logoWrap.addEventListener('pointerleave', end);
    logoWrap.addEventListener('pointercancel', end);
  }
  try {
    if (new URLSearchParams(location.search).get('staff') === '1' && !state.staff) {
      setTimeout(() => askPin(), 400);
    }
  } catch {}
})();

/* ---------------- v21: refresh persistence ---------------- */
const RESTORE_SCREENS = ['s-catalog', 's-design', 's-summary', 's-scan', 's-preview', 's-analysis', 's-health', 's-products', 's-result', 's-order', 's-wiz'];
const NEEDS_FEET = ['s-preview', 's-analysis', 's-health', 's-products', 's-result', 's-order'];
let persistTimer = null;
function snapshotSession() {
  const screen = $('.screen.active')?.id || 's-welcome';
  const W = window.FixiWizard?.state;
  return setsToArrays({
    screen, history: state.history, staff: !!state.staff,
    design: state.design, productId: state.product?.id || null, answers: state.answers, qa: state.qa, qIndex: state.qIndex,
    conditions: state.conditions, sources: state.sources, archOverride: state.archOverride, relief: state.relief, side: state.side,
    customerId: state.customerId, sizeMode: state.sizeMode,
    rx: state.rx || null, edit: state.edit || null, fitOver: state.fitOver || {},
    rxSuggested: (W && W.sug && Object.keys(W.sug).length ? W.sug : state.rxSuggested) || null,
    feet: state.feet, nudge: state.nudge, pendingRescan: pendingRescans(), engineSession: snapshotEngineSession(state),
    warningsAck: window.__fixiV21Print?.warningsAck || null,
    form: { name: $('#custName')?.value || '', phone: $('#custPhone')?.value || '', email: $('#custEmail')?.value || '' },
    wiz: W ? { step: W.step, cat: W.cat, newMode: W.newMode, cust: W.cust, intake: W.intake, draftName: W.draftName, done: !!W.done, sug: W.sug || null, rxEditedHeel: !!W.rxEditedHeel } : null,
  });
}
function saveSessionNow() {
  if (!persistReady || restoringSession) return;
  const snap = snapshotSession();
  const empty = snap.screen === 's-welcome' && !Object.keys(state.feet).length && !state.design;
  if (empty) return;
  writeSession(snap);
}
function scheduleSave() { clearTimeout(persistTimer); persistTimer = setTimeout(saveSessionNow, 250); }
async function restoreSession() {
  const s = readSession();
  if (!s || !RESTORE_SCREENS.includes(s.screen)) { persistReady = true; return; }
  if (new URLSearchParams(location.search).get('demo')) { persistReady = true; return; }
  restoringSession = true;
  try {
    if (s.design) state.design = s.design;
    if (s.productId) { const p = R.PRODUCTS.find(x => x.id === s.productId); if (p) state.product = p; }
    if (s.answers) state.answers = { ...state.answers, ...s.answers };
    if (s.qa) state.qa = s.qa;
    if (Number.isFinite(s.qIndex)) state.qIndex = s.qIndex;
    if (Array.isArray(s.conditions)) state.conditions = new Set(s.conditions);
    if (s.sources) state.sources = s.sources;
    if (s.archOverride) state.archOverride = s.archOverride;
    if (s.relief) state.relief = s.relief;
    if (s.rx) state.rx = s.rx;
    state.rxSuggested = s.rxSuggested || s.wiz?.sug || null;
    if (s.edit) state.edit = s.edit;
    if (s.fitOver) state.fitOver = s.fitOver;
    if (s.customerId) state.customerId = s.customerId;
    if (s.side) state.side = s.side;
    if (s.nudge) state.nudge = s.nudge;
    if (Array.isArray(s.pendingRescan)) state.pendingRescan = s.pendingRescan.filter(x => x === 'L' || x === 'R');
    if (state.design) applyDesign();
    const scans = await scanStore.all();
    for (const sd of ['L', 'R']) {
      const rec = scans[sd], meta = s.feet?.[sd];
      try {
        if (rec?.kind === 'file' && rec.blob) {
          const f = new File([rec.blob], rec.name || 'scan.stl'); f.__fxRestored = true;
          const r = await ingestScan(f);
          const got = applyAligned(r.res, r.name || rec.name, r.raw, sd);
          scanFiles[got] = f;
        } else if (rec?.kind === 'geo' && rec.buf) {
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rec.buf), 3));
          const res = alignScan(g, rec.name || 'scan.stl', s.nudge?.[sd]);
          applyAligned(res, rec.name || 'scan.stl', g, sd);
        } else if (meta && meta.source !== 'file') {
          state.feet[sd] = meta;
        }
      } catch (e) { console.warn('restore scan', sd, e); if (meta) state.feet[sd] = meta; }
    }
    for (const sd of ['L', 'R']) {
      const meta = s.feet?.[sd];
      if (meta?.source === 'file' && state.feet[sd]?.source === 'file') state.feet[sd] = { ...state.feet[sd], ...meta, side: sd };
    }
    const restoredWizard = window.FixiWizard?.state;
    if (restoredWizard && s.wiz) { Object.assign(restoredWizard, { step: s.wiz.step || 1, cat: s.wiz.cat, newMode: s.wiz.newMode, cust: s.wiz.cust, intake: s.wiz.intake, draftName: s.wiz.draftName }); if (s.wiz.sug && typeof s.wiz.sug === 'object') restoredWizard.sug = s.wiz.sug; if (s.wiz.rxEditedHeel) restoredWizard.rxEditedHeel = true; }
    if (s.sizeMode != null && s.sizeMode !== '') state.sizeMode = String(s.sizeMode);
    const engineRestored = restoreEngineSession({ state, rawMeshFiles }, s.engineSession);
    if (s.warningsAck && window.__fixiV21Print) window.__fixiV21Print.warningsAck = s.warningsAck;
    // keep staff arch overrides / manual edits saved with the feet metadata
    for (const sd of ['L', 'R']) if (state.feet[sd] && s.feet?.[sd] && s.feet[sd].archType && state.feet[sd].source !== 'file') state.feet[sd] = s.feet[sd];
    try { recompute(); } catch (e) { console.warn('restore recompute', e); }
    const W = window.FixiWizard?.state;
    if (W && s.wiz) { Object.assign(W, { step: s.wiz.step || 1, cat: s.wiz.cat, newMode: s.wiz.newMode, cust: s.wiz.cust, intake: s.wiz.intake, draftName: s.wiz.draftName }); }
    if (s.staff && !state.staff) { state.staff = true; document.body.classList.add('staff'); }
    let target = s.screen;
    if (NEEDS_FEET.includes(target) && !Object.keys(state.feet).length) target = 's-scan';
    if (target === 's-wiz' && !state.staff) target = Object.keys(state.feet).length ? 's-preview' : 's-welcome';
    if (target === 's-design' && !state.design) target = 's-catalog';
    if (Array.isArray(s.history) && s.history.length) state.history = s.history;
    if (target !== 's-welcome') {
      show(target, false);
      if (target === 's-wiz') { try { window.FixiWizard?.enter?.(); } catch (e) { console.warn('restore wizard', e); } }
      if (s.form) { if ($('#custName') && s.form.name) $('#custName').value = s.form.name; if ($('#custPhone') && s.form.phone) $('#custPhone').value = s.form.phone; if ($('#custEmail') && s.form.email) $('#custEmail').value = s.form.email; }
      if (engineRestored) {
        renderLrBanner(); renderOrientBanner();
        try { window.__fixiV20?.renderV20Analysis(); } catch (e) { console.warn('restore diagnosis', e); }
      } else if (Object.values(state.feet).some(f => f.source === 'file') && ['s-analysis', 's-preview', 's-health', 's-products', 's-result', 's-order'].includes(target)) {
        fetchAnalysisDiagnostics({ state, rawMeshFiles }).then(() => {
          if ($('#s-analysis')?.classList.contains('active')) renderAnalysis();
          renderLrBanner(); renderOrientBanner();
        }).catch(() => {});
      }
      toast('Welcome back – your progress was restored', 2600);
    }
  } catch (e) { console.warn('restore session', e); }
  finally { restoringSession = false; persistReady = true; }
}
['click', 'change', 'input'].forEach(ev => document.addEventListener(ev, scheduleSave, true));
window.addEventListener('fixi-analysis', scheduleSave);
window.addEventListener('pagehide', saveSessionNow);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSessionNow(); });
const _showPersist = show;
// save after every screen change
const _obsScreens = new MutationObserver(scheduleSave);
$$('.screen').forEach(sc => _obsScreens.observe(sc, { attributes: true, attributeFilter: ['class'] }));
async function startNewOrder() { persistReady = false; await clearSession(); location.reload(); }
$('#restartBtn').onclick = () => {
  sheet(`<h3>Start a new order?</h3><p class="muted">The current scan and choices will be cleared.</p><div class="v21-confirm"><button type="button" class="btn primary big" id="v21NewCancel">Cancel</button><button type="button" class="btn big v21-danger" id="v21NewClear">Clear &amp; start new</button></div>`);
  $('#v21NewCancel').onclick = () => $('#sheet').classList.add('hidden');
  $('#v21NewClear').onclick = () => startNewOrder();
  setTimeout(() => $('#v21NewCancel')?.focus(), 50);
};
window.__fixiClearSession = () => { persistReady = false; return clearSession(); };
setTimeout(() => restoreSession(), 0);


/* ---------------- v21.1: order gating on the engine print check (/run + /jobs/{id}/verify) ----------------
   Locked unless the latest analysis is 2xx AND every scanned foot has a verified print_ok === true.
   Legacy engine (2xx /run without any print_ok field): previous behaviour + staff note "Engine print check not available".
   409 side_mismatch -> amber L/R banner. 422 orientation_uncertain -> dark rescan banner. Other 422 -> dark "couldn't read" banner.
   Any other non-2xx / network error -> "We can't reach the fitting engine. Your scan is saved." + Try again. */
const is2xx = st => typeof st === 'number' && st >= 200 && st < 300;
function errCode(j) { if (!j || typeof j !== 'object') return null; const d = j.detail; return j.error || (d && typeof d === 'object' ? d.error : null) || null; }
function analysisKind() {
  const a = window.__fixiV21Analysis; if (!a) return 'none';
  const j = a.json && typeof a.json === 'object' ? a.json : null;
  if (is2xx(a.status)) return 'ok';
  if (a.status === 409) return 'side';
  if (a.status === 422) return errCode(j) === 'orientation_uncertain' ? 'orientation' : 'unreadable';
  return 'unreachable';
}
function uncertainSlots() {
  const a = window.__fixiV21Analysis, j = a?.json; if (!j || typeof j !== 'object') return [];
  const u = j.uncertain_slots || (j.detail && typeof j.detail === 'object' ? j.detail.uncertain_slots : null) || [];
  return (Array.isArray(u) ? u : []).map(x => String(x).toLowerCase().startsWith('l') ? 'L' : 'R');
}
const RUN_MODEL_IDS = ['everyday', 'sport', 'work', 'diabetic', 'kids', 'dress'];
function recommendedRunProduct() {
  const a = window.__fixiV21Analysis;
  const m = a?.json?.recommended_model;
  let id = ['everyday','sport','work'].includes(m) ? m : null;
  if (!id) { try { id = recommendNow()?.id; } catch {} }
  return R.PRODUCTS.find(x => x.id === id) || R.PRODUCTS.find(x => x.id === 'everyday') || null;
}
function runRequestsFor(sides) {
  const p = state.product || recommendedRunProduct();
  if (!p) return null;
  const model = RUN_MODEL_IDS.includes(p.id) ? p.id : 'everyday';
  const W = window.FixiWizard?.state;
  const wizard = W && (W.intake || W.cat) ? W : null;
  const intake = { ...(state.wfExtra?.intake || {}), ...(wizard?.intake || {}) };
  const num = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
  const out = {};
  for (const s of sides) {
    const source = state.rx?.[s] || {};
    const edit = state.edit?.[s] || {};
    const over = state.fitOver?.[s] || {};
    const fit = fittingFor(s);
    const corr = id => {
      if (over[id] != null) return over[id];
      return fit?.corrections?.find(c => c.id === id)?.value;
    };
    const rel = intake.relief || state.design?.relief || state.relief || {};
    const productType = p.kind === 'insole' ? 'insole' : 'sandal';
    const lengthMode = p.model?.length === '3/4' ? 'three_quarter' : 'full';
    const bounded = (v, lo, hi) => { const n = num(v); return n == null ? null : Math.min(hi, Math.max(lo, n)); };

    let shoe = null;
    const chosenSize = state.sizeMode && state.sizeMode !== 'scan' ? num(state.sizeMode) : null;
    const toEU = (size, system) => {
      const n = num(size); if (n == null) return null;
      const sy = String(system || 'eu').toLowerCase();
      return sy === 'us_men' || sy === 'us' ? n + 33 : sy === 'us_women' ? n + 31 : sy === 'uk' ? n + 33 : n;
    };
    if (chosenSize != null) shoe = chosenSize;
    else if (num(intake.shoe_size) != null) shoe = toEU(intake.shoe_size, intake.size_system);
    else if (num(state.feet[s]?.length) > 0) shoe = sizeFromLength(Number(state.feet[s].length)).eu;

    const rx = { model, product_type: productType, length_mode: lengthMode };
    // Carry explicit prescription values. Automatic estimates must not override the chosen model's defaults.
    for (const k of ['arch_height','arch_height_mm','arch_lift_mm','arch_support_mm','rearfoot_post_deg','forefoot_post_deg','density','top_cover_mm','shell_thickness_mm','heel_thickness_mm','soft_tissue_mm','archLiftMm','archSupportMm','rearfootPostDeg','forefootPostDeg']) {
      if (source[k] != null && source[k] !== '') rx[k] = source[k];
    }
    const suggested = (W?.sug?.[s] || state.rxSuggested?.[s])?.rx;
    for (const k of ['heelCupMm','heelCup','heel_cup','heel_cup_mm','heel_cup_depth_mm']) {
      if (num(source[k]) == null) continue;
      if (suggested && ['heelCupMm','heelCup','heel_cup','heel_cup_mm','heel_cup_depth_mm'].every(n => JSON.stringify(suggested[n] ?? null) === JSON.stringify(source[n] ?? null)) && !W?.rxEditedHeel) continue;
      rx[k] = Number(source[k]);
    }
    if (num(source.archHeightMm) != null) {
      if (Number(source.archHeightMm) !== 0 || !suggested) rx.arch_lift_mm = bounded(source.archHeightMm, -10, 60);
    }
    if (source.archDensity) rx.density = source.archDensity;
    if (Array.isArray(source.reliefs)) rx.reliefs = source.reliefs;

    const wedge = (w, width) => {
      if (!w || !w.side || w.side === 'none' || !num(w.value)) return null;
      const v = Number(w.value);
      const deg = w.unit === 'mm' ? Math.atan(v / Math.max(30, width || 60)) * 180 / Math.PI : v;
      return Math.round(((w.side === 'lateral') ? -deg : deg) * 10) / 10;
    };
    const mods = source.mods || {};
    const medial = num(corr('medialPost')) || 0, lateral = num(corr('lateralWedge')) || 0;
    if (medial || lateral) rx.rearfoot_post_deg = bounded(medial || -lateral, -15, 15);
    const rw = wedge(mods.rearfootWedge, 60);
    const fw = wedge(mods.forefootWedge, 60);
    if (rw != null) rx.rearfoot_post_deg = bounded(rw, -15, 15);
    else if (mods.rearfootWedge?.side === 'none') rx.rearfoot_post_deg = 0;
    if (fw != null) rx.forefoot_post_deg = bounded(fw, -15, 15);
    if (num(over.heelCupDepth) != null) rx.heel_cup_depth_mm = bounded(over.heelCupDepth, 0, 40);
    if (num(over.archBoost) != null) rx.arch_lift_mm = bounded(over.archBoost, -10, 60);

    // Default shoe type in v20 is casual; sending that default would replace the selected model's heel cup.
    if (intake.weight_kg != null && num(intake.weight_kg) >= 10 && num(intake.weight_kg) <= 300) rx.weight_kg = Number(intake.weight_kg);
    if (['standard','reinforced','extra'].includes(intake.support_level)) rx.support_level = intake.support_level;
    for (const [k] of STAFF_PARAMS) {
      if (intake.staff?.[k] != null && intake.staff[k] !== '' && Number.isFinite(+intake.staff[k])) rx[k] = clampStaff(k, intake.staff[k]);
    }
    if (chosenSize != null || num(intake.shoe_size) != null) {
      if (shoe != null) { rx.shoe_size = shoe; rx.size_system = 'eu'; }
    }

    const p2 = p.params || {};
    const met = rel.metPad || (source.pads?.metatarsal ? true : false) || (corr('metPad') ? true : false) || (source.met_pad || false) || !!p2.metPad;
    rx.met_pad = p.model?.noMetDome || model === 'kids' || model === 'diabetic' ? false : (typeof met === 'string' ? true : met);
    rx.heel_spur_offload = rel.heelSpur || source.heel_spur_offload || !!p2.heelCutout || false;
    rx.wound_offload = rel.woundOffload || source.wound_offload || !!p2.offloadPockets || !!corr('softTop') || state.conditions?.has('diabetic') || state.answers?.diabetes === 'yes' || false;

    if (num(edit.archBoost) != null) rx.arch_lift_mm = bounded(edit.archBoost, -10, 60);
    if (num(edit.heelCupDepth) != null) rx.heel_cup_depth_mm = bounded(edit.heelCupDepth, 0, 40);
    if (num(edit.rearfootDeg) != null) rx.rearfoot_post_deg = bounded(edit.rearfootDeg, -15, 15);
    if (num(edit.forefootDeg) != null) rx.forefoot_post_deg = bounded(edit.forefootDeg, -15, 15);
    if (edit.metPad) rx.met_pad = edit.metPad.on && !p.model?.noMetDome && model !== 'kids' && model !== 'diabetic' ? { enabled: true, h: Number(edit.metPad.heightMm) || 4 } : false;

    out[s] = { model, shoe: shoe != null && shoe >= 1 && shoe < 60 ? shoe : null, rx, length_mode: lengthMode, product_type: productType };
    if (source.scanMethod) out[s].patient_info = { scan_method: source.scanMethod };
  }
  return out;
}
setRunRequestProvider(runRequestsFor);
function checkRunConfiguration() {
  if (restoringSession || !persistReady) return;
  try { syncRunSettings(); } catch (err) { console.warn('engine request settings', err); }
}
for (const ev of ['click','change','input']) document.addEventListener(ev, () => setTimeout(checkRunConfiguration, 0));
setInterval(checkRunConfiguration, 500);

function incompleteSlots() {
  const p = window.__fixiV21Print;
  if (!p || p.pending || analysisKind() !== 'ok' || runSettingsStale()) return [];
  return ['L','R'].filter(s => state.feet[s] && incompleteScanDetails(p.feet?.[s]).length > 0);
}
function incompleteTarget(s) {
  const side = String(scanQuality(window.__fixiV21Print?.feet?.[s])?.rescan_side || '').toLowerCase();
  return side === 'left' || side === 'l' ? 'L' : side === 'right' || side === 'r' ? 'R' : s;
}
function incompleteBannerHtml() {
  const slots = incompleteSlots();
  if (!slots.length) return '';
  const targets = ['L','R'].filter(s => slots.some(x => incompleteTarget(x) === s));
  const messages = targets.map(s => '<b>' + esc("We couldn't capture your whole " + (s === 'L' ? 'left' : 'right') + ' foot. Please rescan it with the heel and toes fully visible.') + '</b>').join('');
  let staff = '';
  if (state.staff) {
    const pc = v => typeof v === 'number' && Number.isFinite(v) ? (Math.round(v * 10) / 10) + '%' : 'not reported';
    const details = slots.map(s => {
      const q = scanQuality(window.__fixiV21Print?.feet?.[s]);
      return '<p class="staff-only"><b>' + (incompleteTarget(s) === 'L' ? 'Left' : 'Right') + ' foot:</b> Contact ' + esc(pc(q?.contact_pct)) + ' · Heel contact ' + esc(pc(q?.heel_contact_pct)) + '</p>';
    }).join('');
    staff = '<div class="staff-only v21-incomplete-staff">' + details + '<button type="button" class="btn ghost staff-only" data-incomplete-override="' + slots.join(',') + '">Use anyway</button></div>';
  }
  return '<div class="v21-engine-banner v21-incomplete" role="alert">' + messages + rescanButtonsHtml(targets) + staff + '</div>';
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-incomplete-override]');
  if (!b || !state.staff) return;
  e.preventDefault(); e.stopPropagation();
  if (!confirm('Insole may not fit well. Continue?') || !state.staff) return;
  checkRunConfiguration();
  await overrideIncompleteScans(b.dataset.incompleteOverride.split(','));
  renderLrBanner(); renderOrientBanner();
  if ($('#s-order')?.classList.contains('active')) updateOrderGate();
});


function renderStaffWarnings() {
  const p=window.__fixiV21Print;
  const available=!!p&&!p.pending&&!runSettingsStale();
  const list=state.staff&&available?currentWarnings():[];
  const html=state.staff&&available?warningsHtml(list,currentAck(),{feet:p.feet,hard:!currentProductionCheck().ok,approvals:approvalsOf(p.feet)}):'';
  for(const [id,anchor] of [['wzEngineWarnings','#wzPrintCheck'],['v21EngineWarnings','#sendBtn']]){
    let el=document.getElementById(id);
    if(!el&&html&&document.querySelector(anchor)){
      el=document.createElement('div');el.id=id;el.className='ew-panel staff-only';
      document.querySelector(anchor).insertAdjacentElement('afterend',el);
    }
    if(el)renderInto(el,html);
  }
}
window.addEventListener('change',e=>{
  const box=e.target.closest?.('[data-warnings-ack]');if(!box)return;
  if(!state.staff){box.checked=false;return;}
  const oid=box.dataset.ackOrder;
  if(oid){
    const list=crmAll();let order=null;
    for(const c of list){order=(c.orders||[]).find(o=>o.id===oid);if(order)break;}
    if(!order)return;
    const warnings=orderWarnings(order);
    if(box.dataset.signature!==JSON.stringify(warnings.map(w=>[w.side,w.job_id,w.text]))){
      document.dispatchEvent(new CustomEvent('fixi-order-warnings',{detail:{orderId:oid}}));return;
    }
    const ack=box.checked?{by:staffWho(),at:new Date().toISOString(),signature:box.dataset.signature,warnings:orderWarnings(order)}:null;
    writeOrderAck(order,ack);crmSave(list);
    if(cloudOn())cloudJob('warning acknowledgement',async()=>{
      if(order.engineJob)await updateOrderEngineCloud(order.id,JSON.parse(JSON.stringify(order.engineJob)));
    });
    document.dispatchEvent(new CustomEvent('fixi-order-warnings',{detail:{orderId:oid}}));
  }else {setCurrentAck(box.checked);saveSessionNow();}
  updateOrderGate();renderStaffWarnings();
  if($('#wzPrintCheck'))updateWizardPrintCheck();
});
document.addEventListener('click',async e=>{
  const b=e.target.closest?.('[data-approve-gcode]');if(!b)return;
  e.preventDefault();if(!state.staff||b.disabled)return;
  const job=b.dataset.approveGcode,side=b.dataset.gcodeSide;
  if(!getStaffKey()){
    await promptStaffKey();
    if(!state.staff||!getStaffKey())return;
  }
  if(!confirm('Approve the '+(side==='L'?'left':'right')+' printer file despite its G-code warnings? The engine will check it again.'))return;
  b.disabled=true;
  const result=await approveGcode(job,staffWho());
  if(result.error)toast(result.error,4500);
  updateOrderGate();renderStaffWarnings();
  if($('#wzPrintCheck'))updateWizardPrintCheck();
  document.dispatchEvent(new CustomEvent('fixi-order-warnings',{detail:{approval:true}}));
  if(result.needsStaffKey&&state.staff)await promptStaffKey(result.error);
});
window.addEventListener('fixi-warnings-changed',()=>{renderStaffWarnings();if($('#wzPrintCheck'))updateWizardPrintCheck();});
window.addEventListener('fixi-slices-updated',()=>renderStaffWarnings());

function productionSignature() {
  return ['L','R'].filter(s => state.feet?.[s]).map(s => s + ':' + (state.feet[s]?.source || '') + ':' + (state.feet[s]?.mapId || '') + ':' + (state.feet[s]?.file || '')).join('|');
}
function currentProductionCheck() {
  checkRunConfiguration();
  const sides = ['L','R'].filter(s => state.feet?.[s]);
  const a = window.__fixiV21Analysis;
  const rows = [];
  let reason = '';
  if (!sides.length) return { ok:false, reason:'Upload a foot scan to run the print check.', rows, started:false, pending:false };
  if (pendingRescans().length) reason = 'Upload the missing foot scan to continue.';
  else if (sides.some(s => !state.rawScans?.[s]?.geo || state.feet[s]?.source !== 'file')) reason = 'A 3D scan is required for every foot before sending to print.';
  else if (!a) reason = 'Starting the engine print check…';
  else if (!is2xx(a.status)) reason = a.status === 409 ? (detectSideMismatch() || 'The scan sides do not match. Check the Left and Right scans.') : a.status === 429 ? 'Please wait a moment and try the print check again.' : analysisKind() === 'unreachable' ? "Can't reach the fitting engine. Try the print check again." : analysisKind() === 'orientation' ? ORIENT_MSG : "The scan couldn't be read. Please rescan.";
  else if (a.scanSignature && a.scanSignature !== productionSignature()) reason = 'The scans changed. Run the print check again.';
  const g = engineJobInfo();
  const requests = runRequestsFor(sides);
  for (const s of sides) {
    const f = g.p && !g.p.pending ? g.p.feet?.[s] : null;
    const ok = !!f?.job_id && footGateOk(f) && !gcodeReviewBlocked(f) && !modelMismatch(f, requests?.[s]?.model);
    const details = f ? footReasons(s) : [];
    rows.push({ side:s, ok, model:requests?.[s]?.model || null,
      text:ok ? 'Print check passed' : (!a || !g.p || g.p.pending) ? 'Checking…' : (details.join('; ') || 'Print check did not pass'),
      review:f?.verify?.gcode_needs_review !== undefined ? f.verify.gcode_needs_review === true : f?.run?.gcode_needs_review === true });
  }
  const fit = currentFitGate();
  if (!reason) {
    if (detectSideMismatch()) reason = detectSideMismatch();
    else if (!g.p) reason = 'Run the engine print check before sending to print.';
    else if (g.p.pending) reason = 'Checking the feet with the fitting engine…';
    else if (rows.some(r => !r.ok)) reason = 'Printing is locked until every foot passes the engine print check.';
    else if (state.staff && currentWarningBlock()) reason = currentWarningBlock();
    else if (!fit.ok) reason = fit.reason;
  }
  const jobs = Object.fromEntries(sides.map(s => [s, g.jobs[s]?.job_id || null]));
  return { ok:!reason && fit.ok && rows.length > 0 && rows.every(r => r.ok), reason, rows, jobs, started:!!a, pending:!!g.p?.pending };
}
function startProductionCheck(force = false) {
  const files = ['L','R'].filter(s => state.feet?.[s]?.source === 'file' && state.rawScans?.[s]?.geo);
  if (!files.length || pendingRescans().length) return Promise.resolve(null);
  checkRunConfiguration();
  const a = window.__fixiV21Analysis;
  const changed = !!a?.scanSignature && a.scanSignature !== productionSignature();
  const p = fetchAnalysisDiagnostics({ state, rawMeshFiles }, force || changed || !a).catch(err => console.warn('wizard print check', err));
  if ($('#wzPrintCheck')) updateWizardPrintCheck();
  return p;
}
function wizardSkuSize() {
  const sides = ['L','R'].filter(s => state.feet?.[s]);
  if (!sides.length) return '';
  const p = window.__fixiV21Print;
  const requests = runRequestsFor(sides);
  const valid = p && !p.pending && !runSettingsStale() && sides.every(s => p.feet?.[s]?.shoe != null);
  return [...new Set(sides.map(s => valid ? p.feet[s].shoe : requests?.[s]?.shoe).filter(v => v != null).map(String))].join('/');
}
function updateWizardPrintCheck() {
  const box = $('#wzPrintCheck'); if (!box) return;
  const c = currentProductionCheck();
  const b = $('#s-wiz #wzNext');
  const names = { everyday:'Everyday', sport:'Sport', work:'Work & Stand' };
  let sidesChoice = '';
  const p = window.__fixiV21Print;
  if (p && !p.pending) for (const s of ['L','R']) {
    if (footReasons(s).some(r => /staff must choose Left or Right/i.test(r))) {
      sidesChoice += '<p>' + (s === 'L' ? 'Left' : 'Right') + ' scan: which foot is this?</p><div class="v21-side-row">' +
        ['L','R'].map(x => '<button type="button" class="btn ghost" data-wz-slot="' + s + '" data-wz-side="' + x + '">' + (x === 'L' ? 'Left foot' : 'Right foot') + '</button>').join('') + '</div>';
    }
  }
  const html = '<h3>Print check</h3><p role="status">' + esc(c.ok ? 'All feet passed the engine print check.' : c.reason) + '</p>' +
    c.rows.map(r => '<p><b>' + (r.side === 'L' ? 'Left' : 'Right') + ':</b> ' + esc((names[r.model] || r.model || 'No model') + ' — ' + r.text) + '</p>' +
      (r.review && !state.staff ? '' : '')).join('') +
    (incompleteSlots().length ? incompleteBannerHtml() : '') + fitLockWizardHtml() + sidesChoice +
    (!c.ok && !c.pending && c.started && !((c.reason===ACK_REQUIRED)) ? '<button type="button" class="btn ghost" id="wzPrintRetry">Run print check again</button>' : '') +
    (analysisKind() === 'orientation' && state.staff ? '<button type="button" class="btn ghost" id="wzOrientOverride">Use anyway</button>' : '') +
    '<div class="ew-panel staff-only" id="wzEngineWarnings"></div>';
  if (box._html !== html) {
    box.innerHTML = html; box._html = html;
    wireRescan(box);
    box.querySelectorAll('[data-wz-side]').forEach(btn => btn.onclick = () => chooseRunSide(btn.dataset.wzSlot, btn.dataset.wzSide));
    const retry=box.querySelector('#wzPrintRetry'); if (retry) retry.onclick=()=>startProductionCheck(true);
    const orient=box.querySelector('#wzOrientOverride'); if (orient) orient.onclick=()=>useOrientationAnyway();
  }
  renderStaffWarnings();
  if (b) {
    b.disabled = !c.ok;
    b.classList.toggle('v21-locked', !c.ok);
    b.setAttribute('aria-disabled', String(!c.ok));
  }
}
function fitLockWizardHtml() {
  const p=window.__fixiV21Print;
  return p && !p.pending ? fitLockHtml() : '';
}
setInterval(() => { if ($('#wzPrintCheck')) updateWizardPrintCheck(); }, 700);
window.addEventListener('fixi-analysis', () => { if ($('#wzPrintCheck')) updateWizardPrintCheck(); });
window.addEventListener('fixi-slices-updated', () => { if ($('#wzPrintCheck')) updateWizardPrintCheck(); });

function savedFitFor(s, print) {
  const engine=print && !print.pending && !runSettingsStale() ? engineFitFields(print.feet?.[s]) : null;
  const e=fitGateState[s];
  const valid=e && e.key===fitGateKey(s);
  const authoritative=!!engine && Object.prototype.hasOwnProperty.call(engine,'overall_fit_pct');
  return {fitMatch:authoritative ? (typeof engine.overall_fit_pct==='number' && Number.isFinite(engine.overall_fit_pct) ? engine.overall_fit_pct : null) : valid ? e.value : null,
    source:authoritative ? 'engine' : valid ? e.source : null, threshold:fitThreshold(engine), ...(engine ? {engine} : {})};
}
function attachCurrentCheck(cid, oid) {
  if (!state.staff) return false;
  const c = currentProductionCheck();
  if (!c.ok) { toast(c.reason || 'Run the engine print check first.',4500); return false; }
  const list=crmAll(), customer=list.find(x=>x.id===cid), o=customer?.orders?.find(x=>x.id===oid);
  if (!o) return false;
  if (state.customerId !== cid) { toast('Load this order’s customer before saving a print check.',4500); return false; }
  const g=engineJobInfo(), w=o.wf || {};
  const clone = v => v ? JSON.parse(JSON.stringify(v)) : null;
  const candidate={...o, engineJob:{job_id:g.jobId,model:g.model ?? null,stl_sha256:g.sha,print_gate:g.gate,print_ok:true,order_ok:true,jobs:g.jobs,
    sourceRx:clone(state.rx),sourceEdit:clone(state.edit)}};
  if ((o.sides || []).every(s=>candidate.engineJob.jobs[s]?.job_id)) candidate.scanPending=false;
  if(currentAck())writeOrderAck(candidate,currentAck());
  const block=orderEngineBlock(candidate);
  if (block) { toast(block,5000); return false; }
  const cleared=o.scanPending && !candidate.scanPending;
  o.engineJob=candidate.engineJob;
  if(currentAck())writeOrderAck(o,currentAck());
  o.scanPending=candidate.scanPending;
  crmSave(list);
  if (cloudOn()) { const saved=o.engineJob; cloudJob('print check',async()=>{ await updateOrderEngineCloud(oid,saved); if(cleared) await clearScanPendingCloud([oid]); }); }
  toast('Print check saved to order '+oid+'.',4000);
  return true;
}


const fitGateIds = new WeakMap();
let fitGateNextId = 1;
function fitObjectId(o) {
  if (!o || typeof o !== 'object') return null;
  if (!fitGateIds.has(o)) fitGateIds.set(o, fitGateNextId++);
  return fitGateIds.get(o);
}
const fitGateState = {};
function fitGateKey(s) {
  const f = state.feet?.[s];
  if (!f) return null;
  let request = null;
  try { request = runRequestsFor([s])?.[s] || null; } catch {}
  const W = window.FixiWizard?.state;
  return JSON.stringify([s, f.source, f.mapId || '', f.file || '', f.length, fitObjectId(state.rawScans?.[s]?.geo), fitObjectId(state.nudge?.[s]),
    state.product?.id || request?.model || null, request, state.rx?.[s] || null, state.edit?.[s] || null,
    window.__fixiV21Analysis?.json && is2xx(window.__fixiV21Analysis.status) ? (window.__fixiV21Analysis.scanSignature || '') : '',
    W && $('#s-wiz')?.classList.contains('active') ? (W.sandal || null) : null]);
}
function publishFitChange() {
  try { window.dispatchEvent(new CustomEvent('fixi-fit-updated')); } catch {}
}
function fitGateOrder() {
  const W = window.FixiWizard?.state;
  if ($('#s-wiz')?.classList.contains('active') && window.FixiWizard?.fitRequest) return window.FixiWizard.fitRequest();
  const intake = { ...(state.wfExtra?.intake || {}), ...(state.staff && W?.intake ? W.intake : {}) };
  return {
    customer: { id: state.customerId || null, name: null },
    order: { id: 'PREVIEW', wf: { intake: { shoe_type: 'casual', ...intake }, category: (state.product || recommendedRunProduct())?.kind === 'insole' ? 'insole' : 'sandal', rx: state.rx || {}, rxAuto: true, edit: state.edit || null } }
  };
}
function recordDisplayedFit(s, key, gap, kind) {
  if (!key || key !== fitGateKey(s)) return;
  const old = fitGateState[s];
  const value = typeof gap?.m?.fitMatch === 'number' && Number.isFinite(gap.m.fitMatch) ? gap.m.fitMatch : null;
  fitGateState[s] = { key, value, source: kind, pending: false, displayed: true };
  if (!old || old.key !== key || old.value !== value || old.source !== kind) publishFitChange();
}
function ensureFitGate() {
  if (!$('#s-order')?.classList.contains('active') && !($('#s-wiz')?.classList.contains('active') && [4,5].includes(window.FixiWizard?.state?.step))) return;
  const p = window.__fixiV21Print;
  if (!is2xx(window.__fixiV21Analysis?.status) || !p || p.pending || runSettingsStale()) return;
  if (Object.keys(fitGateState).length && ['L','R'].some(s => fitGateState[s]?.pending)) {
    // Keep fit calculations serial.
    const pending = ['L','R'].find(s => fitGateState[s]?.pending);
    if (fitGateState[pending].key === fitGateKey(pending)) return;
  }
  for (const s of ['L','R']) {
    if (state.feet?.[s]?.source !== 'file' || !state.rawScans?.[s]?.geo) continue;
    const engine=currentEngineFit(s);
    if (engine && Object.prototype.hasOwnProperty.call(engine,'overall_fit_pct') && !$('#s-wiz')?.classList.contains('active')) continue;
    const key = fitGateKey(s);
    if (fitGateState[s]?.key === key) continue;
    const entry = fitGateState[s] = { key, value: null, source: null, pending: true };
    (async () => {
      try {
        const mod = await import('./fit3d.js');
        if (key !== fitGateKey(s) || fitGateState[s] !== entry) return;
        const req = fitGateOrder();
        const f = await mod.fitSummary(window.__fixiApp, s, req.customer, req.order);
        if (fitGateState[s] !== entry) return;
        entry.pending = false;
        if (key === fitGateKey(s)) {
          const v = f?.m?.fitMatch;
          entry.value = typeof v === 'number' && Number.isFinite(v) ? v : null;
          entry.source = f?.kind || null;
          entry.status = f?.src?.status || null;
        }
      } catch (e) {
        entry.pending = false;
        entry.error = String(e?.message || e);
      } finally {
        if (fitGateState[s] === entry) entry.pending = false;
        publishFitChange();
        setTimeout(ensureFitGate, 0);
      }
    })();
    break;
  }
}
function currentFitGate() {
  const sides = ['L','R'].filter(s => state.feet?.[s]);
  const fits = {}, failures = [];
  let pending = false;
  for (const s of sides) {
    const e = fitGateState[s];
    const valid = e && e.key === fitGateKey(s);
    const live = !!valid && ['pair','engine'].includes(e.source);
    const engine=currentEngineFit(s);
    const authoritative=!!engine && Object.prototype.hasOwnProperty.call(engine,'overall_fit_pct');
    const value=authoritative ? (typeof engine.overall_fit_pct==='number' && Number.isFinite(engine.overall_fit_pct) ? engine.overall_fit_pct : null) : (live && Number.isFinite(e.value) ? e.value : null);
    const threshold=fitThreshold(engine);
    fits[s] = { fitMatch: value, source: authoritative ? 'engine' : valid ? e.source : null, threshold, ...(engine ? {engine} : {}) };
    const status = engineJobInfo();
    const f = status.p?.feet?.[s];
    const engineLow = !!f && hasFitBelowThreshold(f);
    const issue = engineFitBlock(s,engine) || fitValueBlock(s, value, threshold);
    const isPending=!authoritative && valid && e.pending;
    if (isPending) pending = true;
    if (issue || engineLow) failures.push({ side:s, value, threshold, text: issue && value != null ? issue : engineLow && !authoritative ? (s === 'L' ? 'Left' : 'Right') + ': Overall fit is below the required ' + threshold + '%+' : (s === 'L' ? 'Left' : 'Right') + ': ' + (isPending ? 'checking overall fit…' : 'Overall fit is not available, needs ' + threshold + '%+'), retry: !authoritative && !!valid && !e.pending && value == null });
  }
  if (!sides.length) failures.push({side:null,value:null,text:'Overall fit is not available, needs ' + fitMinimum() + '%+'});
  return { ok:failures.length === 0, fits, failures, pending, reason:failures.map(f => f.text).join(' · ') };
}
function retryFitGate() {
  for (const s of ['L','R']) {
    const e=fitGateState[s];
    if (!e || (!e.pending && e.value == null)) delete fitGateState[s];
  }
  ensureFitGate();
  publishFitChange();
}
function fitLockHtml(fit = currentFitGate()) {
  if (fit.ok) return '';
  const bad=fit.failures.filter(f=>f.side && !fit.pending).map(f=>f.side);
  const actions=fit.pending ? '' : '<div class="v21-rescan-acts">' + (bad.length ? '<button type="button" class="btn primary" data-fit-rescan="' + bad.join(',') + '">Rescan</button>' : '') +
    (fit.failures.some(f=>f.retry) ? '<button type="button" class="btn ghost" data-fit-retry>Try again</button>' : '') +
    (state.staff ? '<button type="button" class="btn ghost staff-only" data-fit-senior>Save for senior check</button>' : '') + '</div>';
  return '<div class="v21-engine-banner v21-fit-lock" role="status"><b class="cust-only">' + (fit.pending ? 'Checking the fit of your insoles…' : 'Your insole fit needs another check before ordering.') + '</b>' +
    '<b class="staff-only">' + esc(fit.reason) + '</b>' + actions + '</div>';
}
document.addEventListener('click', e => {
  const re=e.target.closest?.('[data-fit-rescan]');
  if (re) {
    const sides=re.dataset.fitRescan.split(',').filter(s=>s==='L'||s==='R');
    if ($('#s-wiz')?.classList.contains('active') && window.FixiWizard?.rescanFit) window.FixiWizard.rescanFit(sides);
    else if (sides.length === 2) rescanSlot('both');
    else if (sides.length) rescanSlot(sides[0]);
    return;
  }
  if (e.target.closest?.('[data-fit-retry]')) { retryFitGate(); return; }
  if (e.target.closest?.('[data-fit-senior]') && state.staff) {
    if ($('#s-wiz')?.classList.contains('active') && window.FixiWizard?.saveSenior) { window.FixiWizard.saveSenior(); return; }
    const name=($('#custName')?.value || '').trim();
    let c=crmAll().find(x=>x.id===state.customerId);
    if (!c) {
      if (!name) { toast('Enter the customer name to save this order for a senior check.',4500); $('#custName')?.focus(); return; }
      c=saveCurrentCustomer(name,($('#custPhone')?.value || '').trim(),($('#custEmail')?.value || '').trim());
    }
    const id=newOrderId();
    recordOrder(id,'staff',null,[],null);
    const l=crmAll(), cc=l.find(x=>x.id===c.id), o=cc?.orders?.find(x=>x.id===id);
    if (!o) { toast('Could not save the order.',4500); return; }
    window.FixiProd?.moveStage(cc,o,'validation','saved for senior check: fit below required level');
    toast('Order ' + id + ' saved for senior check.',4500);
    for (const b of [$('#orderBtn'),$('#sendBtn')]) if (b) b.disabled=true;
  }
});
window.addEventListener('fixi-analysis', () => setTimeout(ensureFitGate,0));
window.addEventListener('fixi-fit-updated', () => {
  if ($('#s-order')?.classList.contains('active')) updateOrderGate();
  if ($('#wzPrintCheck')) updateWizardPrintCheck();
  if ($('#s-wiz')?.classList.contains('active')) window.FixiWizard?.syncFitGate?.();
});
setInterval(() => {
  ensureFitGate();
  if ($('#s-order')?.classList.contains('active')) {
    const scanned=['L','R'].some(s=>state.feet?.[s]?.source==='file');
    if (scanned && !$('#orderBtn')?.disabled && !currentFitGate().ok) {
      $('#orderBtn').disabled=true; $('#sendBtn').disabled=true; updateOrderGate();
    }
  }
  if ($('#s-wiz')?.classList.contains('active')) window.FixiWizard?.syncFitGate?.();
},700);

function engineJobInfo() {
  const a = window.__fixiV21Analysis || null;
  const j = a?.json && typeof a.json === 'object' ? a.json : null;
  const current = window.__fixiV21Print || null;
  const stale = !!current && runSettingsStale();
  const p = stale ? { pending: true, sides: current.sides || [], feet: {}, seq: current.seq } : current;
  const feet = p && !p.pending ? (p.feet || {}) : {};
  const sides = p?.sides || [];
  const jobs = {};
  for (const s of sides) { const f = feet[s]; if (f?.job_id) jobs[s] = { job_id: f.job_id, model: f.model ?? null, shoe: f.shoe ?? null, rx: f.rx ?? null, ...(Object.prototype.hasOwnProperty.call(f, 'model_requested') ? { model_requested: f.model_requested } : {}), ...(Object.prototype.hasOwnProperty.call(f, 'model_generated') ? { model_generated: f.model_generated } : {}),
    ...(Object.prototype.hasOwnProperty.call(f, 'heel_cup_mm') ? { heel_cup_mm: f.heel_cup_mm } : {}),
    ...(f.scan_quality ? { scan_quality: f.scan_quality } : {}),
    ...(f.incompleteOverrideSent ? { incomplete_override_sent: true } : {}),
    ...(Object.prototype.hasOwnProperty.call(f, 'gcode_needs_review') ? { gcode_needs_review: f.gcode_needs_review } : {}),
    engine_warnings: footWarnings(s,f),
    ...(latestValue(f,'engraving_warning') !== undefined ? { engraving_warning: latestValue(f,'engraving_warning') } : {}),
    ...(latestValue(f,'gcode_review_approved') !== undefined ? { gcode_review_approved: latestValue(f,'gcode_review_approved') } : {}),
    ...(latestValue(f,'gcode_warnings') !== undefined ? { gcode_warnings: latestValue(f,'gcode_warnings') } : {}),
    ...(f.gcodeApproval ? { gcode_approval: f.gcodeApproval } : {}),
    fit: savedFitFor(s, p), stl_sha256: f.stl_sha256 ?? null, print_gate: f.print_gate ?? null, print_ok: f.verifyPrintOk ?? null, order_ok: footGateOk(f), ...sliceFields(f) }; }
  const ids = Object.keys(jobs);
  const first = ids.length ? jobs[ids[0]] : null;
  const legacy = !!p && !p.pending && !!p.legacy;
  const hasPrintOk = !!p && !p.pending && !legacy && sides.length > 0;
  const printOk = hasPrintOk ? sides.every(s => footGateOk(feet[s])) : null;
  // worst non-2xx status from /run or verify (0 = network)
  let badStatus = null;
  for (const s of sides) { const f = feet[s]; if (!f || f.legacy) continue; for (const st of [f.runStatus, f.verifyStatus]) if (st !== undefined && !is2xx(st) && badStatus === null) badStatus = st; }
  return { a, j, p, jobs, model: first ? first.model : null, jobId: first ? first.job_id : (!stale && !(p?.pending) && j ? (j.job_id ?? j.jobId ?? null) : null), hasPrintOk, printOk, legacy, badStatus,
    sha: first ? first.stl_sha256 : null, gate: first ? first.print_gate : null, pending: !!p?.pending, unreachable: !!a && !is2xx(a.status) && analysisKind() === 'unreachable' };
}
function gateBox() {
  let b = $('#v21OrderGate'); if (b) return b;
  b = document.createElement('div'); b.id = 'v21OrderGate';
  $('#orderBtn').insertAdjacentElement('beforebegin', b);
  return b;
}
const RATE_LIMIT_BANNER = '<div class="v21-engine-banner" role="status"><b>Please wait a moment. The fitting engine is busy.</b><button type="button" class="btn primary" id="v21EngineRetry">Try again</button></div>';
function rateLimitedNow() {
  const a=window.__fixiV21Analysis, p=window.__fixiV21Print;
  return a?.status === 429 || (!!p && !p.pending && Object.values(p.feet || {}).some(f => f?.runStatus === 429 || f?.verifyStatus === 429));
}
let rateLimitNotice=null;
window.addEventListener('fixi-rate-limit', e => {
  if (!rateLimitNotice) {
    rateLimitNotice=document.createElement('div');
    rateLimitNotice.id='v21RateLimit';
    rateLimitNotice.setAttribute('role','status');
    rateLimitNotice.setAttribute('aria-live','polite');
    document.body.appendChild(rateLimitNotice);
  }
  rateLimitNotice.textContent=e.detail?.waiting ? 'Please wait a moment. Retrying automatically…' : '';
  rateLimitNotice.hidden=!engineRateLimitWaiting();
});
const OFFLINE_BANNER = '<div class="v21-engine-banner" role="alert"><b>We can\'t reach the fitting engine. Your scan is saved.</b><button type="button" class="btn primary" id="v21EngineRetry">Try again</button></div>';
const ORIENT_MSG = "We couldn't confirm the scan orientation. Please rescan the highlighted foot.";
const UNREAD_MSG = "We couldn't read this scan. Please rescan.";
function staffNotesHtml() {
  const notes = engineStaffNotes();
  return notes.length ? '<div class="v21-staff-notes staff-only">' + notes.map(n => '<p>' + esc(n) + '</p>').join('') + '</div>' : '';
}
// Never show API parameter names in UI text.
function cleanEngineText(t) {
  return String(t)
    .replace(/\s*\(\s*(?:[a-z][a-z0-9_]*|side)\s*=\s*[^)]*\)/gi, '')
    .replace(/\b[a-z][a-z0-9]*_[a-z0-9_]+\s*=\s*[^\s,;.)]+/gi, '')
    .replace(/\bside\s*=\s*[^\s,;.)]+/gi, '')
    .replace(/\b[a-z]+(?:_[a-z0-9]+)+\b/g, m => m.replace(/_/g, ' '))
    .replace(/[ \t]+([.,;])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}
// Pair orders store the overall slicing status and totals; exact per-foot values are in jobs.
function orderSliceSummary(jobs) {
  const list = Object.values(jobs || {});
  if (!list.length) return { slice_status: null, print_time_min: null, filament_g: null, gcode_url: null };
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const statuses = list.map(j => j.slice_status ?? null);
  return {
    slice_status: statuses.find(x => x === 'failed') || statuses.find(x => x === 'timeout') || statuses.find(x => x === 'pending' || x === 'queued') || statuses.find(x => x !== 'done') || (statuses.every(x => x === 'done') ? 'done' : null),
    print_time_min: list.every(j => num(j.print_time_min)) ? Math.round(list.reduce((n, j) => n + j.print_time_min, 0) * 100) / 100 : null,
    filament_g: list.every(j => num(j.filament_g)) ? Math.round(list.reduce((n, j) => n + j.filament_g, 0) * 100) / 100 : null,
    gcode_url: list.length === 1 ? (list[0].gcode_url ?? null) : (list.some(j => j.gcode_url) ? list[0].gcode_url ?? null : null)
  };
}
function sliceSummary(jobs) {
  const out = orderSliceSummary(jobs);
  // A pair has two print files; do not store one foot's file as the pair's file.
  if (Object.keys(jobs || {}).length > 1) {
    out.gcode_url = null;
  }
  return out;
}

function syncOrderSlices(p = window.__fixiV21Print) {
  const print = p && !p.pending && p.feet ? p : null;
  if (!print) return;
  try {
    const byJob = new Map();
    for (const f of Object.values(print.feet)) if (f?.job_id && f.verify) byJob.set(f.job_id, f);
    if (!byJob.size) return;
    const list = crmAll(); let changed = false; const cloudUpdates = [];
    for (const c of list || []) for (const o of c.orders || []) {
      const e = o.engineJob; if (!e?.jobs) continue;
      let updated = false;
      for (const j of Object.values(e.jobs)) {
        const f = byJob.get(j.job_id); if (!f) continue;
        const side=Object.keys(e.jobs).find(s=>e.jobs[s]===j);
        const next = { ...sliceFields(f), print_gate: f.print_gate ?? null, print_ok: f.verifyPrintOk ?? null, engine_warnings:footWarnings(side,f) };
        for(const k of ['scan_quality','gcode_needs_review','gcode_warnings','gcode_reasons','gcode_review_approved','engraving_warning','print_gate_reasons','order_reasons','order_warnings']){
          const value=latestValue(f,k);if(value!==undefined)next[k]=value;
        }
        if(f.gcodeApproval){next.gcode_approval=f.gcodeApproval;next.gcodeApproval=f.gcodeApproval;}
        for (const [k, v] of Object.entries(next)) {
          if (JSON.stringify(j[k] ?? null) !== JSON.stringify(v ?? null)) { j[k] = v; updated = true; }
        }
      }
      if (updated) {
        Object.assign(e, sliceSummary(e.jobs));
        const g = engineJobInfo();
        if (Object.values(e.jobs).every(j => byJob.has(j.job_id))) {
          const modern = [...byJob.values()].some(f => Object.prototype.hasOwnProperty.call(f.run || {}, 'order_ok') || Object.prototype.hasOwnProperty.call(f.verify || {}, 'order_ok'));
          e.print_ok = modern ? Object.values(e.jobs).every(j => j.print_ok === true) : g.printOk;
        }
        changed = true;
        cloudUpdates.push(o);
      }
    }
    if (changed) {
      crmSave(list);
      if (cloudOn()) for (const o of cloudUpdates) {
        const orderNo = o.id;
        cloudJob('print details', () => updateOrderEngineCloud(orderNo, JSON.parse(JSON.stringify(o.engineJob))));
      }
    }
  } catch (e) { console.warn('save slicing details', e); }
}

function footReasons(s) {
  const f = window.__fixiV21Print?.feet?.[s]; if (!f) return [];
  const r = f.print_gate?.reasons ?? f.run?.print_gate?.reasons ?? f.verify?.print_gate?.reasons ?? [];
  const list = (Array.isArray(r) ? r : []).map(reasonText).filter(x => x.trim());
  const incomplete = incompleteScanDetails(f);
  for (const x of incomplete) if (!list.includes(x)) list.push(x);
  const out = list.map(x => {
    if (isSlicingReason(x) && (f.verify?.order_ok === true || f.run?.order_ok === true)) return '';
    if (incompleteOverridden(f) && isIncompleteReason(x)) return '';
    if (incomplete.length && /^incomplete_scan(?:_suspected)?$/i.test(x.trim())) {
      if (incomplete.some(y => /^Contact:/.test(y))) return '';
      return /suspected/i.test(x) ? 'Suspected incomplete scan.' : 'Incomplete scan: contact with the foot is below 70% or the heel has no contact.';
    }
    if (/^incomplete_scan_suspected[\s:—-]/i.test(x)) return cleanEngineText(x.replace(/^incomplete_scan_suspected\s*[:—-]?\s*/i, 'Suspected incomplete scan: '));
    return cleanEngineText(x.replace(/^incomplete[_ ]scan\s*[:—-]?\s*/i, 'incomplete scan: ')).replace(/^incomplete scan:\s*$/i, '');
  }).filter(Boolean);
  const mm = modelMismatch(f, runRequestsFor([s])?.[s]?.model ?? f.model);
  if (mm) {
    const label = id => R.PRODUCTS.find(p => p.id === id)?.name?.replace(/^Fixifoot /, '') || (id == null ? 'no model' : String(id));
    out.unshift(mm.missing ? 'Engine did not confirm model' : 'Engine generated ' + label(mm.generated) + ', but ' + label(mm.chosen) + ' was chosen.');
  }
  return [...new Set(out)];
}
function staffSliceHtml() {
  if (analysisKind() !== 'ok') return '';
  const p = window.__fixiV21Print;
  if (!state.staff || !p || p.pending || p.legacy || pendingRescans().length) return '';
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const fmt = v => String(Math.round(v * 10) / 10);
  const rows = [];
  for (const s of p.sides || []) {
    const f = p.feet?.[s]; if (!f) continue;
    const n = s === 'L' ? 'Left foot' : 'Right foot';
    const v = sliceFields(f);
    const raw = f.verify && typeof f.verify === 'object' ? f.verify : (f.run || {});
    const parts = [];
    if (v.slice_status === 'pending' || v.slice_status === 'queued') {
      const q = Object.prototype.hasOwnProperty.call(raw, 'queue_position') ? raw.queue_position : f.run?.queue_position;
      parts.push(num(q) && q > 0 ? 'Slicing · queue #' + q : 'Slicing');
    } else if (v.slice_status === 'done') {
      if (num(v.print_time_min)) parts.push('Print time ~' + fmt(v.print_time_min / 60) + ' h');
      if (num(v.filament_g)) parts.push('Filament ~' + fmt(v.filament_g) + ' g (est.)');
      if (!parts.length) parts.push('Slicing done');
    } else if (v.slice_status === 'failed') parts.push('Slicing failed');
    else if (v.slice_status === 'timeout') parts.push('Slicing timed out');
    else if (v.slice_status === 'skipped') parts.push('Slicing skipped');
    const needsReview = raw.gcode_needs_review !== undefined ? raw.gcode_needs_review === true : f.run?.gcode_needs_review === true;
    if (needsReview) parts.push('Warning: printer file needs staff review before printing.');
    if (!parts.length) continue;
    if (Array.isArray(raw.gcode_warnings)) {
      const count = raw.gcode_warnings.length;
      parts.push(count + ' G-code warning' + (count === 1 ? '' : 's'));
    } else if (num(raw.gcode_warnings)) {
      parts.push(raw.gcode_warnings + ' G-code warning' + (raw.gcode_warnings === 1 ? '' : 's'));
    }
    if ((v.slice_status === 'failed' || v.slice_status === 'timeout') && Array.isArray(raw.gcode_reasons)) {
      for (const r of raw.gcode_reasons) if (typeof r === 'string' && r.trim()) parts.push(cleanEngineText(r));
    }
    rows.push('<p><b>' + n + ':</b> ' + esc(parts.join(' · ')) + '</p>');
  }
  return rows.length ? '<div class="v21-print-reasons staff-only">' + rows.join('') + '</div>' : '';
}
function renderStaffSlices() {
  let el = $('#v21SliceInfo');
  if (!el) {
    el = document.createElement('div'); el.id = 'v21SliceInfo';
    ($('#v21PrintReasons') || $('#orderBtn')).insertAdjacentElement('afterend', el);
  }
  el.innerHTML = staffSliceHtml();
}

function printReasonsHtml() {
  const p = window.__fixiV21Print; if (!p || p.pending) return '';
  const items = [];
  let choice = '';
  for (const s of p.sides || []) {
    const rs = footReasons(s), n = s === 'L' ? 'Left' : 'Right';
    for (const r of rs) items.push('<li><b>' + n + ':</b> ' + esc(r) + '</li>');
    if (rs.some(r => /staff must choose Left or Right/i.test(r)) || runSideChoice(s)) {
      const chosen = runSideChoice(s);
      choice += '<div class="v21-side-choice" data-slot="' + s + '"><p>' + n + ' slot: which foot is this scan?</p><div class="v21-side-row" role="group" aria-label="' + n + ' slot: which foot is this scan?">' + ['L', 'R'].map(c => '<button type="button" class="btn v21-side-btn' + (chosen === c ? ' selected' : '') + '" data-choose="' + c + '" aria-pressed="' + (chosen === c) + '">' + (c === 'L' ? 'Left foot' : 'Right foot') + '</button>').join('') + '</div></div>';
    }
  }
  if (!items.length && !choice) return '';
  return '<div class="v21-print-reasons staff-only"><p class="v21-print-reasons-h">Engine print check reasons (staff)</p>' + (items.length ? '<ul>' + items.join('') + '</ul>' : '') + choice + '</div>';
}
async function chooseRunSide(slot, side) {
  if (!state.staff) return;
  const label = side === 'L' ? 'Left' : 'Right';
  // Choosing the opposite side of the slot is a deliberate staff override of the engine side check.
  const override = side !== slot;
  if (!confirm('Generate the ' + (slot === 'L' ? 'Left' : 'Right') + ' slot insole as a ' + label + ' foot? The print check will run again.')) return;
  setRunSideChoice(slot, side, override);
  $$('.v21-side-choice').forEach(d => { if (d.dataset.slot === slot) d.querySelectorAll('[data-choose]').forEach(b => { const on = b.dataset.choose === side; b.classList.toggle('selected', on); b.setAttribute('aria-pressed', String(on)); }); });
  $$('.v21-side-choice [data-choose]').forEach(b => { b.disabled = true; });
  $('#orderBtn').disabled = true;
  window.__fixiV21Print = null;
  try { await fetchAnalysisDiagnostics({ state, rawMeshFiles }, true); } catch (e) {}
  updateOrderGate();
}
function engineStaffNotes() {
  const out = [], add = (label, v) => { if (typeof v === 'string' && v.trim()) { const n = label + cleanEngineText(v); if (!out.includes(n)) out.push(n); } };
  const a = window.__fixiV21Analysis, j = a?.json;
  if (j && typeof j === 'object' && is2xx(a.status)) {
    add('Side check: ', j.side_warning ?? j.diagnostics?.side_warning);
    add('Orientation check: ', j.orientation_warning ?? j.diagnostics?.orientation_warning);
    for (const k of ['left', 'right']) { const x = j[k]; if (x && typeof x === 'object') { add((k === 'left' ? 'Left' : 'Right') + ' side check: ', x.side_warning ?? x.metrics?.side_warning); add((k === 'left' ? 'Left' : 'Right') + ' orientation check: ', x.orientation_warning ?? x.metrics?.orientation_warning); } }
  }
  const p = window.__fixiV21Print;
  if (p && !p.pending) for (const s of p.sides || []) { const f = p.feet?.[s], r = f?.run; if (r && typeof r === 'object' && is2xx(f.runStatus)) { const n = s === 'L' ? 'Left' : 'Right'; add(n + ' side check: ', r.side_warning ?? r.diagnostics?.side_warning); add(n + ' orientation check: ', r.orientation_warning ?? r.diagnostics?.orientation_warning); } }
  return out;
}
function syncProductionButton() {
  const send = $('#sendBtn'), confirm = $('#orderBtn');
  if (!send || !confirm) return;
  let locked = !!confirm.disabled;
  if (['L', 'R'].some(s => state.feet[s]?.source === 'file')) {
    const g = engineJobInfo();
    locked = locked || !!pendingRescans().length || analysisKind() !== 'ok' || !g.p || !!g.pending || (g.legacy || !g.printOk) || !currentFitGate().ok;
  } else if (pendingRescans().length || !currentFitGate().ok) locked = true;
  locked = locked || !!currentWarningBlock();
  if (send.disabled !== locked) send.disabled = locked;
  if(window.__fixiApp)renderStaffWarnings();
}
if ($('#orderBtn')) {
  new MutationObserver(syncProductionButton).observe($('#orderBtn'), { attributes: true, attributeFilter: ['disabled'] });
}
window.addEventListener('fixi-analysis', syncProductionButton);

async function updateOrderGate() {
  try { checkRunConfiguration(); await updateConfirmOrderGate(); } finally { syncProductionButton(); }
}
async function updateConfirmOrderGate() {
  const btn = $('#orderBtn'); if (!btn) return;
  const box = gateBox();
  const pending = pendingRescans();
  if (pending.length) {
    btn.disabled = true;
    box.innerHTML = '<div class="v21-engine-banner" role="alert"><b>Please upload a new scan to continue.</b>' + rescanButtonsHtml(pending.length === 2 ? [] : pending) + '</div>';
    box.dataset.locked = '1';
    const rb0 = $('#v21PrintReasons'); if (rb0) rb0.innerHTML = '';
    const si = $('#v21SliceInfo'); if (si) si.innerHTML = '';
    wireRescan(box); renderOrientBanner();
    return;
  }
  const scanned = ['L', 'R'].some(s => state.feet[s]?.source === 'file');
  if (!scanned) { btn.disabled = false; box.innerHTML = ''; const rb0 = $('#v21PrintReasons'); if (rb0) rb0.innerHTML = ''; const si = $('#v21SliceInfo'); if (si) si.innerHTML = ''; return; }
  if (!window.__fixiV21Analysis) { btn.disabled = true; box.innerHTML = '<p class="v21-gate-note">Checking the fitting engine…</p>'; try { await fetchAnalysisDiagnostics({ state, rawMeshFiles }); } catch (e) {} }
  const kind = analysisKind();
  const g = engineJobInfo();
  let locked = true, html = '';
  if (kind === 'ok' && g.p?.waitingForModel) {
    html = '<p class="v21-gate-note" role="status">Choose a model to prepare your insoles.</p>';
  } else if (kind === 'none' || (kind === 'ok' && (!g.p || g.pending))) {
    html = '<p class="v21-gate-note" role="status">Checking the fitting engine…</p>';
  } else if (kind === 'side') {
    const m = detectSideMismatch();
    html = '<div class="v21-engine-banner v21-gate-amber" role="alert"><b>' + esc(m || 'Please check the Left and Right scans.') + '</b>' + (m === SAME_MSG ? rescanButtonsHtml([]) : '') + '</div>';
  } else if (kind === 'orientation') {
    html = '<div class="v21-engine-banner" role="alert"><b>' + esc(ORIENT_MSG) + '</b>' + rescanButtonsHtml(uncertainSlots()) + (state.staff ? '<button type="button" class="btn ghost" id="v21OrientAnyway">Use anyway</button>' : '') + '</div>';
  } else if (kind === 'unreadable') {
    html = '<div class="v21-engine-banner" role="alert"><b>' + esc(UNREAD_MSG) + '</b>' + rescanButtonsHtml(errorSlots()) + '</div>';
  } else if (kind === 'unreachable' && rateLimitedNow()) {
    html = RATE_LIMIT_BANNER;
  } else if (kind === 'unreachable') {
    html = OFFLINE_BANNER;
  } else if (incompleteSlots().length) {
    html = incompleteBannerHtml();
  } else if (g.legacy) {
    locked = true; html = '<div class="v21-engine-banner" role="alert"><b>Your insole file needs a staff check before ordering.</b><p class="staff-only">Engine did not confirm model</p></div>';
  } else if (g.printOk) {
    locked = false;
  } else if (rateLimitedNow()) {
    html = RATE_LIMIT_BANNER;
  } else if (g.badStatus !== null && g.badStatus !== 422) {
    html = OFFLINE_BANNER;
  } else if (g.badStatus === 422) {
    html = '<div class="v21-engine-banner" role="alert"><b>' + esc(UNREAD_MSG) + '</b>' + rescanButtonsHtml((g.p?.sides || []).filter(x => [g.p.feet?.[x]?.runStatus, g.p.feet?.[x]?.verifyStatus].includes(422))) + '</div>';
  } else {
    html = '<div class="v21-engine-banner" role="alert"><b>Your insole file needs a staff check before ordering.</b></div>';
  }
  if (kind === 'ok' && g.p && !g.pending) {
    ensureFitGate();
    const fit = currentFitGate();
    if (!fit.ok) { locked = true; html += fitLockHtml(fit); }
  }
  btn.disabled = locked;
  box.innerHTML = html;
  let rb = $('#v21PrintReasons');
  if (!rb) { rb = document.createElement('div'); rb.id = 'v21PrintReasons'; btn.insertAdjacentElement('afterend', rb); }
  rb.innerHTML = locked && kind === 'ok' && g.p && !g.pending && !g.legacy && !g.printOk ? printReasonsHtml() : '';
  rb.querySelectorAll('.v21-side-choice').forEach(d => d.querySelectorAll('[data-choose]').forEach(b => { b.onclick = () => chooseRunSide(d.dataset.slot, b.dataset.choose); }));
  box.dataset.locked = locked ? '1' : '0';
  renderStaffSlices();
  const rt = $('#v21EngineRetry'); if (rt) rt.onclick = async () => {
    rt.disabled = true; rt.textContent = 'Trying…'; window.__fixiV21Analysis = null; window.__fixiV21Print = null; try { await fetchAnalysisDiagnostics({ state, rawMeshFiles }, true); } catch (e) {} updateOrderGate(); };
  const ua = $('#v21OrientAnyway'); if (ua) ua.onclick = () => useOrientationAnyway();
  wireRescan(box);
  box.querySelectorAll('.v21-side-choice').forEach(d => d.querySelectorAll('[data-choose]').forEach(b => { b.onclick = () => chooseRunSide(d.dataset.slot, b.dataset.choose); }));
  renderOrientBanner();
}
function refreshStaffBanners() {
  renderLrBanner(); renderOrientBanner(); updateContinueDemotion();
  if ($('#s-order')?.classList.contains('active')) updateOrderGate();
}
// Also refresh when the staff view class changes outside setStaff().
let lastStaffView = document.body.classList.contains('staff');
new MutationObserver(() => {
  const now = document.body.classList.contains('staff');
  if (now === lastStaffView) return;
  lastStaffView = now;
  refreshStaffBanners();
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });
window.addEventListener('fixi-slices-updated', e => {
  syncOrderSlices(e.detail);
  if (e.detail === window.__fixiV21Print && $('#orderBtn')) renderStaffSlices();
  scheduleSave();
});
window.addEventListener('fixi-analysis', () => { syncOrderSlices(); renderLrBanner(); renderOrientBanner(); if ($('#s-order')?.classList.contains('active')) updateOrderGate(); });

function useOrientationAnyway() {
  if (!state.staff) return;
  if (!confirm('Use these scans anyway? The heel-to-toe orientation could not be confirmed. The order stays locked unless the engine print check passes.')) return;
  setAnalysisOverride('orientation', true);
  window.__fixiV21Analysis = null; window.__fixiV21Print = null;
  fetchAnalysisDiagnostics({ state, rawMeshFiles }, true).catch(() => {}).then(() => { renderOrientBanner(); if ($('#s-order')?.classList.contains('active')) updateOrderGate(); });
}
function markUncertainCards() {
  $$('.v21-orient-bad').forEach(e => e.classList.remove('v21-orient-bad'));
  if (analysisKind() !== 'orientation') return;
  for (const s of uncertainSlots()) {
    const i = s === 'L' ? 0 : 1;
    $('#scanFeet')?.children[i]?.classList.add('v21-orient-bad');
    $('#feetStatus')?.children[i]?.classList.add('v21-orient-bad');
    const wiz = [...document.querySelectorAll('#s-wiz .wz-foot')]; wiz[i]?.classList.add('v21-orient-bad');
  }
}
function rescanButtonsHtml(slots) {
  const list = ['L', 'R'].filter(s => slots.includes(s));
  const btns = list.length ? list.map(s => '<button type="button" class="btn primary" data-rescan="' + s + '">Rescan ' + (s === 'L' ? 'left' : 'right') + ' foot</button>') : ['<button type="button" class="btn primary" data-rescan="both">Rescan</button>'];
  return '<div class="v21-rescan-acts">' + btns.join('') + '</div>';
}
function orientBannerHtml() {
  const pending = pendingRescans();
  if (pending.length) return '<div class="v21-engine-banner v21-orient-banner" role="alert"><b>Please upload a new scan to continue.</b>' + rescanButtonsHtml(pending.length === 2 ? [] : pending) + '</div>';
  const kind = analysisKind();
  if (incompleteSlots().length) return incompleteBannerHtml().replace('v21-engine-banner', 'v21-engine-banner v21-orient-banner');
  if (kind === 'orientation') return '<div class="v21-engine-banner v21-orient-banner" role="alert"><b>' + esc(ORIENT_MSG) + '</b>' + rescanButtonsHtml(uncertainSlots()) + (state.staff ? '<button type="button" class="btn ghost" data-orient="anyway">Use anyway</button>' : '') + '</div>';
  if (kind === 'unreadable') return '<div class="v21-engine-banner v21-orient-banner" role="alert"><b>' + esc(UNREAD_MSG) + '</b>' + rescanButtonsHtml(errorSlots()) + '</div>';
  return '';
}
function errorSlots() {
  const j = window.__fixiV21Analysis?.json; if (!j || typeof j !== 'object') return [];
  const d = j.detail && typeof j.detail === 'object' && !Array.isArray(j.detail) ? j.detail : {};
  const u = j.uncertain_slots || d.uncertain_slots || j.slots || d.slots || j.slot || d.slot || [];
  return (Array.isArray(u) ? u : [u]).map(x => { const v = String(x).toLowerCase(); return v === 'l' || v === 'left' ? 'L' : v === 'r' || v === 'right' ? 'R' : null; }).filter(Boolean);
}
function pendingRescans() { return (state.pendingRescan || []).filter(s => !state.feet[s]); }
function rescanBannerActive() {
  if (pendingRescans().length) return true;
  if (incompleteSlots().length) return true;
  const k = analysisKind();
  if (k === 'orientation' || k === 'unreadable') return true;
  if (k === 'ok' && window.__fixiV21Print?.feet && (window.__fixiV21Print.sides || []).some(x => { const f = window.__fixiV21Print.feet[x]; return f && (f.runStatus === 422 || f.verifyStatus === 422); })) return true;
  return detectSideMismatch() === SAME_MSG;
}
function updateContinueDemotion() {
  try { syncAssessmentVisibility(); } catch (e) { console.warn('v20 analysis visibility', e); }
  const b = $('#s-analysis .bottom-actions [data-go="s-health"]'); if (!b) return;
  b.classList.toggle('v21-demoted', rescanBannerActive());
}
// Clear the requested slot(s), then go to the scan screen and focus the first one.
function rescanSlot(which) {
  const slots = which === 'both' ? ['L', 'R'] : ['L', 'R'].filter(s => s === which);
  if (!slots.length) return;
  if (conflictingScan) clearScanConflict();
  for (const s of slots) {
    delete state.feet[s];
    for (const o of [state.uploaded, state.rawScans, scanFiles, state.nudge, state.archOverride, state.fitOver, modelCache]) if (o) delete o[s];
    scanStore.del(s);
  }
  state.pendingRescan = [...new Set([...pendingRescans(), ...slots])];
  state.side = slots[0];
  window.__fixiV21Analysis = null; window.__fixiV21Print = null; lrMismatchKept = false; resetAnalysisOverrides();
  window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1;
  try { recompute(); } catch (e) {}
  show('s-scan');
  state.side = pendingRescans()[0] || slots[0];
  try { syncSideSeg(); } catch (e) {}
  renderLrBanner(); renderOrientBanner(); updateContinueDemotion();
  const cards = [];
  for (const s of pendingRescans()) { const c = $('#scanFeet')?.children[s === 'L' ? 0 : 1]; if (c) { c.classList.add('v21-rescan-focus'); cards.push(c); } }
  const card = cards[0];
  if (card) { card.setAttribute('tabindex', '-1'); card.focus({ preventScroll: true }); card.scrollIntoView({ block: 'center' }); }
  saveSessionNow();
}
function wireRescan(root) {
  (root || document).querySelectorAll('[data-rescan]').forEach(b => { b.onclick = () => rescanSlot(b.dataset.rescan); });
}
function renderOrientBanner() {
  $$('.v21-orient-banner').forEach(b => b.remove());
  $$('.v21-staff-notes-screen').forEach(b => b.remove());
  markUncertainCards();
  const html = orientBannerHtml();
  const hosts = [];
  const sf = $('#scanFeet'); if (sf) hosts.push(sf);
  const fs = $('#feetStatus'); if (fs) hosts.push(fs);
  if (html) for (const host of hosts) {
    if (host.id === 'scanFeet' && pendingRescans().length) continue; const t = document.createElement('template'); t.innerHTML = html; const b = t.content.firstElementChild; host.insertAdjacentElement('beforebegin', b); const u = b.querySelector('[data-orient="anyway"]'); if (u) u.onclick = () => useOrientationAnyway(); wireRescan(b); }
  const sec = $('#s-analysis');
  if (html && sec) { const t = document.createElement('template'); t.innerHTML = html; const b = t.content.firstElementChild; sec.querySelector('h2')?.after(b); const u = b.querySelector('[data-orient="anyway"]'); if (u) u.onclick = () => useOrientationAnyway(); wireRescan(b); }
  const notes = staffNotesHtml();
  if (notes && sec) { const t = document.createElement('template'); t.innerHTML = notes; const n = t.content.firstElementChild; n.classList.add('v21-staff-notes-screen'); (sec.querySelector('.v21-orient-banner') || sec.querySelector('h2'))?.after(n); }
  $('#v21AnalysisOffline')?.remove();
  if (sec && !pendingRescans().length && analysisKind() === 'unreachable') {
    const b = document.createElement('div');
    b.id = 'v21AnalysisOffline'; b.className = 'v21-engine-banner'; b.setAttribute('role', 'alert');
    b.innerHTML = '<b>' + (window.__fixiV21Analysis?.status === 429 ? 'Please wait a moment. The fitting engine is busy.' : 'We can\'t reach the fitting engine. Your scan is saved.') + '</b><button type="button" class="btn primary">Try again</button>';
    const retry = b.querySelector('button');
    retry.onclick = async () => {
      retry.disabled = true; retry.textContent = 'Trying…';
      window.__fixiV21Analysis = null; window.__fixiV21Print = null;
      renderLrBanner(); renderOrientBanner();
      try { await fetchAnalysisDiagnostics({ state, rawMeshFiles }, true); } catch (e) {}
      renderLrBanner(); renderOrientBanner();
    };
    sec.querySelector('h2')?.after(b);
  }
  updateContinueDemotion();
}

/* ---------------- v21: Left/Right slot safety banner (Stage 4b: 409 side_mismatch with suggestion swap | check_sides) ---------------- */
let lrMismatchKept = false;
const SWAP_MSG = 'These scans look swapped — the Left slot seems to hold a right foot.';
const SAME_MSG = 'Both scans look like the same foot. Please check the Left and Right scans.';
function sideSuggestion() {
  const a = window.__fixiV21Analysis, j = a?.json; if (a?.status !== 409 || !j || typeof j !== 'object') return null;
  const d = j.detail && typeof j.detail === 'object' ? j.detail : null;
  return j.suggestion || d?.suggestion || (errCode(j) === 'side_mismatch' || j.side_mismatch || d?.side_mismatch ? 'swap' : 'swap');
}
function detectSideMismatch() {
  const a = window.__fixiV21Analysis; if (!a || lrMismatchKept) return null;
  const j = a.json && typeof a.json === 'object' ? a.json : null;
  if (a.status === 409) return sideSuggestion() === 'check_sides' ? SAME_MSG : SWAP_MSG;
  if (!j || !is2xx(a.status)) return null;
  const warns = [].concat(j.warnings || [], j.left?.warnings || [], j.right?.warnings || [], j.metrics?.warnings || []).filter(w => typeof w === 'string');
  if (warns.some(w => /side[ _-]?mismatch|swapped|wrong slot/i.test(w) || (/side_detected|side_confidence/i.test(w) && /mismatch|opposite/i.test(w)))) return SWAP_MSG;
  const det = x => { const s = x?.metrics?.side || x?.side; const d = typeof s === 'object' ? s?.detection : null; if (!d || (d.side !== 'L' && d.side !== 'R')) return null; if (typeof d.confidence === 'number' && d.confidence < 0.8) return null; return d.side; };
  if (j.left && j.right && det(j.left) === 'R' && det(j.right) === 'L') return SWAP_MSG;
  return null;
}
function swapFeetData() {
  for (const k of ['feet', 'rawScans', 'uploaded', 'nudge', 'archOverride']) { const o = state[k]; if (!o) continue; const l = o.L; if (o.R !== undefined) o.L = o.R; else delete o.L; if (l !== undefined) o.R = l; else delete o.R; }
  if (state.feet.L) state.feet.L.side = 'L'; if (state.feet.R) state.feet.R.side = 'R';
  const fl = scanFiles.L; scanFiles.L = scanFiles.R; scanFiles.R = fl;
  scanStore.all().then(all => { if (all.R) scanStore.put('L', all.R); else scanStore.del('L'); if (all.L) scanStore.put('R', all.L); else scanStore.del('R'); }).catch(() => {});
  for (const s of ['L', 'R']) { delete modelCache?.[s]; }
  window.__fixiV21Analysis = null; window.__fixiV21Print = null; lrMismatchKept = false; resetAnalysisOverrides();
  try { recompute(); } catch (e) {}
  try { renderScanFeet(); syncSideSeg(); } catch (e) {}
  fetchAnalysisDiagnostics({ state, rawMeshFiles }, true).catch(() => {});
  const scr = $('.screen.active')?.id; if (scr) show(scr, false);
  try { if (scr === 's-wiz') window.FixiWizard?.enter?.(); } catch (e) {}
  renderLrBanner();
}
function keepSidesAsIs() {
  if (!confirm('Keep the scans as they are? Please check that the Left slot holds the left foot.')) return;
  setAnalysisOverride('side', true);
  window.__fixiV21Analysis = null; window.__fixiV21Print = null;
  renderLrBanner();
  fetchAnalysisDiagnostics({ state, rawMeshFiles }, true).catch(() => {});
}
function lrBannerHtml(msg) {
  const same = msg === SAME_MSG;
  return '<p>' + esc(msg) + '</p>' + (same ? rescanButtonsHtml([]) : '<div class="v21-lr-acts"><button type="button" class="btn primary" data-lr="swap">Swap Left &amp; Right</button><button type="button" class="btn ghost" data-lr="keep">Keep as is</button></div>');
}
function wireLr(b) {
  const sw = b.querySelector('[data-lr="swap"]'); if (sw) sw.onclick = () => swapFeetData();
  const kp = b.querySelector('[data-lr="keep"]'); if (kp) kp.onclick = () => keepSidesAsIs();
  wireRescan(b);
}
function renderLrBanner() {
  const msg = detectSideMismatch();
  $('#s-analysis > .v21-lr-analysis')?.remove();
  const hosts = [];
  const sf = $('#scanFeet'); if (sf) hosts.push(sf);
  const fs = $('#feetStatus'); if (fs) hosts.push(fs);
  const wiz = $('#s-wiz'); if (wiz && wiz.classList.contains('active')) { const h = [...wiz.querySelectorAll('h2')].find(x => /foot scan/i.test(x.textContent)); if (h) hosts.push(h.nextElementSibling || h); }
  $$('.v21-lr-banner').forEach(b => b.remove());
  document.body.classList.toggle('v21-lr-mismatch', !!msg);
  setTimeout(updateContinueDemotion, 0);
  if (!msg) return;
  for (const host of hosts) {
    const b = document.createElement('div'); b.className = 'v21-lr-banner'; b.setAttribute('role', 'alert');
    b.innerHTML = lrBannerHtml(msg);
    host.insertAdjacentElement(host.id === 'scanFeet' || host.id === 'feetStatus' ? 'beforebegin' : 'afterend', b);
    wireLr(b);
  }
  renderAnalysisLrBanner();
}

// Keep the warning visible on the analysis screen, where the pair analysis is requested.
function renderAnalysisLrBanner() {
  $('#s-analysis > .v21-lr-analysis')?.remove();
  const source = $('#scanFeet')?.previousElementSibling;
  const sec = $('#s-analysis');
  let src = source;
  while (src && !src.classList.contains('v21-lr-banner')) src = src.previousElementSibling;
  if (!sec || !src) return;
  const b = src.cloneNode(true); b.classList.add('v21-lr-analysis');
  sec.querySelector('h2')?.after(b);
  wireLr(b);
}


