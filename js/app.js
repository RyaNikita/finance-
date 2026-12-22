import * as st from './store.js';
import { S, save, uid } from './store.js';
import { parseCSV, analyze, doImport } from './saldo.js';
import * as mono from './mono.js';

const $ = (q, el = document) => el.querySelector(q);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SYM = { UAH: '₴', USD: '$', EUR: '€' };
const nf = (n, d = 0) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString('uk-UA', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/,/g, ',');
const num = n => nf(Math.abs(n) < 100 && n % 1 ? n : Math.round(n), Math.abs(n) < 100 && n % 1 ? 2 : 0);
const m$ = s => `<span class="money">${s}</span>`;
function money(amt, cur = 'UAH', sign = false) {
  const s = sign ? (amt > 0 ? '+' : amt < 0 ? '−' : '') : (amt < 0 ? '−' : '');
  const v = num(Math.abs(amt));
  return m$(cur === 'UAH' ? `${s}${v} ₴` : `${s}${SYM[cur] || cur}${v}`);
}
const short = v => v >= 1e6 ? nf(v / 1e6, 2) + ' млн' : v >= 1e3 ? Math.round(v / 1e3) + ' тис' : Math.round(v) + '';
const MON = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];
const MON_G = ['січ', 'лют', 'бер', 'квіт', 'трав', 'черв', 'лип', 'серп', 'вер', 'жовт', 'лист', 'груд'];
const dshort = iso => { const d = new Date(iso); return `${d.getDate()} ${MON_G[d.getMonth()]}`; };
const GROUP = { bank: 'банк', cash: 'готівка', asset: 'актив' };
const blobs = `<div class="blobs"><div class="blob" style="width:300px;height:240px;background:#c9c79a;left:-60px;top:-60px"></div><div class="blob" style="width:300px;height:260px;background:#ff5a3c;right:-110px;top:60px;opacity:.8"></div><div class="blob" style="width:220px;height:200px;background:#ffae5c;left:-60px;top:200px;opacity:.7"></div></div>`;
const blobsSoft = `<div class="blobs"><div class="blob" style="width:260px;height:200px;background:#ffae5c;right:-80px;top:-40px;opacity:.7"></div><div class="blob" style="width:240px;height:200px;background:#c9c79a;left:-90px;top:20px;opacity:.8"></div></div>`;

function toast(msg, ms = 2600) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

// ---------- шторка ----------
const sheet = $('#sheet');
function openSheet(html, mount) {
  $('.pan', sheet).innerHTML = html; sheet.classList.add('open');
  mount?.($('.pan', sheet));
  setTimeout(() => $('.pan input.autof', sheet)?.focus(), 50);
}
function closeSheet() { sheet.classList.remove('open'); }
$('.bg', sheet).addEventListener('click', closeSheet);
(() => { // свайп униз закриває шторку
  const pan = $('.pan', sheet); let y0 = null, dy = 0;
  pan.addEventListener('touchstart', e => { y0 = pan.scrollTop <= 0 && !e.target.closest('input,select,textarea') ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  pan.addEventListener('touchmove', e => { if (y0 === null) return; dy = e.touches[0].clientY - y0; if (dy > 0) { e.preventDefault(); pan.style.transition = 'none'; pan.style.transform = `translateY(${dy}px)`; } }, { passive: false });
  pan.addEventListener('touchend', () => { if (y0 === null) return; y0 = null; pan.style.transition = 'transform .2s ease'; if (dy > 90) { pan.style.transform = 'translateY(100%)'; setTimeout(() => { closeSheet(); pan.style.transform = ''; }, 180); } else pan.style.transform = ''; });
})();
const field = (label, input) => `<label class="f"><span>${label}</span>${input}</label>`;
const accOptions = (sel, filter = () => true) => S.accounts.filter(a => !a.archived && filter(a)).map(a => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)} · ${SYM[a.currency]}</option>`).join('');
const parseNum = v => parseFloat(String(v).replace(/\s/g, '').replace(',', '.')) || 0;

// ---------- навігація ----------
let catsAll = false, opsAll = false;
let route = 'home', arg = null, monthOff = 0, monthView = 'fact', subsView = 'when', showArchived = false, selOp = null;
function go() {
  const h = location.hash.slice(1) || 'home';
  [route, arg] = h.split('/');
  render();
}
window.addEventListener('hashchange', () => { selOp = null; closeSheet(); go(); window.scrollTo(0, 0); });

// ---------- свайпи між вкладками ----------
const ORDER = ['home', 'month', 'accounts', 'subs', 'more'];
const PARENT = { acc: 'accounts', goals: 'more', import: 'more', mono: 'more', settings: 'more' };
let enterDir = 0;
(() => {
  let x0, y0, t0, dx = 0, mode = null;
  const blocked = t => sheet.classList.contains('open') || document.body.classList.contains('locked') ||
    t.closest('input,select,textarea,[data-noswipe]');
  const set = (x, anim) => { app.style.transition = anim ? 'transform .22s ease, opacity .22s ease' : 'none'; app.style.transform = x ? `translateX(${x}px)` : ''; };
  const target = d => { // d=+1 вліво (далі), -1 вправо (назад)
    if (PARENT[route]) return d < 0 ? PARENT[route] : null;
    const i = ORDER.indexOf(route); const j = i + d;
    return i < 0 || j < 0 || j >= ORDER.length ? null : ORDER[j];
  };
  app.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || blocked(e.target)) { mode = 'off'; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); dx = 0; mode = null;
  }, { passive: true });
  app.addEventListener('touchmove', e => {
    if (mode === 'off' || mode === 'v') return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!mode) { if (Math.abs(mx) < 10 && Math.abs(my) < 10) return; mode = Math.abs(mx) > Math.abs(my) * 1.3 ? 'h' : 'v'; if (mode === 'v') return; }
    e.preventDefault();
    dx = mx; const ok = target(dx < 0 ? 1 : -1);
    set(ok ? dx : dx * 0.18, false); // «упор» на краях
  }, { passive: false });
  app.addEventListener('touchend', () => {
    if (mode !== 'h') { mode = null; return; }
    mode = null;
    const d = dx < 0 ? 1 : -1, to = target(d), fast = Math.abs(dx) / (Date.now() - t0) > 0.5;
    if (to && (Math.abs(dx) > 80 || (fast && Math.abs(dx) > 30))) {
      app.style.opacity = '0'; set(-d * innerWidth * 0.5, true);
      setTimeout(() => { enterDir = d; location.hash = '#' + to; }, 180);
    } else set(0, true);
  });
})();
function slideIn() {
  if (!enterDir) { app.style.transform = ''; app.style.opacity = ''; return; }
  const d = enterDir; enterDir = 0;
  app.style.transition = 'none'; app.style.transform = `translateX(${d * innerWidth * 0.35}px)`; app.style.opacity = '0';
  requestAnimationFrame(() => requestAnimationFrame(() => { app.style.transition = 'transform .25s ease, opacity .25s ease'; app.style.transform = ''; app.style.opacity = ''; }));
}
const TAB = { home: 'home', month: 'month', accounts: 'accounts', acc: 'accounts', more: 'more', goals: 'more', subs: 'subs', import: 'more', mono: 'more', settings: 'more' };

function render() {
  document.body.classList.toggle('orange', route === 'accounts');
  document.body.classList.toggle('hide', !!S.settings.hide);
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.t === TAB[route]));
  const fn = { home, month, accounts, acc, more, goals, subs, import: importScr, mono: monoScr, settings }[route] || home;
  app.innerHTML = fn();
  bind[route]?.();
  slideIn();
}

// ---------- ГОЛОВНА ----------
function home() {
  if (!S.accounts.length) return blobs + `<div class="top"><span>капітал</span></div>
    <div class="big" style="margin-top:28px">0<span class="cur"> ₴</span></div>
    <div class="box" style="margin-top:30px"><div class="b" style="font-size:20px">Почнімо</div>
    <div class="t" style="margin-top:6px">Перенеси історію з Saldo або додай рахунки вручну.</div>
    <a class="btn dark" href="#import" style="margin-top:14px;text-decoration:none">Імпорт з Saldo</a>
    <button class="btn line" id="addAcc" style="margin-top:8px">Додати рахунок</button></div>`;
  const cur = S.settings.disp || 'UAH';
  const capU = st.capitalUAH();
  const cap = capU / st.rate(cur);
  const others = ['UAH', 'USD', 'EUR'].filter(c => c !== cur).map(c => money(capU / st.rate(c), c)).join(' · ');
  const yrs = st.yearly().slice(-4).map(y => ({ ...y, cap: y.cap / st.rate(cur) }));
  const mx = Math.max(...yrs.map(y => y.cap), 1);
  const bars = yrs.map((y, i) => {
    const h = Math.max(y.cap, 0) / mx * 190 + 24, last = i === yrs.length - 1;
    const prev = i ? yrs[i - 1].cap : null;
    const g = prev > 0 ? Math.round((y.cap / prev - 1) * 100) : null;
    return `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%">
      <div class="money" style="font-size:${last ? 15 : 13}px;font-weight:700;letter-spacing:-.6px;margin-bottom:6px">${short(y.cap)}${cur === 'UAH' ? '' : ' ' + SYM[cur]}</div>
      <div style="height:${h}px;border-radius:18px;background:${last ? 'var(--acc)' : 'var(--ink)'};display:flex;align-items:flex-end;padding:10px;color:#fff;font-size:12px">${g !== null ? (g >= 0 ? '+' : '') + g + '%' : ''}</div>
      <div class="t" style="margin-top:6px">${y.year}</div></div>`;
  }).join('');
  const split = st.currencySplit().map((r, i) => `<div class="li" style="padding:9px 0"><span style="font-size:${i ? 26 : 34}px;font-weight:${i ? 600 : 800};letter-spacing:-1.5px;width:100px">${Math.round(r.pct * 100)}%</span><span class="sm" style="flex:1">${esc(r.names.slice(0, 3).join(', ').toLowerCase())}${r.names.length > 3 ? '…' : ''}</span><span>${SYM[r.cur]}</span></div>`).join('');
  return blobs + `<div class="top"><span>капітал</span><span>курс нбу · ${esc(S.rates.date || '—')}</span></div>
  <div class="big" id="capTap" style="margin-top:26px;cursor:pointer;-webkit-tap-highlight-color:transparent">${m$(num(cap))}<span class="cur"> ${SYM[cur]}</span></div>
  <div class="row" style="margin-top:14px"><div style="display:flex;gap:6px">${['UAH', 'USD', 'EUR'].map(c => `<button class="pill ${c === cur ? 'on' : ''}" data-cur="${c}">${SYM[c]}</button>`).join('')}</div><span style="font-size:15px">${others}</span></div>
  <div style="display:flex;align-items:flex-end;gap:8px;height:250px;margin-top:26px">${bars}</div>
  <div style="border-top:1px solid var(--line);margin-top:14px"></div>${split}${homeCards()}`;
}

function homeCards() {
  const p = st.monthPeriod(0), m = st.monthStats(p), items = planItems(p);
  const plan = items.reduce((t, x) => t + x.amount, 0), fact = items.reduce((t, x) => t + Math.min(x.fact, x.amount * 3), 0);
  const pp = plan ? Math.round(fact / plan * 100) : 0;
  const A = `<a href="#month" class="box" style="display:block;margin-top:18px;text-decoration:none;color:inherit;padding:14px 16px;border-radius:20px;background:var(--card)"><div class="row"><span style="font-weight:700">цей місяць <span class="t">з ${dshort(p.start)}</span></span><span class="t">›</span></div>
    <div class="row" style="margin-top:8px;align-items:baseline"><span class="t">${m.main ? 'баланс на основних' : 'витрати'}</span><b style="font-size:24px;letter-spacing:-1px">${money(m.main ? m.rest : -m.spent)}</b></div>
    <div style="height:8px;border-radius:4px;background:#0001;margin-top:10px;overflow:hidden"><div style="width:${Math.min(pp, 100)}%;height:100%;background:${pp > 100 ? 'var(--acc)' : 'var(--ink)'}"></div></div>
    <div class="row t" style="margin-top:4px"><span>витрачено з плану ${pp}%</span><span>відклав ${money(Math.max(0, m.saved))}</span></div></a>`;
  const n = st.activeSubs().map(s => ({ s, d: st.nextCharge(s) })).filter(x => x.d).sort((a, b) => a.d - b.d)[0];
  let B = '';
  if (n) { const du = st.daysUntil(n.d); const w = du === 0 ? 'сьогодні' : du === 1 ? 'завтра' : `через ${du} дн`;
    B = `<a href="#subs" style="display:flex;align-items:center;gap:12px;margin-top:8px;text-decoration:none;padding:14px 16px;border-radius:20px;background:var(--ink);color:var(--bg)"><i style="width:12px;height:12px;border-radius:50%;background:${du <= 1 ? 'var(--acc)' : 'var(--bg)'};flex:none"></i><span style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"><b>${w}</b> · ${esc(n.s.name)}</span><b>${money(n.s.amount, n.s.currency)}</b><span style="opacity:.5">›</span></a>`; }
  return A + B;
}

