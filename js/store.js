// Сховище та розрахунки. Усі дані лише на пристрої (IndexedDB).
const DB = 'finance', STORE = 'kv';
let _db;
function db() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _db;
}
async function idbGet(k) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(STORE).objectStore(STORE).get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
}
async function idbSet(k, v) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

export const DEFAULT_SUBS = [
  { name: 'Claude Max', amount: 120, currency: 'USD', day: 16, period: 'month' },
  { name: 'Sport Life', amount: 2021.45, currency: 'UAH', day: 21, period: 'month', until: '2027-05-21', note: 'розстрочка' },
  { name: 'Google AI Pro', amount: 574.99, currency: 'UAH', day: 7, period: 'month' },
  { name: 'Netflix', amount: 370.68, currency: 'UAH', day: 7, period: 'month' },
  { name: 'Megogo', amount: 250, currency: 'UAH', day: 26, period: 'month' },
  { name: 'YouTube Premium', amount: 8.49, currency: 'USD', day: 30, period: 'month' },
  { name: 'STRUM', amount: 100, currency: 'UAH', day: 22, period: 'month', note: 'донат' },
  { name: 'Getcontact', amount: 1.99, currency: 'USD', day: 5, period: 'month' },
  { name: 'iCloud+', amount: 0.99, currency: 'USD', day: 11, period: 'month' },
  { name: 'Telegram Premium', amount: 29.99, currency: 'USD', day: 9, month: 9, period: 'year' },
];
export const DEFAULT_BUDGET = [
  { name: 'Квартира', amount: 7000, cats: [] },
  { name: 'Садок', amount: 7200, cats: [] },
  { name: 'Садок · харчування', amount: 3600, cats: [] },
  { name: 'Бензин', amount: 4000, cats: ['АЗС', 'Бензин'] },
];

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function fresh() {
  return {
    v: 1,
    accounts: [], ops: [],
    subs: DEFAULT_SUBS.map(s => ({ id: uid(), ...s })),
    budget: DEFAULT_BUDGET.map(b => ({ id: uid(), paid: {}, ...b })),
    goals: [],
    settings: { salaryMin: 40000, hide: false, lock: null, mono: { token: '', cards: {}, last: 0 } },
    rates: { USD: 42, EUR: 48.5, date: null },
  };
}

export let S = fresh();
export async function load() {
  const d = await idbGet('state');
  if (d) S = Object.assign(fresh(), d);
  S.settings = Object.assign(fresh().settings, S.settings);
  // разові доповнення списку підписок у вже встановленому застосунку
  const mig = S.settings.migrated = S.settings.migrated || {};
  if (!mig.megogo) { if (!S.subs.some(x => /megogo|мегого/i.test(x.name))) S.subs.push({ id: uid(), name: 'Megogo', amount: 250, currency: 'UAH', day: 26, period: 'month' }); mig.megogo = 1; save(); }
  return S;
}
let saveT;
export function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => idbSet('state', S), 150);
}
export function replaceState(d) { S = Object.assign(fresh(), d); save(); }

// ---------- курси ----------
export function rate(cur) { return cur === 'UAH' ? 1 : (S.rates[cur] || 1); }
export const toUAH = (amt, cur) => amt * rate(cur);
export async function refreshRates() {
  try {
    const r = await fetch('https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json');
    const j = await r.json();
    for (const x of j) if (x.cc === 'USD' || x.cc === 'EUR') S.rates[x.cc] = x.rate;
    S.rates.date = j[0]?.exchangedate || new Date().toLocaleDateString('uk-UA');
    save();
    return true;
  } catch { return false; }
}
export async function rateOn(cur, dateISO) {
  if (cur === 'UAH') return 1;
  const key = cur + dateISO;
  S.rateCache = S.rateCache || {};
  if (S.rateCache[key]) return S.rateCache[key];
  try {
    const r = await fetch(`https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=${cur}&date=${dateISO.replace(/-/g, '')}&json`);
    const j = await r.json();
    if (j[0]?.rate) { S.rateCache[key] = j[0].rate; save(); return j[0].rate; }
  } catch {}
  return null;
}

