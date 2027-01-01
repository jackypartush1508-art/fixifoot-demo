// Staff-only engine warnings. Acknowledging warnings never changes a hard production lock.
const has = (o,k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o,k);
export const GCODE_REVIEW_REASON = 'G-code has slicer warnings (e.g. floating regions); staff approval required before printing.';
export const escW = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function latestValue(f,k) {
  for (const x of [f?.verify, f, f?.run]) if (has(x,k) && x[k] !== undefined) return x[k];
  return undefined;
}
// Staff authorization is kept only for this browser tab.
const STAFF_KEY_STORE='fxStaffKeySession';
export function getStaffKey(){try{return sessionStorage.getItem(STAFF_KEY_STORE)||'';}catch{return '';}}
export function setStaffKey(value){
  const k=String(value||'').trim();
  sessionStorage.setItem(STAFF_KEY_STORE,k);
  if(!k)sessionStorage.removeItem(STAFF_KEY_STORE);
  window.dispatchEvent(new CustomEvent('fixi-staff-key-changed'));
}
export function clearStaffKey(){
  try{sessionStorage.removeItem(STAFF_KEY_STORE);}catch{}
  window.dispatchEvent(new CustomEvent('fixi-staff-key-changed'));
}
export function canApproveGcode(f){
  const current=k=>{for(const x of [f?.verify,f,f?.run])if(has(x,k))return x[k];return undefined;};
  return !!f?.job_id&&current('gcode_needs_review')===true&&current('print_ok')===false;
}

let staffKeyDialog=null;
export function promptStaffKey(message=''){
  if(staffKeyDialog)return Promise.resolve(false);
  return new Promise(resolve=>{
    const prev=document.activeElement;
    const d=document.createElement('dialog');
    d.id='staffKeyDialog';d.className='staff-key-dialog staff-only';
    d.setAttribute('aria-labelledby','staffKeyDialogTitle');
    d.innerHTML='<form method="dialog"><h3 id="staffKeyDialogTitle">Enter staff key</h3><p>The staff key is required to approve G-code. It is kept only for this browser session.</p>'+
      (message?'<p role="alert">'+escW(message)+'</p>':'')+
      '<label for="staffKeyPromptInput">Staff key</label><input id="staffKeyPromptInput" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required>'+
      '<p class="staff-key-error" role="alert" hidden></p>'+
      '<div class="staff-key-actions"><button type="button" class="btn ghost" data-cancel>Cancel</button><button type="submit" class="btn primary">Save staff key</button></div></form>';
    document.body.appendChild(d);staffKeyDialog=d;
    const input=d.querySelector('input'),err=d.querySelector('.staff-key-error');
    let done=false;
    const finish=ok=>{if(done)return;done=true;input.value='';try{d.close();}catch{}d.remove();staffKeyDialog=null;try{prev?.focus?.({preventScroll:true});}catch{}resolve(ok);};
    d.querySelector('form').addEventListener('submit',e=>{
      e.preventDefault();
      if(!window.__fixiApp?.state?.staff)return finish(false);
      const k=input.value.trim();
      if(!k){err.textContent='Enter the staff key.';err.hidden=false;return;}
      try{setStaffKey(k);finish(true);}catch{err.textContent='Could not save the staff key for this session.';err.hidden=false;}
    });
    d.querySelector('[data-cancel]').addEventListener('click',()=>finish(false));
    d.addEventListener('cancel',e=>{e.preventDefault();finish(false);});
    d.showModal();input.focus();
  });
}
function initStaffKeyCard(){
  const staff=document.getElementById('s-staff');
  if(!staff||document.getElementById('staffKeyCard'))return;
  const card=document.createElement('div');
  card.id='staffKeyCard';card.className='card staff-key-card staff-only';
  card.innerHTML='<h3><label for="staffKeyInput">Staff key</label></h3><p class="tiny muted">Required to approve G-code. Kept only for this browser session.</p>'+
    '<input id="staffKeyInput" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Enter staff key">'+
    '<div class="staff-key-actions"><button type="button" class="btn" id="staffKeySave">Save staff key</button><button type="button" class="btn ghost" id="staffKeyClear">Clear</button></div>'+
    '<p class="small" id="staffKeyStatus" role="status"></p>';
  const anchor=staff.querySelector('.staff-settings #settingsCard');
  if(anchor)anchor.parentElement.insertBefore(card,anchor);else staff.appendChild(card);
  const input=card.querySelector('#staffKeyInput'),status=card.querySelector('#staffKeyStatus');
  const sync=()=>{status.textContent=getStaffKey()?'Staff key saved for this session.':'No staff key saved for this session.';};
  const save=()=>{
    if(!window.__fixiApp?.state?.staff)return;
    if(!input.value.trim()){status.textContent='Enter the staff key.';input.focus();return;}
    try{setStaffKey(input.value);input.value='';}catch{status.textContent='Could not save the staff key for this session.';}
  };
  card.querySelector('#staffKeySave').addEventListener('click',save);
  card.querySelector('#staffKeyClear').addEventListener('click',()=>{if(window.__fixiApp?.state?.staff){input.value='';clearStaffKey();}});
  input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();save();}});
  window.addEventListener('fixi-staff-key-changed',()=>{input.value='';sync();});
  sync();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initStaffKeyCard,{once:true});