// ---------- МІСЯЦЬ ----------
function month() {
  const p = st.monthPeriod(monthOff);
  const d = new Date(p.start);
  const name = MON[(p.bySalary && d.getDate() > 20) ? (d.getMonth() + 1) % 12 : d.getMonth()];
  const prevName = MON[(d.getMonth() + 11) % 12];
  const head = `${blobsSoft}<div class="top"><button id="mPrev">${p.hasPrev ? '‹ ' + prevName : ''}</button><button class="pill" id="mSet" style="font-size:12px;padding:4px 10px">${p.bySalary ? 'з ' + dshort(p.start) : 'з 1 числа'} ▾</button></div>
  <div class="H">${name}</div>
  <div class="seg"><button data-v="fact" class="${monthView === 'fact' ? 'on' : ''}">факт</button><button data-v="plan" class="${monthView === 'plan' ? 'on' : ''}">план</button></div>
  ${p.hasNext ? '<div class="top" style="margin-top:8px"><span></span><button id="mNext">наступний ›</button></div>' : ''}`;
  return head + (monthView === 'plan' ? planView(p) : factView(p));
}
function planItems(p) {
  const subsM = st.activeSubs().reduce((s, x) => s + st.subMonthlyUAH(x), 0);
  return [...S.budget.map(b => ({ ...b, fact: st.budgetFact(b, p) })), { id: 'subs', name: 'Підписки', amount: subsM, auto: true, fact: st.subsFact(p) }];
}
function factView(p) {
  const m = st.monthStats(p);
  const items = planItems(p);
  const plan = items.reduce((s, x) => s + x.amount, 0), fact = items.reduce((s, x) => s + Math.min(x.fact, x.amount * 3), 0);
  const days = p.end ? null : Math.round((new Date(st.today()) - new Date(p.start)) / 864e5) + 1;
  const rows = items.map(x => {
    const over = x.fact > x.amount + 0.5, w = Math.min(x.fact / (x.amount || 1), 1.3) / 1.3 * 100;
    return `<button class="pitem" data-id="${x.id}" style="display:block;width:100%;text-align:left;padding:8px 0;border-bottom:1px solid var(--line)"><div class="row"><span style="font-size:15px">${esc(x.name)}${x.paid?.[p.start] ? ' <span class="t">✓ оплачено</span>' : ''}</span><span class="sm"><b class="money" style="color:${over ? 'var(--acc)' : 'inherit'}">${num(x.fact)}</b><span class="t money"> / ~${num(x.amount)}</span></span></div>
      <div class="bar" style="margin-top:6px"><i style="width:${w}%;background:${over ? 'var(--acc)' : 'var(--ink)'}"></i><b style="left:${100 / 1.3}%"></b></div></button>`;
  }).join('');
  const sp = m.inc > 0 ? Math.min(m.spent / m.inc, 1) : 0;
  const cats = catsAll ? m.cats : m.cats.slice(0, 5), cmx = m.cats[0]?.[1] || 1;
  return `<div style="margin-top:14px">
    <div class="li" style="padding:6px 0"><span>надходження</span><span style="font-size:30px;font-weight:800;letter-spacing:-1.5px">${money(m.inc, 'UAH', true)}</span></div>
    <div class="li" style="padding:6px 0"><span>витрати</span><span style="font-size:30px;font-weight:800;letter-spacing:-1.5px">${money(-m.spent, 'UAH', true)}</span></div>
    <div class="li" style="padding:6px 0;border:0"><span>відклав</span><span style="font-size:30px;font-weight:800;letter-spacing:-1.5px;color:var(--acc)">${money(Math.max(0, m.saved))}</span></div>
    ${m.saved < -0.5 ? `<div class="li" style="padding:6px 0;border-top:1px solid var(--line)"><span>взяв із заощаджень</span><span style="font-size:30px;font-weight:800;letter-spacing:-1.5px">${money(-m.saved)}</span></div>` : ''}
    ${m.main ? `<div class="li" style="padding:6px 0;border-top:1px solid var(--line)"><span>${p.end ? 'баланс на кінець' : 'баланс'}<br><span class="t">залишок з минулого місяця: ${money(m.startBal)}</span></span><span style="font-size:30px;font-weight:800;letter-spacing:-1.5px">${money(m.rest)}</span></div>` : '<button class="btn dark" id="pickMain" style="margin-top:10px">Обрати основні картки</button><div class="t" style="margin-top:6px">Місяць рахуватиметься тільки по них.</div>'}</div>
    <div style="display:flex;height:14px;border-radius:7px;overflow:hidden;margin-top:6px;background:var(--card)"><div style="width:${sp * 100}%;background:var(--ink)"></div><div style="width:${m.inc > 0 ? Math.min(m.saved / m.inc, 1 - sp) * 100 : 0}%;background:var(--acc)"></div></div>
    <div class="row t" style="margin-top:4px"><span>витрати ${m.inc >= 1000 ? Math.round(sp * 100) + '%' : '—'}</span><span id="fx"></span><span>відкладено ${m.inc >= 1000 ? Math.min(100, Math.max(0, Math.round(m.saved / m.inc * 100))) + '%' : '—'}</span></div>
    <div class="row" style="margin-top:22px"><span class="lbl" style="margin:0">План</span><span class="t">${days ? 'день ' + days : dshort(p.start) + ' – ' + dshort(p.end)}</span></div>
    <div class="row" style="margin-top:8px;align-items:baseline"><span>витрачено з плану</span><span style="font-size:30px;font-weight:900;letter-spacing:-1px">${plan ? Math.round(fact / plan * 100) : 0}%</span></div>
    <div style="height:14px;border-radius:7px;overflow:hidden;margin-top:4px;background:var(--card)"><div style="height:100%;width:${plan ? Math.min(fact / plan, 1) * 100 : 0}%;background:var(--ink)"></div></div>
    <div style="margin-top:6px">${rows}</div>
    <div class="t" style="margin-top:6px">риска = план · помаранчевий = перевищено · тапни статтю, щоб відмітити «оплачено»</div>
    <div class="row" style="margin-top:22px"><span class="lbl" style="margin:0">Куди пішло</span>${S.settings.mono.token ? '<span class="chip">з mono ⟳</span>' : ''}</div>
    <div style="margin-top:4px">${cats.length ? cats.map(([n, v], i) => `<div class="li" style="padding:7px 0"><span style="width:130px;font-size:14px">${esc(n)}</span><div style="flex:1;height:10px"><div style="width:${v / cmx * 100}%;height:100%;border-radius:5px;background:${i ? 'var(--ink)' : 'var(--acc)'}"></div></div><span class="money" style="font-size:14px;font-weight:700;width:70px;text-align:right">${num(v)}</span></div>`).join('') : '<div class="empty">Витрат за цей період ще немає</div>'}</div>${m.cats.length > 5 ? `<button class="t" id="catsAll" style="margin-top:8px;font-size:13px">${catsAll ? 'згорнути ↑' : 'показати всі ' + m.cats.length + ' ↓'}</button>` : ''}${opsList(m)}`;
}
const KIND = { spent: '', inc: 'дохід', saved: 'заощадження', internal: 'між картками', incSaved: 'дохід → відклав' };
function opsList(m) {
  if (!m.ops?.length) return '';
  let last = '';
  const shown = opsAll ? m.ops : m.ops.slice(0, 5);
  return `<div class="row" style="margin-top:22px"><span class="lbl" style="margin:0">Операції</span><span class="t">${m.ops.length}</span></div><div style="margin-top:4px">` + shown.map(o => {
    const day = o.date !== last ? `<div class="t" style="margin-top:12px">${dshort(o.date)}</div>` : ''; last = o.date;
    const label = o.kind === 'spent' ? (o.type === 'expense' ? o.cat || 'Витрата' : 'Переказ') : KIND[o.kind];
    return day + `<div class="li" style="padding:7px 0;${o.kind === 'internal' ? 'opacity:.45' : ''}"><span style="flex:1;font-size:14px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.note || label)} <span class="t">· ${esc(label)}</span></span><b class="money" style="font-size:14px;margin-left:8px;color:${o.kind === 'saved' ? 'var(--acc)' : 'inherit'}">${money(o.uah, 'UAH', true)}</b></div>`;
  }).join('') + '</div>' + (m.ops.length > 5 ? `<button class="t" id="opsAll" style="margin-top:8px;font-size:13px">${opsAll ? 'згорнути ↑' : 'показати всі ' + m.ops.length + ' ↓'}</button>` : '');
}
function planView(p) {
  const items = planItems(p);
  const plan = items.reduce((s, x) => s + x.amount, 0);
  const inc = S.settings.expectedIncome || st.avgIncome();
  const rows = items.map(x => `<div class="li" style="padding:9px 0"><button class="pname" data-id="${x.id}" style="flex:1;text-align:left;font-size:15px">${esc(x.name)}${x.auto ? ' <span class="t">авто</span>' : ''}</button>
    ${x.auto ? `<b class="money" style="font-size:17px">~${num(x.amount)}</b>` : `<span style="display:flex;align-items:center;gap:10px"><button class="pill step" data-id="${x.id}" data-d="-500" style="padding:2px 0;min-width:28px">−</button><b class="money" style="font-size:17px;width:72px;text-align:center">~${num(x.amount)}</b><button class="pill step" data-id="${x.id}" data-d="500" style="padding:2px 0;min-width:28px">+</button></span>`}</div>`).join('');
  return `<button id="incEdit" class="row" style="width:100%;margin-top:14px"><span>очікую дохід <span class="t">${S.settings.expectedIncome ? 'вручну' : 'середнє'}</span></span><b class="money" style="font-size:22px">${inc ? '~' + num(inc) : '<span class="t" style="font-size:14px">вказати ›</span>'}</b></button>
  <div style="margin-top:8px">${rows}</div>
  <button id="addItem" class="t" style="padding:12px 0;font-size:15px">+ додати статтю</button>
  <div class="box dark"><div class="row"><span>заплановано</span><b class="money">~${num(plan)}</b></div>
  <div class="row" style="margin-top:6px;align-items:baseline"><span>можна відкласти</span><span class="money" style="font-size:32px;font-weight:900;letter-spacing:-1.5px;color:#ff7a4c">~${num(inc - plan)}</span></div></div>`;
}