// ---------- рахунки ----------
export const accById = id => S.accounts.find(a => a.id === id);
export function balance(accId, upTo) {
  let s = 0;
  for (const o of S.ops) if (o.acc === accId && !o.statOnly && (!upTo || o.date <= upTo)) s += o.amt; // statOnly — лише для статистики місяця
  return Math.round(s * 100) / 100;
}
export function activeAccounts() { return S.accounts.filter(a => !a.archived); }
export function capitalUAH(upTo) {
  let s = 0;
  for (const a of S.accounts) if (!a.archived) s += toUAH(balance(a.id, upTo), a.currency); // архівні не рахуємо
  return s;
}
export function currencySplit() {
  const by = { UAH: 0, USD: 0, EUR: 0 }, names = { UAH: [], USD: [], EUR: [] };
  for (const a of activeAccounts()) {
    const b = toUAH(balance(a.id), a.currency);
    if (Math.abs(b) < 1) continue;
    by[a.currency] = (by[a.currency] || 0) + b;
    names[a.currency]?.push(a.name);
  }
  const tot = Object.values(by).reduce((x, y) => x + y, 0) || 1;
  return Object.keys(by).filter(c => by[c] > 0).map(c => ({ cur: c, uah: by[c], pct: by[c] / tot, names: names[c] })).sort((a, b) => b.uah - a.uah);
}
export function yearly() {
  if (!S.ops.length) return [];
  const first = S.ops.reduce((m, o) => o.date < m ? o.date : m, '9999').slice(0, 4);
  const now = new Date().getFullYear();
  const out = [];
  for (let y = +first; y <= now; y++) out.push({ year: y, cap: capitalUAH(y === now ? undefined : `${y}-12-31`) });
  return out;
}