else initStaffKeyCard();

function parts(v) {
  if (v == null || v === false || v === '') return [];
  if (Array.isArray(v)) return v.flatMap(parts);
  if (typeof v === 'string') return v.trim() ? [v.trim()] : [];
  if (typeof v === 'number') return [String(v)];
  if (typeof v === 'object') {
    for (const k of ['message','detail','description','text','reason','code','error','status']) {
      if (v[k] != null && v[k] !== v) { const p=parts(v[k]); if(p.length)return p; }
    }
  }
  return [];
}
const KNOWN = {
  fit_below_90:'Fit is below 90%', fit_below_threshold:'Fit is below the required threshold',
  incomplete_scan:'Incomplete scan', incomplete_scan_suspected:'Suspected incomplete scan',
  side_mismatch:'Left and right scans do not match their slots'
};
function readable(t) {
  if (KNOWN[t]) return t === 'fit_below_90' ? 'Fit is below ' + minimum() + '%' : KNOWN[t];
  let s=String(t).replace(/\s*\(\s*[a-z][a-z0-9_]*\s*=\s*[^)]*\)/gi,'')
    .replace(/\b[a-z][a-z0-9]*_[a-z0-9_]+\s*=\s*[^\s,;.)]+/gi,'')
    .replace(/\b[a-z]+(?:_[a-z0-9]+)+\b/g,m=>m.replace(/_/g,' '))
    .replace(/[ \t]{2,}/g,' ').trim();
  return s ? s[0].toUpperCase()+s.slice(1) : '';
}
function minimum(){const v=window.FIT_MIN_PCT;return typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100?v:90;}
const sideName=s=>s==='L'?'Left':s==='R'?'Right':String(s);

export function gcodeReviewBlocked(f) {
  if (!f) return false;
  if (f.gcodeCheckPending) return true;
  const needs=latestValue(f,'gcode_needs_review')===true;
  const approved=latestValue(f,'gcode_review_approved')===true;
  if (!needs && !approved) return false;
  return latestValue(f,'print_ok') !== true;
}

