{
const VERSION = '1.0.0';
const KEY = 'invest-tracker.v1';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// ---------- storage ----------
function blank(){ return {v:1, assets:[], trades:[], manual:{}, last:{}, backupAt:null}; }
function load(){
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && Array.isArray(d.trades)) return Object.assign(blank(), d); } catch(e){}
  return blank();
}
let db = load();
function save(){ try { localStorage.setItem(KEY, JSON.stringify(db)); } catch(e){ toast('บันทึกไม่สำเร็จ: พื้นที่เก็บข้อมูลเต็ม'); } }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});

// ---------- helpers ----------
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const utcDay = ms => new Date(ms).toISOString().slice(0,10);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,7);
function dp(v){ const a = Math.abs(v); return a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 8; }
const fmtP = v => v == null || !isFinite(v) ? '–' : Number(v).toLocaleString('en-US',{minimumFractionDigits:dp(v) > 2 ? 2 : 2, maximumFractionDigits:dp(v)});
const fmtQ = v => v == null ? '–' : Number(v).toLocaleString('en-US',{maximumFractionDigits:8});
const fmtU = v => v == null || !isFinite(v) ? '–' : (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const fmtS = v => v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const pct = (a,b) => b ? (a/b*100) : null;
const fmtPct = v => v == null || !isFinite(v) ? '' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
const cls = v => v > 0 ? 'up' : v < 0 ? 'down' : 'dim';
const thDate = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y,m-1,d).toLocaleDateString('th-TH',{day:'numeric',month:'short',year:'2-digit'}); };
const typeName = t => t === 'crypto' ? 'คริปโต' : 'ETF';

function assetById(id){ return db.assets.find(a => a.id === id); }
function ensureAsset(type, sym){
  sym = sym.trim().toUpperCase().replace(/\s+/g,'');
  if (type === 'crypto') sym = sym.replace(/(USDT|USDC|FDUSD|BUSD)$/,'') || sym;
  const id = type + ':' + sym;
  let a = assetById(id);
  if (!a){ a = {id, type, sym}; db.assets.push(a); }
  return a;
}
const byDate = (a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.c||0) - (b.c||0);
const tradesOf = id => db.trades.filter(t => t.a === id).sort(byDate);
function lastPrice(id){ const m = db.manual[id], l = db.last[id]; if (m && (!l || m.at > l.at)) return m.p; return l ? l.p : null; }

function stats(id){
  let qty = 0, cost = 0, realized = 0, bought = 0;
  for (const t of tradesOf(id)){
    const fee = +t.fee || 0;
    if (t.side === 'buy'){ qty += t.qty; cost += t.price*t.qty + fee; bought += t.price*t.qty + fee; }
    else {
      const avg = qty > 0 ? cost/qty : 0;
      realized += t.price*t.qty - fee - avg*t.qty;
      cost -= avg*Math.min(t.qty, qty); qty -= t.qty;
      if (qty < 1e-10){ qty = Math.max(0, qty); if (qty === 0) cost = 0; }
    }
  }
  const avg = qty > 0 ? cost/qty : null;
  const last = lastPrice(id);
  const value = last != null ? qty*last : null;
  const unreal = value != null ? value - cost : null;
  return {qty, cost, avg, realized, last, value, unreal, bought};
}