// ---------- фінансовий місяць (від зарплати) ----------
export const iso = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 10); };
export const today = () => iso(new Date());
// Початки фінансових місяців: 1-ше число, або вручну позначений день (замінює найближче 1-ше в межах 12 днів)
export function salaryDates() {
  const manual = [...new Set(S.settings.monthStarts || [])].sort();
  const first = S.ops.length ? S.ops.reduce((m, o) => o.date < m ? o.date : m, '9999') : today();
  const out = [...manual];
  const d = new Date(first.slice(0, 7) + '-01T12:00:00'); const end = new Date();
  while (d <= end) {
    const c = iso(d);
    if (!manual.some(m => Math.abs(new Date(m) - new Date(c)) / 864e5 <= 12)) out.push(c);
    d.setMonth(d.getMonth() + 1);
  }
  return out.sort();
}
// Повертає {start, end(включно або null), label}
export function monthPeriod(offset = 0) {
  const starts = salaryDates();
  const t = today();
  let idx = -1;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= t) idx = i;
  if (idx >= 0) {
    const i = idx + offset;
    if (i >= 0 && i < starts.length) {
      const end = starts[i + 1] ? iso(new Date(new Date(starts[i + 1]).getTime() - 864e5)) : null;
      return { start: starts[i], end, bySalary: (S.settings.monthStarts || []).includes(starts[i]), hasPrev: i > 0, hasNext: i < idx };
    }
  }
  // запасний варіант — календарний місяць
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + offset);
  const e = new Date(d); e.setMonth(e.getMonth() + 1); e.setDate(0);
  return { start: iso(d), end: offset < 0 ? iso(e) : null, bySalary: false, hasPrev: true, hasNext: offset < 0 };
}
// Рухи в/з банки Монобанку — це «відклав», а не дохід/витрата
export const isJar = o => /банк[уиі]\s*«|зняття банки|^Поповнення «|^На «|^З «/i.test(o.note || '') && o.src !== 'manual';
const inP = (o, p) => o.date >= p.start && (!p.end || o.date <= p.end);
// Перекази на свої картки/банки (з опису Моно)
export const OWN = /^(з|на|від)\s+(чорн|біл|гривнев|доларов|євро|долар|своєї|власн|банк|картки\s*\*)|банк[уиі]\s*«|зняття банки|між (своїми|власними)|^поповнення «|готівк|банкомат|atm/i;
export const mainAccounts = () => S.accounts.filter(a => a.main && !a.archived);
export function monthStats(p) {
  const mains = mainAccounts();
  if (mains.length) return mainStats(p, mains);
  let inc = 0, spent = 0, saved = 0; const cats = {};
  const m = S.settings.mono || {}; // рахунки-банки Моно: рух уже видно на картці, тут не дублюємо
  const jars = new Set(Object.entries(m.cards || {}).filter(([cid, a]) => a && m.info?.accounts?.find(x => x.id === cid)?.type === 'jar').map(([, a]) => a));
  for (const o of S.ops) {
    if (!inP(o, p) || o.src === 'saldo' || jars.has(o.acc)) continue;
    const a = accById(o.acc); if (!a) continue;
    const v = toUAH(o.amt, a.currency);
    if (o.type !== 'init' && o.type !== 'adjust' && isJar(o)) saved -= v;
    else if (o.type === 'income') inc += v;
    else if (o.type === 'expense') { spent -= v; const c = o.cat || 'Без категорії'; cats[c] = (cats[c] || 0) - v; }
    else if (o.type === 'transfer' && a.savings) saved += v;
  }
  return { inc, spent, saved, cats: Object.entries(cats).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]), ops: [] };
}
// Місяць лише по основних рахунках
function mainStats(p, mains) {
  const ids = new Set(mains.map(a => a.id));
  let inc = 0, spent = 0, saved = 0; const cats = {}, list = [];
  const ops = S.ops.filter(o => ids.has(o.acc) && inP(o, p) && o.src !== 'saldo' && o.type !== 'init' && o.type !== 'adjust');
  // переказ між двома основними: та сама дата, протилежна сума, інший основний рахунок (або спільний tid для ручних)
  const isInternal = o => ops.some(x => x !== o && x.acc !== o.acc && ((o.tid && x.tid === o.tid) ||
    (x.date === o.date && Math.abs(toUAH(x.amt, accById(x.acc).currency) + toUAH(o.amt, accById(o.acc).currency)) < Math.max(1, Math.abs(o.amt) * 0.02))));
  for (const o of ops) {
    const a = accById(o.acc), v = toUAH(o.amt, a.currency);
    let kind;
    if (o.type === 'expense') kind = 'spent';
    else if (isInternal(o)) kind = 'internal';
    else if (o.src === 'mono' && (isJar(o) || OWN.test(o.note || '') || o.own)) kind = 'saved'; // зі своїх заощаджень / готівкою на картку
    else if (o.type === 'income') kind = 'inc';
    else if (o.tid) { // ручний переказ на інший мій рахунок
      const other = S.ops.find(x => x.tid === o.tid && x !== o); const oa = other && accById(other.acc);
      kind = oa?.savings ? 'saved' : 'internal';
    } else if (isJar(o) || OWN.test(o.note || '') || o.own) kind = 'saved';
    else kind = o.amt < 0 ? 'spent' : 'inc'; // переказ людям = витрата, від людей = дохід
    if (kind === 'spent') { spent -= v; const c = o.type === 'expense' ? (o.cat || 'Без категорії') : 'Перекази людям'; cats[c] = (cats[c] || 0) - v; }
    else if (kind === 'inc') inc += v;
    else if (kind === 'saved') saved -= v;
    list.push({ ...o, kind, uah: v, accName: a.name });
  }
  // дохід, внесений вручну на НЕосновний рахунок (ЗП готівкою в заощадження) = отримав і відклав
  for (const o of S.ops) {
    if (o.type !== 'income' || o.src !== 'manual' || ids.has(o.acc) || !inP(o, p)) continue;
    const a = accById(o.acc); if (!a || a.archived) continue;
    const v = toUAH(o.amt, a.currency); inc += v; saved += v;
    list.push({ ...o, kind: 'incSaved', uah: v, accName: a.name });
  }
  const dayBefore = iso(new Date(new Date(p.start + 'T12:00:00').getTime() - 864e5));
  const rest = mains.reduce((s, a) => s + toUAH(balance(a.id, p.end || undefined), a.currency), 0); // минулий місяць — на кінець періоду
  const startBal = mains.reduce((s, a) => s + toUAH(balance(a.id, dayBefore), a.currency), 0);
  return { inc, spent, saved, rest, startBal, main: true, cats: Object.entries(cats).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]), ops: list.sort((a, b) => a.date < b.date ? 1 : -1) };
}
export function avgIncome(n = 6) {
  const starts = salaryDates();
  if (starts.length < 2) return 0;
  const vals = [];
  for (let i = Math.max(0, starts.length - 1 - n); i < starts.length - 1; i++) {
    const p = { start: starts[i], end: iso(new Date(new Date(starts[i + 1]).getTime() - 864e5)) };
    vals.push(monthStats(p).inc);
  }
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
}
export function savingsRateHistory(n = 6) {
  const out = [];
  for (let k = -n + 1; k <= 0; k++) {
    const p = monthPeriod(k); const m = monthStats(p);
    out.push({ p, rate: m.inc > 0 ? m.saved / m.inc : 0 });
  }
  return out;
}