export function footWarnings(side,f) {
  if (!f) return [];
  const out=[], seen=new Set();
  const add=(v,prefix='')=>{for(const raw of parts(v)){const t=readable(raw);if(!t)continue;const text=prefix+t;const key=t.toLowerCase();if(!seen.has(key)){seen.add(key);out.push({side,job_id:f.job_id||null,text});}}};
  const gates=[f.verify?.print_gate,f.print_gate,f.run?.print_gate];
  const gate=gates.find(g=>g&&typeof g==='object')||{};
  const approved=latestValue(f,'gcode_review_approved')===true && latestValue(f,'print_ok')===true;
  const clean=v=>parts(v).filter(t=>!(approved&&t===GCODE_REVIEW_REASON));
  add(clean(gate.reasons));
  add(clean(f.print_gate?.reasons));
  add(clean(latestValue(f,'print_gate_reasons')));
  add(gate.warnings);
  for(const k of ['order_reasons','order_warnings'])add(latestValue(f,k));
  const order=latestValue(f,'order');
  if(order&&typeof order==='object'){add(order.reasons);add(order.warnings);}
  add(latestValue(f,'reasons'));
  add(latestValue(f,'reason'));

  const q=latestValue(f,'scan_quality');
  if(typeof q==='string'){if(q&&q!=='ok')add(q,'Scan quality: ');}
  else if(q&&typeof q==='object'){
    if(q.status&&q.status!=='ok')add(KNOWN[q.status]||q.status,'Scan quality: ');
    add(q.reasons,'Scan quality: ');add(q.warnings,'Scan quality: ');
    if(q.pair_length_check?.suspected===true)add('The left and right scans differ in length.','Scan quality: ');
  }
  const needs=latestValue(f,'gcode_needs_review')===true;
  if(needs&&!approved)add('Printer file needs staff review before printing.');
  add(latestValue(f,'gcode_warnings'),'G-code: ');
  const slice=latestValue(f,'slice_status');
  if(needs||slice==='failed'||slice==='timeout')add(latestValue(f,'gcode_reasons'),'G-code: ');
  add(latestValue(f,'engraving_warning'));
  return out;
}

export function currentWarnings() {
  const A=window.__fixiApp,p=window.__fixiV21Print;
  if(!p||p.pending||A?.isFitPrintStale?.())return [];
  return ['L','R'].filter(s=>p.feet?.[s]).flatMap(s=>footWarnings(s,p.feet[s]));
}
export function orderWarnings(o) {
  const jobs=o?.engineJob?.jobs;if(!jobs)return [];
  const out=[];
  for(const s of ['L','R'].filter(s=>jobs[s])){
    const j=jobs[s];
    const live=Object.values(window.__fixiV21Print?.feet||{}).find(f=>f?.job_id&&f.job_id===j.job_id);
    if(live)out.push(...footWarnings(s,live));
    else if(Array.isArray(j.engine_warnings)){
      out.push(...j.engine_warnings.map(w=>({...w})));
      for(const w of footWarnings(s,j))if(!out.some(x=>x.side===w.side&&x.text===w.text))out.push(w);
    }else out.push(...footWarnings(s,j));
  }
  return out;
}
export const warningSignature=list=>JSON.stringify(list.map(w=>[w.side,w.job_id,w.text]));
const valid=(ack,list)=>!!ack&&!!ack.by&&!!ack.at&&ack.signature===warningSignature(list);
const clone=v=>v==null?v:JSON.parse(JSON.stringify(v));
export function staffWho(){return window.__fixiApp?.staffName?.()||window.__fixiApp?.Cloud?.profile?.email||'Staff';}