// ---------- prices ----------
async function getJSON(url, ms = 9000){
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, {signal:c.signal, cache:'no-store'}); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
async function cryptoCandles(sym, iv){
  const pair = sym + 'USDT';
  for (const h of ['https://api.binance.com','https://data-api.binance.vision','https://api1.binance.com']){
    try {
      const k = await getJSON(`${h}/api/v3/klines?symbol=${pair}&interval=${iv}&limit=1000`);
      if (Array.isArray(k) && k.length) return {src:'Binance', r:k.map(x => ({time:utcDay(x[0]), open:+x[1], high:+x[2], low:+x[3], close:+x[4]}))};
    } catch(e){}
  }
  const j = await getJSON(`https://www.okx.com/api/v5/market/candles?instId=${sym}-USDT&bar=${iv === '1w' ? '1Wutc' : '1Dutc'}&limit=300`);
  if (!j.data || !j.data.length) throw new Error('no data');
  return {src:'OKX', r:j.data.slice().reverse().map(x => ({time:utcDay(+x[0]), open:+x[1], high:+x[2], low:+x[3], close:+x[4]}))};
}
function weekly(rows){
  const out = [];
  for (const r of rows){
    const d = new Date(r.time + 'T00:00:00Z'); const wd = (d.getUTCDay() + 6) % 7;
    const wk = utcDay(d.getTime() - wd*864e5);
    const o = out[out.length-1];
    if (o && o.time === wk){ o.high = Math.max(o.high, r.high); o.low = Math.min(o.low, r.low); o.close = r.close; }
    else out.push({time:wk, open:r.open, high:r.high, low:r.low, close:r.close});
  }
  return out;
}
async function etfCandles(sym, iv){
  let rows, src, upd;
  try {
    const j = await getJSON(`data/prices/${sym}.json?d=${today()}`);
    rows = j.d.map(x => ({time:x[0], open:x[1], high:x[2], low:x[3], close:x[4]})); src = 'ราคาปิดรายวัน'; upd = j.u;
  } catch(e){
    const y = 'https://query1.finance.yahoo.com/v8/finance/chart/' + sym + '?range=5y&interval=1d';
    const j = await getJSON('https://api.allorigins.win/raw?url=' + encodeURIComponent(y), 12000);
    const r = j.chart.result[0], q = r.indicators.quote[0], off = (r.meta.gmtoffset||0)*1000;
    rows = []; r.timestamp.forEach((t,i) => { if (q.close[i] != null) rows.push({time:utcDay(t*1000+off), open:q.open[i] ?? q.close[i], high:q.high[i] ?? q.close[i], low:q.low[i] ?? q.close[i], close:q.close[i]}); });
    src = 'Yahoo';
  }
  if (!rows.length) throw new Error('no data');
  return {src, upd, r: iv === '1w' ? weekly(rows) : rows};
}
async function getCandles(a, iv){
  const ck = 'it.c.' + a.id + '.' + iv;
  try {
    const res = a.type === 'crypto' ? await cryptoCandles(a.sym, iv) : await etfCandles(a.sym, iv);
    try { localStorage.setItem(ck, JSON.stringify({at:Date.now(), ...res})); } catch(e){}
    setLast(a.id, res.r[res.r.length-1].close);
    return {...res, live:true};
  } catch(e){
    try { const c = JSON.parse(localStorage.getItem(ck)); if (c) return {...c, live:false}; } catch(_){}
    return {r:[], live:false};
  }
}
function setLast(id, p){ db.last[id] = {p, at:Date.now()}; save(); }
async function refreshPrices(){
  const held = db.assets.filter(a => tradesOf(a.id).length);
  if (!held.length) return;
  $('#status').textContent = 'กำลังอัปเดตราคา…';
  await Promise.all(held.map(a => getCandles(a, '1d')));
  $('#status').textContent = 'ราคาล่าสุด ' + new Date().toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'});
  renderPort(); if (view === 'chart') renderAssetSide();
}