// ---------- РАХУНКИ ----------
function accounts() {
  const act = st.activeAccounts(), arch = S.accounts.filter(a => a.archived);
  const linked = new Set(Object.values(S.settings.mono.cards || {}));
  const row = a => `<a href="#acc/${a.id}" class="li" style="padding:9px 0;color:#1b1414;text-decoration:none"><span style="flex:1;min-width:0">${esc(a.name)}<br><span style="font-size:11px;opacity:.65">${linked.has(a.id) ? 'mono ⟳' : GROUP[a.group] || ''}${a.main ? ' · основний' : ''}</span></span><b style="text-align:right;flex:none">${money(st.balance(a.id), a.currency)}</b></a>`;
  return `<div class="top"><span></span><button id="addAcc" style="font-size:28px;line-height:1">＋</button></div>
  <div class="H" style="font-size:clamp(44px,15.5vw,68px)">рахунки</div>
  <div style="font-size:clamp(34px,11vw,46px);font-weight:800;letter-spacing:-2px;margin-top:12px">${money(st.capitalUAH())}</div>
  <div class="row sm" style="margin-top:16px;border-bottom:1.5px solid #1b1414;padding-bottom:8px"><span>${act.length} рахунків</span><span>${new Set(act.map(a => a.group)).size} групи</span></div>
  ${act.map(row).join('') || '<div class="empty" style="color:#1b1414">Рахунків ще немає</div>'}
  ${arch.length ? `<button id="arch" class="li" style="width:100%;color:#1b1414"><span>Архів · ${arch.length}</span><span>${showArchived ? '⌃' : '⌄'}</span></button>${showArchived ? arch.map(row).join('') : ''}` : ''}`;
}