export function currentAck(){
  const list=currentWarnings();
  if(!list.length)return null;
  const p=window.__fixiV21Print;
  return valid(p?.warningsAck,list)?p.warningsAck:null;
}
export function setCurrentAck(on){
  const A=window.__fixiApp,p=window.__fixiV21Print,list=currentWarnings();
  if(!A?.state?.staff||!p||!list.length)return;
  if(on){
    const ack={by:staffWho(),at:new Date().toISOString(),signature:warningSignature(list),warnings:clone(list)};
    p.warningsAck=ack;
    for(const f of Object.values(p.feet||{}))if(f)f.warningsAck=clone(ack);
  }else{
    p.warningsAck=null;
    for(const f of Object.values(p.feet||{}))if(f)f.warningsAck=null;
  }
  window.dispatchEvent(new CustomEvent('fixi-warnings-changed'));
}
export function orderAck(o){
  const list=orderWarnings(o);if(!list.length)return null;
  if(o.warningsAckCleared)return null;
  if(valid(o.engineJob?.warningsAck,list))return o.engineJob.warningsAck;
  if(valid(o.wf?.warningsAck,list))return o.wf.warningsAck;
  return currentAck()&&valid(currentAck(),list)?currentAck():null;
}
export function writeOrderAck(o,ack){
  const a=clone(ack)||null;
  o.warningsAckCleared=!a;
  if(o.engineJob){
    o.engineJob.warningsAck=a;
    for(const j of Object.values(o.engineJob.jobs||{}))if(j)j.warningsAck=clone(a);
  }
  if(o.wf)o.wf.warningsAck=clone(a);
}
export const ACK_REQUIRED='Review the engine warnings and tick the acknowledgement box before sending to production.';
export function currentWarningBlock(){
  return currentWarnings().length&&!currentAck()?ACK_REQUIRED:null;
}
export function orderWarningBlock(o){
  const list=orderWarnings(o);
  return list.length&&!orderAck(o)?ACK_REQUIRED:null;
}

function fmt(at){try{const d=new Date(typeof at==='number'&&at<1e12?at*1000:at);return Number.isNaN(d.getTime())?String(at):d.toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'});}catch{return at;}}
export function warningsHtml(list,ack,{orderId=null,feet=null,hard=false,approvals=[]}={}){
  if(!list.length&&!approvals.length)return '';
  const actions=[];
  if(feet)for(const s of ['L','R']){
    const f=feet[s];if(!f?.job_id)continue;
    if(f.gcodeApprovalBusy)actions.push('<p class="ew-note">'+sideName(s)+': checking the engine…</p>');
    else if(canApproveGcode(f)){
      actions.push('<button type="button" class="btn ghost ew-approve" data-approve-gcode="'+escW(f.job_id)+'" data-gcode-side="'+s+'"'+(orderId?' data-gcode-order="'+escW(orderId)+'"':'')+'>Approve G-code ('+sideName(s)+')</button>');
    }
    if(f.gcodeApprovalError)actions.push('<p class="ew-note" role="status">'+escW(f.gcodeApprovalError)+'</p>');
  }
  return '<h4>Engine warnings (staff)</h4>'+
    (list.length?'<ul>'+list.map(w=>'<li><b>'+escW(sideName(w.side))+':</b> '+escW(w.text)+'</li>').join('')+'</ul>':'')+
    (actions.length?'<div class="ew-actions">'+actions.join('')+'</div>':'')+
    approvals.map(a=>'<p class="ew-note">'+escW((a.side?sideName(a.side)+': ':'')+'G-code approved by '+a.by+' · '+fmt(a.at))+'</p>').join('')+
    (list.length?'<label class="ew-ack"><input type="checkbox" data-warnings-ack '+(orderId?'data-ack-order="'+escW(orderId)+'" ':'')+'data-signature="'+escW(warningSignature(list))+'" '+(ack?'checked':'')+'><span>I have reviewed these engine warnings</span></label>':'')+
    (ack?'<p class="ew-note">Acknowledged by '+escW(ack.by)+' · '+escW(fmt(ack.at))+'</p>':'')+
    (hard?'<p class="ew-note">Production remains locked until all engine checks pass. Acknowledging warnings does not remove a lock.</p>':'');
}
export function approvalsOf(feet){
  const out=[];
  for(const s of ['L','R']){const a=feet?.[s]?.gcodeApproval||feet?.[s]?.gcode_approval;if(a)out.push({...a,side:s});}
  return out;
}
export function renderInto(el,html){
  if(!el)return;
  el.hidden=!html;
  if(el._ewHtml===html)return;
  const active=document.activeElement;
  const focus=active&&el.contains(active)&&active.matches?.('[data-warnings-ack]');
  el.innerHTML=html;el._ewHtml=html;
  if(focus)el.querySelector('[data-warnings-ack]')?.focus({preventScroll:true});
}
