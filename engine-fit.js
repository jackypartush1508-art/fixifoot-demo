import { bandOfGap, CALL_ZONES } from './gapfit.js';
import { fitMinimum } from './production-gate.js';

const own = (o,k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o,k);
export const finite = v => typeof v === 'number' && Number.isFinite(v);
export const FIT_FIELDS = ['overall_fit_pct','fit_zones','fit_threshold_pct','fit_ok'];

export function engineFitFields(f) {
  if (!f) return null;
  const out = {};
  for (const src of [f.run, f.verify, f]) for (const k of FIT_FIELDS) {
    if (own(src,k) && src[k] !== undefined) out[k] = src[k];
  }
  return Object.keys(out).length ? out : null;
}
export function fitThreshold(e) {
  return finite(e?.fit_threshold_pct) ? e.fit_threshold_pct : fitMinimum();
}
export function currentEngineFit(side) {
  const p = window.__fixiV21Print;
  if (!p || p.pending) return null;
  const a=window.__fixiV21Analysis;
  if (a?.scanSignature) {
    const st=window.__fixiApp?.state;
    if (st) {
      const sig=['L','R'].filter(s=>st.feet?.[s]).map(s=>s+':'+(st.feet[s].source||'')+':'+(st.feet[s].mapId||'')+':'+(st.feet[s].file||'')).join('|');
      if (sig!==a.scanSignature) return null;
    }
  }
  if (window.__fixiApp?.isFitPrintStale?.()) return null;
  return engineFitFields(p.feet?.[side]);
}
export function zoneValue(zones,key,name) {
  if (Array.isArray(zones)) {
    const item=zones.find(z=>z && (z.key===key || z.id===key || z.zone===key || String(z.name||'').toLowerCase()===String(name||'').toLowerCase()));
    if (!item) return {found:false,value:null,ok:null};
    const v=own(item,'gap_mm') ? item.gap_mm : own(item,'mm') ? item.mm : item.value;
    return {found:true,value:finite(v)?v:null,ok:finite(item.ok_pct)?item.ok_pct:finite(item.okPct)?item.okPct:null};
  }
  if (zones && typeof zones==='object' && own(zones,key)) {
    const z=zones[key];
    if (z && typeof z==='object') {
      const v=own(z,'gap_mm')?z.gap_mm:z.mm;
      return {found:true,value:finite(v)?v:null,ok:finite(z.ok_pct)?z.ok_pct:null};
    }
    return {found:true,value:finite(z)?z:null,ok:null};
  }
  return {found:false,value:null,ok:null};
}
export function overlayFit(m,e) {
  if (!e) return m || null;
  const base=m || {fitMatch:null,zones:[],callouts:[],bands:[0,0,0,0],recs:[]};
  const out={...base};
  if (own(e,'overall_fit_pct')) out.fitMatch=finite(e.overall_fit_pct)?e.overall_fit_pct:null;
  out.fitThreshold=fitThreshold(e);
  out.fitSource=own(e,'overall_fit_pct')?'engine':'local';
  if (own(e,'fit_ok')) out.fitOk=e.fit_ok;
  if (own(e,'fit_zones')) {
    out.callouts=CALL_ZONES.map(([key,name])=>{
      const old=(base.callouts||[]).find(z=>z.key===key);
      const z=zoneValue(e.fit_zones,key,name);
      return {...(old||{key,name,redPct:null,pos:null}),mm:z.value,band:z.value==null?-1:bandOfGap(z.value),okPct:z.ok};
    });
    out.zones=out.callouts;
    out.engineZones=e.fit_zones;
  }
  return out;
}
export function fitVerdict(m, baseVerdict) {
  if (!m) return baseVerdict(0);
  const min=finite(m.fitThreshold)?m.fitThreshold:fitMinimum();
  if (!finite(m.fitMatch)) return {cls:'bad',text:'Fit not available'};
  if (m.fitMatch < min || m.fitOk === false) return {cls:m.fitMatch >= 55 ? 'check':'bad',text:'Needs a check'};
  return baseVerdict(m.fitMatch);
}
export function currentDisplayFit(side,m) { return overlayFit(m,currentEngineFit(side)); }
export function gapText(v,unit='mm') { return finite(v) ? v.toFixed(1) + (unit ? ' ' + unit : '') : '—'; }
export function engineFitBlock(side,e) {
  if (!e) return null;
  const min=fitThreshold(e), n=side==='L'?'Left':side==='R'?'Right':String(side);
  if (own(e,'overall_fit_pct')) {
    if (!finite(e.overall_fit_pct)) return n+': Overall fit is not available, needs '+min+'%+';
    if (e.overall_fit_pct < min) return n+': Overall fit '+e.overall_fit_pct.toFixed(1).replace(/\.0$/,'')+'%, needs '+min+'%+';
  }
  if (own(e,'fit_ok') && e.fit_ok !== true) {
    return n+': '+(finite(e.overall_fit_pct)?'Overall fit '+e.overall_fit_pct.toFixed(1).replace(/\.0$/,'')+'%, needs '+min+'%+':'Overall fit did not pass, needs '+min+'%+');
  }
  return null;
}