// ---------- КАРТКА РАХУНКУ ----------
const TYPE_UA = { income: 'Поповнення', expense: 'Зняття', transfer: 'Переказ', init: 'Початковий залишок', adjust: 'Коригування' };
function acc() {
  const a = st.accById(arg);
  if (!a) return '<div class="empty">Рахунок не знайдено</div>';
  const bal = st.balance(a.id);
  const ops = S.ops.filter(o => o.acc === a.id).slice(-150).reverse();
  const hist = ops.map(o => `<div class="li op ${selOp === o.id ? 'sel' : ''}" data-id="${o.id}" style="padding:9px 0"><span class="t" style="width:52px">${dshort(o.date)}</span><span style="flex:1;font-size:14px">${esc(o.type === 'expense' && o.cat && o.cat !== 'Без категорії' ? o.cat : TYPE_UA[o.type] || '')}${o.note ? ` <span class="t">· ${esc(o.note.slice(0, 40))}</span>` : ''}</span><button class="del" data-del="${o.id}">видалити</button><button class="del" data-edit="${o.id}" style="background:var(--ink)">змінити</button><b style="font-size:14px">${money(o.amt, a.currency, true)}</b></div>`).join('');
  return `<div class="top"><a href="#accounts">‹ рахунки</a></div>
  <button id="ren" class="row" style="width:100%;margin-top:14px"><span style="font-size:34px;font-weight:800;letter-spacing:-1.5px;text-align:left">${esc(a.name)}</span><span style="font-size:20px">✎</span></button>
  <div class="t">${GROUP[a.group] || ''} · ${a.currency}${a.savings ? ' · заощадження' : ''}</div>
  <div class="big" style="margin-top:16px">${money(bal, a.currency)}</div>
  ${a.currency !== 'UAH' ? `<div style="font-size:15px">≈ ${money(st.toUAH(bal, a.currency))}</div>` : ''}
  <div style="display:flex;gap:8px;margin-top:20px"><button class="btn dark" id="opIn" style="flex:1">+ Поповнити</button><button class="btn line" id="opOut" style="flex:1">− Зняти</button><button class="btn line" id="opTr" style="width:56px">⇄</button></div>
  <div class="row" style="margin-top:22px"><span class="lbl" style="margin:0">Історія</span><span class="t">тапни запис, щоб змінити чи видалити</span></div>
  ${hist || '<div class="empty">Операцій ще немає</div>'}
  <div class="box" style="padding:4px 16px;margin-top:18px">
    <button class="li" id="ren2" style="width:100%"><span>Назва</span><span class="t">${esc(a.name)} ›</span></button>
    <button class="li" id="grp" style="width:100%"><span>Група</span><span class="t">${GROUP[a.group]} ›</span></button>
    <button class="li" id="sav" style="width:100%"><span>Рахуємо як «відкладено»</span><span class="t">${a.savings ? 'так' : 'ні'} ›</span></button>
    <button class="li" id="mainT" style="width:100%"><span>Основний (рахуємо місяць)</span><span class="t">${a.main ? 'так' : 'ні'} ›</span></button>
    <button class="li" id="archive" style="width:100%;border:0"><span>${a.archived ? 'Повернути з архіву' : 'В архів'}</span><span class="t">›</span></button></div>
  ${!ops.length ? '<button class="btn line" id="delAcc" style="margin-top:12px">Видалити рахунок</button>' : ''}`;
}

// ---------- ЩЕ ----------
function more() {
  const it = [['#goals', 'Цілі', S.goals.length ? S.goals.length + ' цілі' : ''], ['#import', 'Імпорт з Saldo', ''], ['#mono', 'Monobank', S.settings.mono.token ? 'підключено' : ''], ['#settings', 'Налаштування і бекап', '']];
  return blobsSoft + `<div class="H">ще</div><div style="margin-top:20px">${it.map(([h, n, s]) => `<a href="${h}" class="li" style="padding:16px 0;color:inherit;text-decoration:none;font-size:22px;font-weight:700;letter-spacing:-.5px"><span>${n}</span><span class="t" style="font-size:13px;font-weight:400">${s} ›</span></a>`).join('')}</div>`;
}

// ---------- ЦІЛІ ----------
function goals() {
  const per = st.avgMonthlySavedUAH();
  const cards = S.goals.map(g => {
    const pr = st.goalProgress(g);
    const left = (g.target - pr.saved) * st.rate(g.currency);
    let eta = '';
    if (pr.pct >= 1) eta = 'досягнуто 🎉';
    else if (per > 0) { const d = new Date(); d.setMonth(d.getMonth() + Math.ceil(left / per)); eta = '≈ ' + MON[d.getMonth()] + ' ' + d.getFullYear(); }
    return `<button class="box goal" data-id="${g.id}" style="display:block;width:100%;text-align:left"><div class="row"><span style="font-size:18px;font-weight:700">${esc(g.name)}</span><span class="t">${eta}</span></div>
    <div class="row" style="margin-top:6px;align-items:baseline"><span style="font-size:40px;font-weight:900;letter-spacing:-2px">${Math.round(pr.pct * 100)}%</span><span class="sm">з ${money(g.target, g.currency)}</span></div>
    <div class="bar" style="height:12px;margin-top:8px;background:var(--bg)"><i style="width:${pr.pct * 100}%;background:${pr.pct >= 1 ? 'var(--acc)' : 'var(--ink)'}"></i></div>
    ${g.acc ? `<div class="t" style="margin-top:6px">рахунок: ${esc(st.accById(g.acc)?.name || '')}</div>` : ''}</button>`;
  }).join('');
  const h = st.savingsRateHistory(6), cur = h[h.length - 1]?.rate || 0, prev = h[h.length - 2]?.rate || 0;
  const mx = Math.max(...h.map(x => x.rate), 0.01);
  return blobsSoft + `<div class="top"><a href="#more">‹ ще</a><button id="addGoal" style="font-size:26px;line-height:1">＋</button></div>
  <div class="H">цілі</div><div class="t" style="margin-top:6px">дату рахуємо за середнім темпом відкладання: ${money(per)} / міс</div>
  ${cards || '<div class="empty">Додай першу ціль кнопкою ＋</div>'}
  <div class="box dark"><div class="t">норма заощаджень цього місяця</div><div class="row" style="align-items:baseline"><span style="font-size:40px;font-weight:900;letter-spacing:-2px">${Math.round(cur * 100)}%</span><span class="sm" style="color:#ff7a4c">${cur >= prev ? '▲' : '▼'} ${Math.abs(Math.round((cur - prev) * 100))}% до минулого</span></div>
  <div style="display:flex;align-items:flex-end;gap:6px;height:60px;margin-top:10px">${h.map((x, i) => `<div style="flex:1;height:${Math.max(x.rate / mx * 100, 3)}%;border-radius:6px;background:${i === h.length - 1 ? '#ff7a4c' : '#ecebe755'}"></div>`).join('')}</div></div>`;
}