// ---------- views ----------
let view = 'port', cur = null, iv = '1w', lines = true;
function go(v){
  view = v;
  $$('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'port') renderPort();
  if (v === 'chart') renderChartView();
  if (v === 'log') renderLog();
  if (v === 'set') renderSet();
  window.scrollTo(0,0);
}
$$('nav button').forEach(b => b.onclick = () => go(b.dataset.v));

function heldAssets(){ return db.assets.filter(a => tradesOf(a.id).length).map(a => ({a, s:stats(a.id)})).sort((x,y) => (y.s.value ?? y.s.cost) - (x.s.value ?? x.s.cost)); }

function renderPort(){
  const rows = heldAssets();
  let val = 0, cost = 0, unr = 0, real = 0, missing = false;
  for (const {s} of rows){ cost += s.cost; real += s.realized; if (s.qty > 0){ if (s.value == null) missing = true; else { val += s.value; unr += s.unreal; } } }
  $('#tVal').textContent = rows.length ? fmtU(val) + (missing ? '*' : '') : '$0.00';
  $('#tChg').innerHTML = rows.length ? `<span class="${cls(unr)}">${fmtS(unr)} (${fmtPct(pct(unr, cost))})</span> <span class="dim">จากต้นทุน</span>` : '';
  $('#tCost').textContent = fmtU(cost);
  $('#tUnr').innerHTML = `<span class="${cls(unr)}">${fmtS(unr)}</span>`;
  $('#tReal').innerHTML = `<span class="${cls(real)}">${fmtS(real)}</span>`;
  $('#assetList').innerHTML = rows.length ? rows.map(({a,s}) => `
    <button class="card" data-id="${esc(a.id)}">
      <div class="sym">${esc(a.sym)}<span class="tag">${typeName(a.type)}</span></div>
      <div class="r num">${s.qty > 0 ? fmtU(s.value) : 'ขายหมดแล้ว'}</div>
      <div class="dim num" style="font-size:14px">${s.qty > 0 ? `${fmtQ(s.qty)} หน่วย` : `กำไรที่ขาย ${fmtS(s.realized)}`}</div>
      <div class="r num ${cls(s.qty > 0 ? s.unreal : s.realized)}" style="font-size:14px">${s.qty > 0 ? `${fmtS(s.unreal)} ${fmtPct(pct(s.unreal, s.cost))}` : ''}</div>
      <div class="dim num" style="font-size:13px;grid-column:1/-1">${s.qty > 0 ? `ทุนเฉลี่ย ${fmtP(s.avg)} · ` : ''}ราคาล่าสุด ${fmtP(s.last)}</div>
    </button>`).join('') + (missing ? '<p class="hint">* บางรายการยังไม่มีราคาล่าสุด แตะเพื่อตั้งราคาเอง</p>' : '')
    : `<div class="empty"><b>ยังไม่มีรายการ</b>กด “+ บันทึก” เพื่อจดการซื้อครั้งแรก เช่น BTC หรือ QQQI</div>`;
  $$('#assetList .card').forEach(c => c.onclick = () => { cur = c.dataset.id; go('chart'); });
}

function chipsHTML(list, sel){ return list.map(a => `<button class="chip ${a.id === sel ? 'on' : ''}" data-id="${esc(a.id)}">${esc(a.sym)}</button>`).join(''); }

let chart = null, series = null, drawSeq = 0;
async function renderChartView(){
  const list = heldAssets().map(x => x.a);
  if (!cur || !assetById(cur)) cur = list[0]?.id || db.assets[0]?.id || null;
  $('#assetChips').innerHTML = chipsHTML(list.length ? list : db.assets, cur);
  $$('#assetChips .chip').forEach(c => c.onclick = () => { cur = c.dataset.id; renderChartView(); });
  if (!cur){ showMsg('ยังไม่มีสินทรัพย์ กด “+ บันทึก” เพื่อเริ่ม'); $('#assetStats').innerHTML = ''; $('#assetTrades').innerHTML = ''; $('#chartNote').textContent = ''; return; }
  renderAssetSide();
  const a = assetById(cur), seq = ++drawSeq;
  showMsg('กำลังโหลดกราฟ…');
  const res = await getCandles(a, iv);
  if (seq !== drawSeq || view !== 'chart') return;
  if (!res.r.length){
    showMsg(a.type === 'etf' ? `ยังดึงราคา ${a.sym} ไม่ได้ ถ้าเป็น ETF ใหม่ ให้บอก Claude เพิ่มในรายการดึงราคา` : `ดึงราคา ${a.sym}/USDT ไม่ได้ ตรวจอินเทอร์เน็ตหรือชื่อเหรียญ`);
    $('#chartNote').textContent = ''; return;
  }
  hideMsg(); draw(a, res.r);
  const when = res.live ? '' : ' · ออฟไลน์ ใช้ข้อมูลที่เก็บไว้';
  $('#chartNote').textContent = `${a.type === 'crypto' ? a.sym + '/USDT' : a.sym} · ${res.src || ''}${res.upd ? ' · อัปเดต ' + res.upd.slice(0,10) : ''}${when}`;
  renderAssetSide();
}
function showMsg(t){ const m = $('#chartMsg'); m.textContent = t; m.style.display = 'grid'; if (chart){ chart.remove(); chart = null; } }
function hideMsg(){ $('#chartMsg').style.display = 'none'; }

function draw(a, candles){
  if (chart) chart.remove();
  const LW = window.LightweightCharts;
  chart = LW.createChart($('#chart'), {
    autoSize:true,
    layout:{background:{color:'#0b0f19'}, textColor:'#8a94a8', fontFamily:'IBM Plex Sans Thai, system-ui, sans-serif'},
    grid:{vertLines:{color:'#161c2b'}, horzLines:{color:'#161c2b'}},
    rightPriceScale:{borderColor:'#252d40'}, timeScale:{borderColor:'#252d40'},
    localization:{priceFormatter:p => fmtP(p)},
  });
  series = chart.addSeries(LW.CandlestickSeries, {upColor:'#26a69a', downColor:'#ef5350', borderVisible:false, wickUpColor:'#26a69a', wickDownColor:'#ef5350', priceLineVisible:false});
  series.setData(candles);
  const times = candles.map(c => c.time);
  const snap = d => { let lo = 0, hi = times.length - 1, ans = times[0]; while (lo <= hi){ const m = (lo+hi) >> 1; if (times[m] <= d){ ans = times[m]; lo = m+1; } else hi = m-1; } return ans; };
  const ts = tradesOf(a.id);
  const markers = ts.map(t => ({time:snap(t.date), position:t.side === 'buy' ? 'belowBar' : 'aboveBar', color:t.side === 'buy' ? '#26a69a' : '#ef5350', shape:t.side === 'buy' ? 'arrowUp' : 'arrowDown', text:(t.side === 'buy' ? 'ซื้อ' : 'ขาย') + (lines ? '' : ' ' + fmtP(t.price))}))
    .sort((x,y) => x.time < y.time ? -1 : x.time > y.time ? 1 : 0);
  LW.createSeriesMarkers(series, markers);
  if (lines) ts.forEach(t => series.createPriceLine({price:t.price, color:t.side === 'buy' ? 'rgba(38,166,154,.85)' : 'rgba(239,83,80,.85)', lineWidth:1, lineStyle:2, axisLabelVisible:true, title:''}));
  const s = stats(a.id);
  if (s.avg) series.createPriceLine({price:s.avg, color:'#f5a623', lineWidth:2, lineStyle:0, axisLabelVisible:true, title:'ทุนเฉลี่ย'});
  const n = candles.length, show = iv === '1w' ? 120 : 180;
  chart.timeScale().setVisibleLogicalRange({from:Math.max(0, n - show), to:n + 3});
}

function tradeRow(t, withSym){
  const a = assetById(t.a);
  return `<button class="tr" data-t="${esc(t.id)}">
    <span class="badge ${t.side}">${t.side === 'buy' ? 'ซื้อ' : 'ขาย'}</span>
    <span><span class="num">${withSym ? esc(a?.sym) + ' · ' : ''}${fmtQ(t.qty)} @ ${fmtP(t.price)}</span><div class="sub">${thDate(t.date)}${t.note ? ' · ' + esc(t.note) : ''}</div></span>
    <span class="num r">${fmtU(t.price*t.qty)}</span></button>`;
}
function bindRows(sel){ $$(sel + ' .tr').forEach(r => r.onclick = () => openForm({edit:r.dataset.t})); }

function renderAssetSide(){
  const a = assetById(cur); if (!a) return;
  const s = stats(a.id);
  const cells = [
    ['ถืออยู่', fmtQ(s.qty) + ' หน่วย'], ['ทุนเฉลี่ย', fmtP(s.avg)],
    ['ราคาล่าสุด', fmtP(s.last)], ['มูลค่า', fmtU(s.value)],
    ['ต้นทุนรวม', fmtU(s.cost)], ['กำไรยังไม่ขาย', `<span class="${cls(s.unreal)}">${fmtS(s.unreal)} ${fmtPct(pct(s.unreal, s.cost))}</span>`],
    ['กำไรที่ขายแล้ว', `<span class="${cls(s.realized)}">${fmtS(s.realized)}</span>`], ['ซื้อรวมทั้งหมด', fmtU(s.bought)],
  ];
  $('#assetStats').innerHTML = cells.map(([k,v]) => `<div><span>${k}</span><span class="num">${v}</span></div>`).join('');
  const ts = tradesOf(a.id).reverse();
  $('#assetTrades').innerHTML = ts.length ? ts.map(t => tradeRow(t, false)).join('') : '<p class="dim">ยังไม่มีรายการ</p>';
  bindRows('#assetTrades');
}
$('#ivSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; iv = b.dataset.iv; $$('#ivSeg button').forEach(x => x.classList.toggle('on', x === b)); renderChartView(); };
$('#lineSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; lines = b.dataset.l === '1'; $$('#lineSeg button').forEach(x => x.classList.toggle('on', x === b)); renderChartView(); };
$('#qBuy').onclick = () => openForm({side:'buy', asset:cur});
$('#qSell').onclick = () => openForm({side:'sell', asset:cur});
$('#manualBtn').onclick = async () => {
  const a = assetById(cur); if (!a) return;
  const v = await ask(`ตั้งราคาปัจจุบันของ ${a.sym}`, 'ใช้เมื่อดึงราคาอัตโนมัติไม่ได้ ราคานี้จะถูกแทนที่เมื่อดึงราคาได้อีกครั้ง', lastPrice(a.id) ?? '');
  if (v == null || v === '' || !(+v > 0)) return;
  db.manual[a.id] = {p:+v, at:Date.now()}; save(); renderAssetSide(); toast('ตั้งราคาแล้ว');
};
$('#delAssetBtn').onclick = async () => {
  const a = assetById(cur); if (!a) return;
  const n = tradesOf(a.id).length;
  if (!await ask(`ลบ ${a.sym}?`, `รายการทั้งหมด ${n} รายการของ ${a.sym} จะถูกลบ`)) return;
  const snapshot = JSON.stringify(db);
  db.trades = db.trades.filter(t => t.a !== a.id); db.assets = db.assets.filter(x => x.id !== a.id); save(); cur = null;
  toast(`ลบ ${a.sym} แล้ว`, 'เลิกทำ', () => { db = JSON.parse(snapshot); save(); cur = a.id; go('chart'); });
  go('port');
};

let logFilter = 'all';
function renderLog(){
  const list = db.assets.filter(a => tradesOf(a.id).length);
  $('#logChips').innerHTML = `<button class="chip ${logFilter === 'all' ? 'on' : ''}" data-id="all">ทั้งหมด</button>` + chipsHTML(list, logFilter);
  $$('#logChips .chip').forEach(c => c.onclick = () => { logFilter = c.dataset.id; renderLog(); });
  const ts = db.trades.filter(t => logFilter === 'all' || t.a === logFilter).sort(byDate).reverse();
  $('#logList').innerHTML = ts.length ? ts.map(t => tradeRow(t, true)).join('') : '<div class="empty"><b>ยังไม่มีรายการ</b>กด “+ บันทึก” เพื่อเริ่ม</div>';
  bindRows('#logList');
}

// ---------- trade form ----------
let fSide = 'buy', editing = null;
function setSide(s){ fSide = s; $$('#sideSeg button').forEach(b => b.classList.toggle('on', b.dataset.s === s)); $('#fSave').className = 'btn ' + (s === 'buy' ? 'buy' : 'sell'); }
$('#sideSeg').onclick = e => { const b = e.target.closest('button'); if (b) setSide(b.dataset.s); };
function openForm({side = 'buy', asset = null, edit = null} = {}){
  editing = edit ? db.trades.find(t => t.id === edit) : null;
  $('#symList').innerHTML = db.assets.map(a => `<option value="${esc(a.sym)}">`).join('');
  const t = editing;
  const a = assetById(t ? t.a : asset) || null;
  setSide(t ? t.side : side);
  $('#formTitle').textContent = t ? 'แก้ไขรายการ' : 'บันทึกรายการ';
  $('#fType').value = a ? a.type : (db.assets[db.assets.length-1]?.type || 'crypto');
  $('#fSym').value = a ? a.sym : '';
  $('#fDate').value = t ? t.date : today();
  $('#fPrice').value = t ? t.price : '';
  $('#fQty').value = t ? t.qty : '';
  $('#fAmt').value = '';
  $('#fFee').value = t && t.fee ? t.fee : '';
  $('#fNote').value = t ? t.note || '' : '';
  $('#fDel').hidden = !t;
  updLast(); calc();
  $('#tradeSheet').classList.add('on');
  if (!a) setTimeout(() => $('#fSym').focus(), 50);
}
function closeForm(){ $('#tradeSheet').classList.remove('on'); }
function formAssetId(){ const s = $('#fSym').value.trim().toUpperCase(); return s ? $('#fType').value + ':' + s.replace(/(USDT|USDC|FDUSD|BUSD)$/,'') : null; }
function updLast(){
  const id = formAssetId(), p = id ? lastPrice(id) : null;
  const b = $('#useLast'); b.textContent = p != null ? `ใช้ราคาล่าสุด ${fmtP(p)}` : ''; b.onclick = () => { $('#fPrice').value = p; calc(); };
}
function calc(){
  const p = +$('#fPrice').value, q = +$('#fQty').value, m = +$('#fAmt').value, f = +$('#fFee').value || 0;
  let txt = '';
  if (p > 0 && q > 0) txt = `ยอดเงิน ${fmtU(p*q)}${f ? ` + ค่าธรรมเนียม ${fmtU(f)}` : ''}`;
  else if (p > 0 && m > 0) txt = `ได้ประมาณ ${fmtQ(m/p)} หน่วย`;
  const id = formAssetId();
  if (fSide === 'sell' && id && assetById(id)){ const s = stats(id); txt += (txt ? ' · ' : '') + `ถืออยู่ ${fmtQ(s.qty)} หน่วย`; }
  $('#fCalc').textContent = txt;
}
['#fPrice','#fQty','#fAmt','#fFee'].forEach(s => $(s).addEventListener('input', calc));
$('#fSym').addEventListener('input', () => {
  const s = $('#fSym').value.trim().toUpperCase(), hit = db.assets.find(a => a.sym === s);
  if (hit) $('#fType').value = hit.type;
  updLast(); calc();
});
$('#fType').onchange = () => { updLast(); calc(); };
$('#fCancel').onclick = closeForm;
$('#tradeSheet').onclick = e => { if (e.target.id === 'tradeSheet') closeForm(); };
$('#tradeForm').onsubmit = e => {
  e.preventDefault();
  const price = +$('#fPrice').value; let qty = +$('#fQty').value; const amt = +$('#fAmt').value;
  if (!(qty > 0) && amt > 0 && price > 0) qty = amt/price;
  if (!(price > 0) || !(qty > 0)){ toast('กรอกราคาและจำนวนหน่วย (หรือยอดเงิน)'); return; }
  const a = ensureAsset($('#fType').value, $('#fSym').value);
  const rec = {a:a.id, side:fSide, date:$('#fDate').value || today(), price, qty, fee:+$('#fFee').value || 0, note:$('#fNote').value.trim()};
  if (editing) Object.assign(editing, rec);
  else db.trades.push({id:uid(), c:Date.now(), ...rec});
  save(); closeForm(); cur = a.id;
  toast(editing ? 'แก้ไขแล้ว' : `บันทึก${fSide === 'buy' ? 'ซื้อ' : 'ขาย'} ${a.sym} แล้ว`);
  if (!db.last[a.id]) getCandles(a, '1d').then(() => { if (view === 'port') renderPort(); });
  go(view === 'port' ? 'port' : view);
};
$('#fDel').onclick = () => {
  if (!editing) return;
  const t = editing, i = db.trades.indexOf(t);
  db.trades.splice(i, 1); save(); closeForm();
  toast('ลบรายการแล้ว', 'เลิกทำ', () => { db.trades.splice(i, 0, t); save(); go(view); });
  go(view);
};
$('#fab').onclick = () => openForm({asset: view === 'chart' ? cur : null});

// ---------- dialogs ----------
function ask(title, body, val){
  return new Promise(res => {
    $('#askT').textContent = title; $('#askP').textContent = body || '';
    const inp = $('#askIn'); inp.hidden = val === undefined; if (val !== undefined) inp.value = val;
    $('#askSheet').classList.add('on'); if (!inp.hidden) setTimeout(() => inp.focus(), 50);
    const done = v => { $('#askSheet').classList.remove('on'); res(v); };
    $('#askYes').onclick = () => done(val === undefined ? true : inp.value);
    $('#askNo').onclick = () => done(val === undefined ? false : null);
  });
}
let toastTimer;
function toast(msg, act, fn){
  $('#toastT').textContent = msg; const b = $('#toastB'); b.textContent = act || ''; b.hidden = !act;
  b.onclick = () => { $('#toast').classList.remove('on'); fn && fn(); };
  $('#toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('on'), act ? 6000 : 2500);
}

// ---------- backup ----------
const backupText = () => JSON.stringify({app:'invest-tracker', v:1, exported:new Date().toISOString(), assets:db.assets, trades:db.trades, manual:db.manual}, null, 1);
const backupName = () => `invest-backup-${today()}.json`;
function markBackup(){ db.backupAt = Date.now(); save(); renderSet(); }
$('#expBtn').onclick = () => {
  const blob = new Blob([backupText()], {type:'application/json'});
  const u = URL.createObjectURL(blob), l = document.createElement('a');
  l.href = u; l.download = backupName(); document.body.appendChild(l); l.click(); l.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000); markBackup(); toast('บันทึกไฟล์ลงโฟลเดอร์ Downloads แล้ว');
};
$('#shareBtn').onclick = async () => {
  try {
    const f = new File([backupText()], backupName(), {type:'application/json'});
    if (navigator.canShare && navigator.canShare({files:[f]})){ await navigator.share({files:[f], title:'สำรองข้อมูลจดพอร์ต'}); markBackup(); }
    else toast('เครื่องนี้แชร์ไฟล์ไม่ได้ ใช้ “บันทึกไฟล์สำรอง” แทน');
  } catch(e){ if (e.name !== 'AbortError') toast('แชร์ไม่สำเร็จ'); }
};
$('#copyBtn').onclick = async () => {
  try { await navigator.clipboard.writeText(backupText()); markBackup(); toast('คัดลอกแล้ว วางเก็บใน LINE หรือโน้ตได้'); }
  catch(e){ toast('คัดลอกไม่สำเร็จ'); }
};
async function importText(txt){
  let d; try { d = JSON.parse(txt); } catch(e){ toast('ไฟล์ไม่ถูกต้อง'); return; }
  if (!d || !Array.isArray(d.trades) || !Array.isArray(d.assets)){ toast('ไม่ใช่ไฟล์สำรองของแอพนี้'); return; }
  const ok = d.trades.every(t => t && typeof t.a === 'string' && (t.side === 'buy' || t.side === 'sell') && isFinite(t.price) && isFinite(t.qty) && /^\d{4}-\d\d-\d\d$/.test(t.date));
  if (!ok){ toast('ข้อมูลในไฟล์ไม่สมบูรณ์'); return; }
  if (!await ask('นำเข้าข้อมูล?', `ไฟล์มี ${d.assets.length} สินทรัพย์ ${d.trades.length} รายการ ข้อมูลเดิม ${db.trades.length} รายการในเครื่องนี้จะถูกแทนที่`)) return;
  const old = JSON.stringify(db);
  db = Object.assign(blank(), {assets:d.assets.map(a => ({id:String(a.id), type:a.type === 'etf' ? 'etf' : 'crypto', sym:String(a.sym)})), trades:d.trades.map(t => ({id:String(t.id || uid()), c:+t.c || 0, a:t.a, side:t.side, date:t.date, price:+t.price, qty:+t.qty, fee:+t.fee || 0, note:String(t.note || '')})), manual:d.manual || {}});
  save(); toast('นำเข้าแล้ว', 'เลิกทำ', () => { db = JSON.parse(old); save(); go('port'); });
  go('port'); refreshPrices();
}
$('#impFile').onchange = async e => { const f = e.target.files[0]; if (f) await importText(await f.text()); e.target.value = ''; };
$('#impTextBtn').onclick = () => importText($('#impText').value);
$('#wipeBtn').onclick = async () => {
  if (!await ask('ล้างข้อมูลทั้งหมด?', `รายการ ${db.trades.length} รายการจะถูกลบจากเครื่องนี้`)) return;
  const old = JSON.stringify(db); db = blank(); save();
  toast('ล้างข้อมูลแล้ว', 'เลิกทำ', () => { db = JSON.parse(old); save(); go('set'); });
};
async function renderSet(){
  $('#ver').textContent = 'เวอร์ชัน ' + VERSION;
  const b = db.backupAt ? new Date(db.backupAt).toLocaleDateString('th-TH',{day:'numeric',month:'short',year:'numeric'}) : 'ยังไม่เคย';
  $('#bkInfo').textContent = `ข้อมูลเก็บอยู่ในมือถือเครื่องนี้เท่านั้น สำรองเป็นไฟล์ไว้ใน Google Drive หรือส่งเข้า LINE ตัวเอง เวลาเปลี่ยนเครื่องให้นำเข้าไฟล์นี้ · สำรองล่าสุด: ${b}`;
  try { const j = await getJSON('data/tickers.json?d=' + today(), 5000); $('#tickList').textContent = j.join(', '); } catch(e){ $('#tickList').textContent = 'QQQI, JEPQ, SCHX และอื่นๆ'; }
}

// ---------- start ----------
go('port');
refreshPrices();
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshPrices(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(()=>{});
}