// ---------- підписки ----------
export function subMonthlyUAH(s) { return toUAH(s.amount, s.currency) / (s.period === 'year' ? 12 : 1); }
export function activeSubs() { const t = today(); return S.subs.filter(s => !s.until || s.until >= t); }
export function nextCharge(s, from = new Date()) {
  const f = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  if (s.period === 'year') {
    for (let yy = f.getFullYear(); yy <= f.getFullYear() + 1; yy++) { const d = new Date(yy, (s.month || 1) - 1, s.day); if (d >= f) return d; }
    return null;
  }
  for (let k = 0; k < 3; k++) {
    const y = f.getFullYear(), m = f.getMonth() + k;
    const last = new Date(y, m + 1, 0).getDate();
    const d = new Date(y, m, Math.min(s.day, last));
    if (d >= f) return d;
  }
  return null;
}
export const daysUntil = d => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(new Date().toDateString())) / 864e5);

// ---------- бюджет ----------
export function budgetFact(item, p) {
  const key = p.start;
  if (item.paid?.[key]) return item.amount;
  if (!item.cats?.length) return 0;
  const cs = item.cats.map(c => c.toLowerCase());
  let s = 0;
  for (const o of S.ops) {
    if (o.type !== 'expense' || !inP(o, p)) continue;
    if (cs.includes((o.cat || '').toLowerCase())) s -= toUAH(o.amt, accById(o.acc)?.currency || 'UAH');
  }
  return s;
}
export function subsFact(p) {
  // підписки, дата списання яких уже настала в цьому періоді
  let s = 0; const t = today();
  for (const sub of activeSubs()) {
    const d = nextCharge(sub, new Date(p.start));
    if (d && iso(d) <= t && (!p.end || iso(d) <= p.end)) s += toUAH(sub.amount, sub.currency);
  }
  return s;
}

// ---------- курсова різниця ----------
export async function fxEffect(p) {
  // скільки капітал змінився лише через курс за період (на валютних залишках на початок періоду)
  let fx = 0, ok = true;
  for (const cur of ['USD', 'EUR']) {
    const r0 = await rateOn(cur, p.start);
    if (!r0) { ok = false; continue; }
    let bal = 0;
    for (const a of S.accounts) if (a.currency === cur) bal += balance(a.id, p.start);
    fx += bal * (rate(cur) - r0);
  }
  return ok ? fx : null;
}

// ---------- цілі ----------
export function goalProgress(g) {
  const saved = g.acc ? balance(g.acc) : (g.saved || 0);
  const accCur = g.acc ? accById(g.acc)?.currency : g.currency;
  const savedInGoalCur = toUAH(saved, accCur || g.currency) / rate(g.currency);
  return { saved: savedInGoalCur, pct: g.target ? Math.max(0, Math.min(1, savedInGoalCur / g.target)) : 0 };
}
export function avgMonthlySavedUAH() {
  const h = [];
  for (let k = -5; k <= 0; k++) h.push(monthStats(monthPeriod(k)).saved);
  const v = h.filter(x => x > 0);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}