// ---------- ПІДПИСКИ ----------
function subs() {
  const list = st.activeSubs().map(s => ({ s, d: st.nextCharge(s), u: st.subMonthlyUAH(s) })).filter(x => x.d).sort((a, b) => a.d - b.d);
  const tot = list.reduce((a, x) => a + x.u, 0);
  const head = `<div class="top"><span></span><button id="addSub" style="font-size:26px;line-height:1">＋</button></div>
  <div class="H" style="font-size:clamp(44px,15vw,60px)">підписки</div>
  <div class="row" style="margin-top:8px;align-items:baseline"><span style="font-size:36px;font-weight:900;letter-spacing:-1.5px">${money(tot)}</span><span class="t">на місяць</span></div>
  <div class="seg"><button data-sv="when" class="${subsView === 'when' ? 'on' : ''}">коли списання</button><button data-sv="much" class="${subsView === 'much' ? 'on' : ''}">скільки коштує</button></div>`;
  if (!list.length) return head + '<div class="empty">Підписок немає</div>';
  if (subsView === 'when') {
    const n = list[0], du = st.daysUntil(n.d);
    const word = du === 0 ? 'СЬОГОДНІ' : du === 1 ? 'ЗАВТРА' : `ЧЕРЕЗ ${du} ДН`;
    const rows = list.map(x => { const dd = st.daysUntil(x.d); const pos = Math.min(dd / 31, 1) * 100; return `<button class="sub li" data-id="${x.s.id}" style="width:100%;padding:6px 0;border:0;gap:8px"><span style="width:min(32vw,140px);flex:none;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left">${esc(x.s.name)}</span><div style="flex:1;position:relative;height:22px"><div style="position:absolute;left:0;top:10px;width:${pos}%;height:2px;background:var(--line)"></div><div style="position:absolute;left:calc(${pos}% - 11px);top:0;width:22px;height:22px;border-radius:50%;background:${dd <= 1 ? 'var(--acc)' : 'var(--ink)'}"></div></div><span style="width:66px;text-align:right;font-size:13px;font-weight:700">${money(x.s.amount, x.s.currency)}</span></button>`; }).join('');
    return head + `<div style="margin-top:16px;font-size:44px;font-weight:900;letter-spacing:-2px;line-height:1">${word}</div><div style="font-size:15px">${esc(n.s.name)} · ${money(n.s.amount, n.s.currency)} · ${dshort(st.iso(n.d))}</div>
    <div class="row t" style="margin:14px 74px 2px calc(min(32vw,140px) + 8px)"><span>сьогодні</span><span>+15</span><span>+30</span></div>${rows}
    <div class="t" style="margin-top:8px">${list.filter(x => x.s.period === 'year').map(x => esc(x.s.name) + ' — раз на рік').join(' · ')}</div>`;
  }
  const by = [...list].sort((a, b) => b.u - a.u);
  const pct = x => tot ? x.u / tot * 100 : 0;
  const pf = v => v < 1 ? '<1%' : Math.round(v) + '%';
  const [a, b, ...rest] = by;
  const tile = (x, style, big) => `<button class="sub" data-id="${x.s.id}" style="${style};border-radius:${big ? 20 : 14}px;padding:${big ? 14 : 9}px;text-align:left;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden"><b style="font-size:${big ? 16 : 11}px">${esc(x.s.name)}</b><span style="font-weight:900;font-size:${big ? 46 : 16}px;letter-spacing:${big ? -2 : 0}px">${pf(pct(x))}${big ? `<span style="font-size:18px;font-weight:700;letter-spacing:0"> · ${money(x.s.amount, x.s.currency)}</span>` : ''}</span></button>`;
  return head + `<div style="margin-top:14px;display:grid;grid-template-columns:repeat(4,1fr);grid-auto-rows:minmax(56px,auto);gap:6px">
    ${a ? tile(a, 'grid-column:1/5;height:150px;background:var(--acc);color:#fff', true) : ''}
    ${b ? tile(b, 'grid-column:1/3;grid-row:span 2;background:var(--ink);color:var(--bg)', true) : ''}
    ${rest.filter(x => pct(x) >= 3).map((x, i) => tile(x, `background:${i < 2 ? '#b9b6ae' : 'var(--card)'};${i < 2 ? 'grid-row:span 2' : ''}`)).join('')}
    ${(() => { const sm = rest.filter(x => pct(x) < 3); if (!sm.length) return ''; const sp = sm.reduce((t, x) => t + pct(x), 0);
      return `<div style="grid-column:1/5;background:var(--card);border-radius:14px;padding:10px 12px"><div class="row"><b style="font-size:13px">ще ${sm.length}</b><b style="font-size:16px">${pf(sp)}</b></div><div style="display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:6px">${sm.map(x => `<button class="sub" data-id="${x.s.id}" style="font-size:12px">${esc(x.s.name)} <span class="t">${pf(pct(x))}</span></button>`).join('')}</div></div>`; })()}</div>
    <div class="t" style="margin-top:8px">площа = частка в місячній сумі; річні — поділені на 12</div>`;
}

// ---------- ІМПОРТ ----------
let pending = null;
function importScr() {
  const found = pending ? `<div class="box row"><span><b>${esc(pending.file)}</b><br><span class="t">${dshort(pending.an.minD)} ${pending.an.minD.slice(0, 4)} – ${dshort(pending.an.maxD)} ${pending.an.maxD.slice(0, 4)}</span></span><span style="font-size:22px;color:var(--acc)">✓</span></div>
    <div style="margin-top:10px">${[['рахунки', pending.an.accs.length], ['операції', nf(pending.an.ops)], ['категорії', pending.an.cats.length], ['валюти', pending.an.curs.map(c => SYM[c] || c).join(' ')]].map(([n, v]) => `<div class="li"><span>${n}</span><span style="font-size:24px;font-weight:800;letter-spacing:-1px">${v}</span></div>`).join('')}</div>
    ${pending.an.uncatPct > 0.05 ? `<div class="box"><b>${Math.round(pending.an.uncatPct * 100)}% витрат без категорії</b><div class="t" style="margin-top:4px">Підуть у «Без категорії».</div></div>` : ''}
    ${pending.an.archived ? `<label class="box row"><span><b>${pending.an.archived} рахунків з нульовим залишком</b><div class="t" style="margin-top:4px">Сховати в архів</div></span><input type="checkbox" id="impArch" checked style="width:22px;height:22px"></label>` : ''}
    ${S.ops.some(o => o.src === 'saldo') ? '<div class="t" style="margin-top:10px">Попередній імпорт із Saldo буде замінено. Ручні операції та Mono залишаться.</div>' : ''}
    <button class="btn dark" id="doImp" style="margin-top:14px">Імпортувати</button>` : '';
  return `<div class="top"><a href="#more">‹ ще</a></div><div class="H">імпорт</div><div style="font-size:18px;font-weight:600">з Saldo</div>
  <label class="box" style="display:block;margin-top:18px"><b>Обрати CSV-файл</b><div class="t" style="margin-top:4px">Saldo → Налаштування → Експорт → CSV. Файл обробляється тільки на цьому телефоні.</div><input type="file" id="csv" accept=".csv,text/csv" style="margin-top:10px;width:100%"></label>${found}`;
}

// ---------- MONO ----------
function monoScr() {
  const m = S.settings.mono, info = m.info;
  const cards = info ? info.accounts.map(c => `<div class="li" style="border-color:#1b141433"><span style="flex:1"><b>${c.type === 'jar' ? 'Банка «' + esc(c.title) + '»' : (c.type === 'black' ? 'Black' : c.type === 'white' ? 'White' : c.type === 'fop' ? 'ФОП' : esc(c.type)) + ' ' + (SYM[c.currency] || c.currency) + ' •' + esc(c.mask)}</b><br><span style="font-size:12px">${money(c.balance, c.currency)}</span></span>
    <select data-card="${c.id}" style="max-width:52%;background:#1b1414;color:#ff8a5c;border:0;border-radius:10px;padding:8px;font-size:13px"><option value="">не підтягувати</option><option value="new">+ новий рахунок</option>${accOptions(m.cards[c.id], a => a.currency === c.currency)}</select></div>`).join('') : '';
  return `<div class="top"><a href="#more" style="color:#1b1414">‹ ще</a></div><div class="H" style="color:#1b1414">mono</div>
  <div style="color:#1b1414;margin-top:14px">
  <a class="li" href="https://api.monobank.ua/" target="_blank" rel="noopener" style="border-color:#1b141433;color:inherit;text-decoration:none"><span><b>1. Токен</b><br><span style="font-size:12px">api.monobank.ua → «Отримати токен» → QR у застосунку Моно</span></span><span>↗</span></a>
  <input id="tok" type="password" autocomplete="off" placeholder="встав токен" value="${esc(m.token)}" style="width:100%;background:#1b1414;color:#ff8a5c;border:0;border-radius:14px;padding:13px;margin-top:10px;font-family:ui-monospace,monospace;font-size:14px">
  <div style="font-size:12px;margin-top:6px">🔒 лише читання · зберігається тільки на телефоні</div>
  <button class="btn" id="tokSave" style="background:#1b1414;color:#ff5a1f;margin-top:10px">${info ? 'Оновити список карток' : 'Перевірити токен'}</button>
  ${info ? `<div class="lbl" style="margin-top:20px">2. Картки і банки</div>${cards}` : ''}
  ${info ? `<button class="btn" id="sync" style="background:#1b1414;color:#ff5a1f;margin-top:16px">Синхронізувати</button><div id="syncMsg" style="font-size:12px;margin-top:8px;text-align:center">${m.last ? 'остання синхронізація: ' + new Date(m.last).toLocaleString('uk-UA') : 'Банк дозволяє 1 запит на хвилину, тому синхронізація кількох карток триває кілька хвилин.'}</div>` : ''}
  </div>`;
}

// ---------- НАЛАШТУВАННЯ ----------
function settings() {
  const s = S.settings;
  return blobsSoft + `<div class="top"><a href="#more">‹ ще</a><span class="t">версія 17</span></div><div class="H" style="font-size:clamp(28px,10vw,56px)">налаштування</div>
  <div class="box" style="padding:4px 16px;margin-top:18px">
    <button class="li" id="sHide" style="width:100%"><span>Сховати суми</span><span class="t">${s.hide ? 'увімкнено' : 'вимкнено'} ›</span></button>
    <button class="li" id="sLock" style="width:100%"><span>Вхід за Face ID</span><span class="t">${s.lock ? 'увімкнено' : 'вимкнено'} ›</span></button>
    <button class="li" id="sRates" style="width:100%;border:0"><span>Курс НБУ</span><span class="t">$ ${nf(S.rates.USD, 2)} · € ${nf(S.rates.EUR, 2)} ⟳</span></button></div>
  <div class="lbl">Бекап</div>
  <div class="box" style="padding:4px 16px"><button class="li" id="bExp" style="width:100%"><span>Зберегти бекап у файл</span><span class="t">.json ›</span></button>
  <label class="li" style="border:0;cursor:pointer"><span>Відновити з файлу</span><span class="t">обрати .json ›</span><input type="file" id="bImp" accept=".json,application/json" style="display:none"></label></div>
  <div class="t" style="margin-top:8px">Дані зберігаються тільки на цьому телефоні. Роби бекап раз на місяць і тримай файл у iCloud Drive.</div>
  <button class="btn line" id="wipe" style="margin-top:30px;border-color:var(--acc);color:var(--acc)">Видалити всі дані</button>`;
}

// ---------- обробники ----------
const on = (sel, ev, fn) => document.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
function mainSheet() {
  const accs = S.accounts.filter(a => !a.archived);
  openSheet(`<h2>Основні картки</h2><div class="t">З них рахуємо надходження / витрати / відклав / баланс.</div>
  ${accs.map(a => `<label class="li"><span>${esc(a.name)} <span class="t">${SYM[a.currency]}</span></span><input type="checkbox" data-m="${a.id}" ${a.main ? 'checked' : ''} style="width:22px;height:22px"></label>`).join('')}
  ${field('Місяць почався', `<input type="date" id="d" value="${st.monthPeriod(0).start}">`)}
  <button class="btn dark" id="ok" style="margin-top:12px">Готово</button>`, el => {
    $('#ok', el).onclick = () => {
      el.querySelectorAll('[data-m]').forEach(c => { const a = S.accounts.find(x => x.id === c.dataset.m); if (a) a.main = c.checked; });
      const d = $('#d', el).value; if (d && d !== st.monthPeriod(0).start) S.settings.monthStarts = [...new Set([...(S.settings.monthStarts || []), d])];
      monthOff = 0; save(); closeSheet(); render();
    };
  });
}
function salarySheet() {
  const p = st.monthPeriod(monthOff), list = [...(S.settings.monthStarts || [])].sort().reverse();
  openSheet(`<h2>Початок місяця</h2><div class="t">За замовчуванням місяць іде з 1 числа. Якщо ЗП прийшла в інший день, познач його, і місяць рахуватиметься від нього.</div>
  ${field('Місяць почався', `<input type="date" id="d" value="${p.start}">`)}
  <button class="btn dark" id="ok" style="margin-top:12px">Почати місяць тут</button>
  ${list.length ? '<div class="lbl" style="margin-top:18px">Позначені дні</div>' + list.map(d => `<div class="li"><span>${dshort(d)} ${d.slice(0, 4)}</span><button class="t" data-del="${d}">прибрати ✕</button></div>`).join('') : ''}`, el => {
    $('#ok', el).onclick = () => {
      const d = $('#d', el).value; if (d) S.settings.monthStarts = [...new Set([...(S.settings.monthStarts || []), d])];
      monthOff = 0; save(); closeSheet(); render();
    };
    el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { S.settings.monthStarts = (S.settings.monthStarts || []).filter(x => x !== b.dataset.del); monthOff = 0; save(); closeSheet(); render(); });
  });
}
function accSheet(a) {
  const isNew = !a; a = a || { name: '', currency: 'UAH', group: 'bank', savings: false };
  openSheet(`<h2>${isNew ? 'Новий рахунок' : 'Рахунок'}</h2>
  ${field('Назва', `<input class="autof" id="n" value="${esc(a.name)}">`)}
  ${field('Група', `<select id="g">${Object.entries(GROUP).map(([k, v]) => `<option value="${k}" ${a.group === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
  ${isNew ? field('Валюта', `<select id="c">${['UAH', 'USD', 'EUR'].map(c => `<option>${c}</option>`).join('')}</select>`) + field('Поточний залишок', `<input inputmode="decimal" id="b" placeholder="0">`) : ''}
  <label class="f row"><span style="margin:0">Рахуємо як «відкладено» (заощадження)</span><input type="checkbox" id="s" ${a.savings ? 'checked' : ''} style="width:22px;height:22px"></label>
  <label class="f row"><span style="margin:0">Основний (з нього рахуємо місяць)</span><input type="checkbox" id="mn" ${a.main ? 'checked' : ''} style="width:22px;height:22px"></label>
  <button class="btn dark" id="ok" style="margin-top:16px">Зберегти</button>`, p => {
    $('#ok', p).onclick = () => {
      const name = $('#n', p).value.trim(); if (!name) return toast('Вкажи назву');
      if (isNew) {
        const acc = { id: uid(), name, currency: $('#c', p).value, group: $('#g', p).value, savings: $('#s', p).checked, main: $('#mn', p).checked, archived: false, src: 'manual' };
        S.accounts.push(acc);
        const b = parseNum($('#b', p).value); if (b) S.ops.push({ id: uid(), acc: acc.id, amt: b, type: 'init', date: st.today(), src: 'manual', note: 'Початковий залишок' });
      } else Object.assign(a, { name, group: $('#g', p).value, savings: $('#s', p).checked, main: $('#mn', p).checked });
      save(); closeSheet(); render();
    };
  });
}
function opSheet(a, kind, op) {
  // kind: in | out | tr ; op — редагування
  const title = op ? 'Змінити запис' : kind === 'in' ? 'Поповнити' : kind === 'out' ? 'Зняти' : 'Переказ';
  const amt = op ? Math.abs(op.amt) : '';
  const cats = [...new Set(S.ops.filter(o => o.type === 'expense' && o.cat).map(o => o.cat))].slice(0, 40);
  openSheet(`<h2>${title}</h2><div class="t">${esc(a.name)} · ${a.currency}</div>
  ${field(`Сума, ${SYM[a.currency]}`, `<input class="huge autof" inputmode="decimal" id="v" value="${amt}">`)}
  ${kind === 'tr' && !op ? field('Куди', `<select id="to">${accOptions(null, x => x.id !== a.id)}</select>`) + `<div id="fxRow"></div>` : ''}
  ${kind === 'out' && !op ? field('Це', `<select id="k"><option value="expense">витрата</option><option value="transfer">зняв на інший рахунок / готівку</option></select>`) : ''}
  ${(kind === 'out' || op?.type === 'expense') ? field('Категорія', `<input id="cat" list="cats" value="${esc(op?.cat || '')}"><datalist id="cats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`) : ''}
  ${kind === 'in' && !op ? field('Це', `<select id="k"><option value="income">дохід</option><option value="transfer">переказ з іншого рахунку</option></select>`) : ''}
  ${kind === 'in' && !op ? `<label class="f row" id="soRow"><span style="margin:0">Вже є в балансі (тільки для статистики місяця)</span><input type="checkbox" id="so" style="width:22px;height:22px"></label>` : ''}
  ${field('Дата', `<input type="date" id="d" value="${op?.date || st.today()}">`)}
  ${field('Коментар', `<input id="note" value="${esc(op?.note || '')}">`)}
  <button class="btn dark" id="ok" style="margin-top:16px">Зберегти</button>`, p => {
    const to = $('#to', p);
    const fxRow = () => { const t = st.accById(to?.value); $('#fxRow', p).innerHTML = t && t.currency !== a.currency ? field(`Зарахується, ${SYM[t.currency]}`, `<input inputmode="decimal" id="v2">`) : ''; };
    if (to) { to.onchange = fxRow; fxRow(); }
    $('#ok', p).onclick = () => {
      const v = parseNum($('#v', p).value); if (!v) return toast('Вкажи суму');
      const date = $('#d', p).value || st.today(), note = $('#note', p).value.trim();
      if (op) {
        Object.assign(op, { amt: Math.sign(op.amt || 1) * v, date, note });
        if ($('#cat', p)) op.cat = $('#cat', p).value.trim() || 'Без категорії';
      } else if (kind === 'tr') {
        const t = st.accById(to.value); if (!t) return toast('Обери рахунок');
        const v2 = t.currency === a.currency ? v : parseNum($('#v2', p)?.value) || v * st.rate(a.currency) / st.rate(t.currency);
        const tid = uid();
        S.ops.push({ id: uid(), tid, acc: a.id, amt: -v, type: 'transfer', date, note: note || '→ ' + t.name, src: 'manual' });
        S.ops.push({ id: uid(), tid, acc: t.id, amt: v2, type: 'transfer', date, note: note || '← ' + a.name, src: 'manual' });
      } else {
        const type = $('#k', p)?.value || (kind === 'in' ? 'income' : 'expense');
        S.ops.push({ id: uid(), acc: a.id, amt: kind === 'in' ? v : -v, type, date, note, src: 'manual', statOnly: (type === 'income' && $('#so', p)?.checked) || undefined, cat: type === 'expense' ? ($('#cat', p)?.value.trim() || 'Без категорії') : type === 'income' ? 'Дохід' : 'Переказ' });
      }
      S.ops.sort((x, y) => x.date < y.date ? -1 : 1);
      save(); closeSheet(); render();
    };
  });
}
function goalSheet(g) {
  const isNew = !g; g = g || { name: '', target: '', currency: 'USD', acc: '' };
  openSheet(`<h2>${isNew ? 'Нова ціль' : 'Ціль'}</h2>
  ${field('Назва', `<input class="autof" id="n" value="${esc(g.name)}">`)}
  ${field('Сума', `<input inputmode="decimal" id="t" value="${g.target}">`)}
  ${field('Валюта', `<select id="c">${['UAH', 'USD', 'EUR'].map(c => `<option ${g.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}
  ${field('Відкладаю на рахунок', `<select id="a"><option value="">вказувати вручну</option>${accOptions(g.acc)}</select>`)}
  ${field('Вже відкладено (якщо без рахунку)', `<input inputmode="decimal" id="s" value="${g.saved || ''}">`)}
  <button class="btn dark" id="ok" style="margin-top:16px">Зберегти</button>${isNew ? '' : '<button class="btn line" id="del" style="margin-top:8px">Видалити ціль</button>'}`, p => {
    $('#ok', p).onclick = () => {
      Object.assign(g, { name: $('#n', p).value.trim(), target: parseNum($('#t', p).value), currency: $('#c', p).value, acc: $('#a', p).value, saved: parseNum($('#s', p).value) });
      if (!g.name || !g.target) return toast('Вкажи назву і суму');
      if (isNew) S.goals.push({ id: uid(), ...g });
      save(); closeSheet(); render();
    };
    $('#del', p)?.addEventListener('click', () => { S.goals = S.goals.filter(x => x !== g); save(); closeSheet(); render(); });
  });
}
function subSheet(s) {
  const isNew = !s; s = s || { name: '', amount: '', currency: 'USD', day: new Date().getDate(), period: 'month' };
  openSheet(`<h2>${isNew ? 'Нова підписка' : 'Підписка'}</h2>
  ${field('Назва', `<input class="autof" id="n" value="${esc(s.name)}">`)}
  <div class="row">${field('Сума', `<input inputmode="decimal" id="a" value="${s.amount}">`)}${field('Валюта', `<select id="c">${['UAH', 'USD', 'EUR'].map(c => `<option ${s.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}</div>
  <div class="row">${field('День списання', `<input inputmode="numeric" id="d" value="${s.day}">`)}${field('Як часто', `<select id="p"><option value="month" ${s.period === 'month' ? 'selected' : ''}>щомісяця</option><option value="year" ${s.period === 'year' ? 'selected' : ''}>раз на рік</option></select>`)}</div>
  ${field('Місяць (для річної)', `<select id="m">${MON.map((m, i) => `<option value="${i + 1}" ${s.month === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select>`)}
  ${field('Діє до (необовʼязково)', `<input type="date" id="u" value="${s.until || ''}">`)}
  <button class="btn dark" id="ok" style="margin-top:16px">Зберегти</button>${isNew ? '' : '<button class="btn line" id="del" style="margin-top:8px">Видалити підписку</button>'}`, p => {
    $('#ok', p).onclick = () => {
      Object.assign(s, { name: $('#n', p).value.trim(), amount: parseNum($('#a', p).value), currency: $('#c', p).value, day: Math.min(31, Math.max(1, parseInt($('#d', p).value) || 1)), period: $('#p', p).value, month: +$('#m', p).value, until: $('#u', p).value || undefined });
      if (!s.name || !s.amount) return toast('Вкажи назву і суму');
      if (isNew) S.subs.push({ id: uid(), ...s });
      save(); closeSheet(); render();
    };
    $('#del', p)?.addEventListener('click', () => { S.subs = S.subs.filter(x => x !== s); save(); closeSheet(); render(); });
  });
}
function itemSheet(b) {
  const isNew = !b; b = b || { name: '', amount: '', cats: [], paid: {} };
  const allCats = [...new Set(S.ops.filter(o => o.type === 'expense' && o.cat).map(o => o.cat))];
  openSheet(`<h2>${isNew ? 'Нова стаття' : 'Стаття бюджету'}</h2>
  ${field('Назва', `<input class="autof" id="n" value="${esc(b.name)}">`)}
  ${field('Приблизна сума на місяць, ₴', `<input inputmode="decimal" id="a" value="${b.amount}">`)}
  ${field('Факт брати з категорій (через кому)', `<input id="c" list="cl" value="${esc((b.cats || []).join(', '))}"><datalist id="cl">${allCats.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)}
  <div class="t" style="margin-top:6px">Якщо платиш не з Моно — лиши порожнім і відмічай «оплачено» тапом на екрані «факт».</div>
  <button class="btn dark" id="ok" style="margin-top:16px">Зберегти</button>${isNew ? '' : '<button class="btn line" id="del" style="margin-top:8px">Видалити статтю</button>'}`, p => {
    $('#ok', p).onclick = () => {
      Object.assign(b, { name: $('#n', p).value.trim(), amount: parseNum($('#a', p).value), cats: $('#c', p).value.split(',').map(x => x.trim()).filter(Boolean) });
      if (!b.name) return toast('Вкажи назву');
      if (isNew) S.budget.push({ id: uid(), ...b });
      save(); closeSheet(); render();
    };
    $('#del', p)?.addEventListener('click', () => { S.budget = S.budget.filter(x => x !== b); save(); closeSheet(); render(); });
  });
}

const bind = {
  home() {
    on('[data-cur]', 'click', e => { S.settings.disp = e.currentTarget.dataset.cur; save(); render(); });
    on('#capTap', 'click', () => { S.settings.hide = !S.settings.hide; save(); document.body.classList.toggle('hide', S.settings.hide); });
    on('#addAcc', 'click', () => accSheet());
  },
  month() {
    on('[data-v]', 'click', e => { monthView = e.currentTarget.dataset.v; render(); });
    on('#mPrev', 'click', () => { if (st.monthPeriod(monthOff).hasPrev) { monthOff--; render(); } });
    on('#mNext', 'click', () => { monthOff = Math.min(0, monthOff + 1); render(); });
    on('#mSet', 'click', salarySheet);
    on('#pickMain', 'click', mainSheet);
    on('#catsAll', 'click', () => { catsAll = !catsAll; render(); });
    on('#opsAll', 'click', () => { opsAll = !opsAll; render(); });
    on('.step', 'click', e => { const b = S.budget.find(x => x.id === e.currentTarget.dataset.id); b.amount = Math.max(0, b.amount + +e.currentTarget.dataset.d); save(); render(); });
    on('.pname', 'click', e => { const id = e.currentTarget.dataset.id; if (id === 'subs') location.hash = '#subs'; else itemSheet(S.budget.find(x => x.id === id)); });
    on('#addItem', 'click', () => itemSheet());
    on('#incEdit', 'click', () => openSheet(`<h2>Очікуваний дохід</h2><div class="t">Порожньо — рахуємо середнє за останні місяці (${num(st.avgIncome())} ₴).</div>${field('₴ на місяць', `<input class="huge autof" inputmode="decimal" id="v" value="${S.settings.expectedIncome || ''}">`)}<button class="btn dark" id="ok" style="margin-top:16px">Зберегти</button>`, p => { $('#ok', p).onclick = () => { S.settings.expectedIncome = parseNum($('#v', p).value) || 0; save(); closeSheet(); render(); }; }));
    on('.pitem', 'click', e => {
      const id = e.currentTarget.dataset.id; if (id === 'subs') return (location.hash = '#subs');
      const b = S.budget.find(x => x.id === id), k = st.monthPeriod(monthOff).start;
      b.paid = b.paid || {}; b.paid[k] = !b.paid[k]; if (!b.paid[k]) delete b.paid[k];
      save(); render(); toast(b.paid[k] ? `${b.name}: оплачено` : `${b.name}: знято позначку`);
    });
    const p = st.monthPeriod(monthOff);
    if (monthView === 'fact') st.fxEffect(p).then(fx => { const el = $('#fx'); if (el && fx !== null && Math.abs(fx) >= 1) el.innerHTML = `курс ${fx > 0 ? '+' : '−'}${m$(num(Math.abs(fx)))} ₴`; });
  },
  accounts() {
    on('#addAcc', 'click', () => accSheet());
    on('#arch', 'click', () => { showArchived = !showArchived; render(); });
  },
  acc() {
    const a = st.accById(arg); if (!a) return;
    on('#ren,#ren2,#grp,#sav', 'click', () => accSheet(a));
    on('#mainT', 'click', () => { a.main = !a.main; save(); render(); });
    on('#archive', 'click', () => { a.archived = !a.archived; save(); render(); });
    on('#opIn', 'click', () => opSheet(a, 'in'));
    on('#opOut', 'click', () => opSheet(a, 'out'));
    on('#opTr', 'click', () => opSheet(a, 'tr'));
    on('#delAcc', 'click', () => { S.accounts = S.accounts.filter(x => x !== a); save(); location.hash = '#accounts'; });
    on('.op', 'click', e => {
      const t = e.target;
      if (t.dataset.del) {
        const o = S.ops.find(x => x.id === t.dataset.del);
        S.ops = S.ops.filter(x => x.id !== o.id && (!o.tid || o.src !== 'manual' || x.tid !== o.tid));
        selOp = null; save(); render(); toast('Запис видалено'); return;
      }
      if (t.dataset.edit) { const o = S.ops.find(x => x.id === t.dataset.edit); return opSheet(a, o.amt > 0 ? 'in' : 'out', o); }
      const id = e.currentTarget.dataset.id; selOp = selOp === id ? null : id; render();
    });
  },
  goals() {
    on('#addGoal', 'click', () => goalSheet());
    on('.goal', 'click', e => goalSheet(S.goals.find(g => g.id === e.currentTarget.dataset.id)));
  },
  subs() {
    on('[data-sv]', 'click', e => { subsView = e.currentTarget.dataset.sv; render(); });
    on('#addSub', 'click', () => subSheet());
    on('.sub', 'click', e => subSheet(S.subs.find(s => s.id === e.currentTarget.dataset.id)));
  },
  import() {
    on('#csv', 'change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const rows = parseCSV(await f.text());
        if (!rows.length || !('Transaction ID' in rows[0])) throw new Error();
        pending = { file: f.name, an: analyze(rows) }; render();
      } catch { toast('Це не схоже на експорт Saldo'); }
    });
    on('#doImp', 'click', () => {
      doImport(pending.an, { archive: $('#impArch')?.checked ?? true });
      pending = null; toast('Готово! Історію перенесено.'); location.hash = '#home';
    });
  },
  mono() {
    on('#tokSave', 'click', async () => {
      S.settings.mono.token = $('#tok').value.trim(); save();
      try { await mono.clientInfo(); toast('Токен працює'); render(); } catch (e) { toast(e.message || 'Не вдалося зʼєднатися з Монобанком', 4000); }
    });
    on('[data-card]', 'change', e => {
      const cid = e.target.dataset.card; let v = e.target.value;
      if (v === 'new') {
        const c = S.settings.mono.info.accounts.find(x => x.id === cid);
        const acc = { id: uid(), name: c.type === 'jar' ? c.title : `Monobank ${SYM[c.currency] || c.currency} •${c.mask}`, currency: c.currency, group: 'bank', savings: c.type === 'jar', archived: false, src: 'mono' };
        S.accounts.push(acc); v = acc.id;
      }
      S.settings.mono.cards[cid] = v || undefined; save(); render();
    });
    on('#salary', 'click', salarySheet);
    on('#sync', 'click', () => { autoSync(true); toast('Синхронізую у фоні — можна йти далі'); });
  },
  settings() {
    on('#sHide', 'click', () => { S.settings.hide = !S.settings.hide; save(); render(); });
    on('#salary', 'click', salarySheet);
    on('#sRates', 'click', async () => { toast((await st.refreshRates()) ? 'Курс оновлено' : 'Не вдалося оновити курс'); render(); });
    on('#sLock', 'click', async () => {
      if (S.settings.lock) { S.settings.lock = null; save(); render(); return; }
      try {
        const cred = await navigator.credentials.create({ publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: 'Фінанси' },
          user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'me', displayName: 'Фінанси' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
        S.settings.lock = { id: btoa(String.fromCharCode(...new Uint8Array(cred.rawId))) }; save(); render(); toast('Face ID увімкнено');
      } catch { toast('Не вдалося увімкнути Face ID на цьому пристрої', 3500); }
    });
    on('#bExp', 'click', () => {
      const blob = new Blob([JSON.stringify({ ...S, settings: { ...S.settings, mono: { ...S.settings.mono, token: '' } } })], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `finance-backup-${st.today()}.json`; a.click();
      toast('Токен Моно у бекап не потрапляє');
    });
    on('#bImp', 'change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const d = JSON.parse(await f.text()); if (!d.accounts || !d.ops) throw 0; const tok = S.settings.mono.token; st.replaceState(d); S.settings.mono.token = S.settings.mono.token || tok; save(); toast('Відновлено'); location.hash = '#home'; }
      catch { toast('Файл не схожий на бекап'); }
    });
    on('#wipe', 'click', () => openSheet(`<h2>Видалити все?</h2><div class="t">Рахунки, операції, цілі та налаштування зникнуть з телефону. Спершу зроби бекап.</div><button class="btn acc" id="yes" style="margin-top:16px">Так, видалити</button><button class="btn line" id="no" style="margin-top:8px">Скасувати</button>`, p => {
      $('#no', p).onclick = closeSheet;
      $('#yes', p).onclick = () => { st.replaceState({}); closeSheet(); location.hash = '#home'; render(); };
    }));
  },
};

// ---------- автосинхронізація з Моно (у фоні, поки застосунок відкритий) ----------
let syncing = false;
const bar = document.createElement('div'); bar.id = 'syncBar'; document.body.appendChild(bar);
function showBar(t, done, total) { bar.innerHTML = t ? `<span>⟳ ${esc(t)}</span>${total ? `<i style="width:${done / total * 100}%"></i>` : ''}` : ''; bar.classList.toggle('on', !!t); }
async function autoSync(force = false) {
  const m = S.settings.mono;
  if (syncing || !m.token || !Object.values(m.cards || {}).some(Boolean)) return;
  if (!force && Date.now() - (m.last || 0) < 10 * 60e3) return;
  syncing = true;
  try {
    await mono.sync((t, d, n, step) => { showBar('синхронізую · ' + t, d, n); if (step || d === 0) safeRender(); }, { force });
    showBar(''); safeRender();
  } catch (e) { showBar(''); if (force) toast(e.message || 'Помилка синхронізації', 4000); }
  syncing = false;
}
function safeRender() { if (!document.activeElement?.matches('input,select,textarea') && !sheet.classList.contains('open') && !$('#lock').classList.contains('on')) { const y = scrollY; render(); scrollTo(0, y); } }

// ---------- блокування ----------
let hiddenAt = 0;
async function unlock() {
  try {
    const id = Uint8Array.from(atob(S.settings.lock.id), c => c.charCodeAt(0));
    await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id }], userVerification: 'required', timeout: 60000 } });
    $('#lock').classList.remove('on'); autoSync();
  } catch { $('#lockmsg').textContent = 'Не вдалося. Спробуй ще раз.'; }
}
$('#unlock').addEventListener('click', unlock);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (S.settings.lock && Date.now() - hiddenAt > 60000) $('#lock').classList.add('on');
  if (!document.hidden) autoSync();
});

// ---------- старт ----------
(async () => {
  await st.load();
  if (S.settings.lock) $('#lock').classList.add('on');
  go();
  if (!S.settings.lock) autoSync();
  if (!S.rates.date || S.rates.fetchedAt < Date.now() - 6 * 3600e3 || !S.rates.fetchedAt) {
    if (await st.refreshRates()) { S.rates.fetchedAt = Date.now(); save(); render(); }
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
