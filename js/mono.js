// Monobank personal API (лише читання). Ліміт: 1 запит на 60 с.
import { S, uid, save, balance, OWN } from './store.js';

const API = 'https://api.monobank.ua';
const CUR = { 980: 'UAH', 840: 'USD', 978: 'EUR' };

export const MCC = [
  [[5411, 5412, 5422, 5441, 5451, 5462, 5499], 'Продукти'],
  [[5811, 5812, 5813, 5814], 'Кафе та ресторани'],
  [[5541, 5542, 5983, 5172], 'АЗС'],
  [[4121], 'Таксі'],
  [[4111, 4112, 4131, 4784, 7523], 'Транспорт'],
  [[5912, 8011, 8021, 8031, 8041, 8042, 8043, 8049, 8050, 8062, 8071, 8099], "Здоров'я"],
  [[5611, 5621, 5631, 5641, 5651, 5655, 5661, 5681, 5691, 5697, 5698, 5699, 5931, 5948], 'Одяг і взуття'],
  [[4814, 4816, 4899, 5815, 5816, 5817, 5818, 7372], 'Цифрові сервіси'],
  [[4900], 'Комуналка'],
  [[5200, 5211, 5231, 5251, 5261, 5712, 5713, 5714, 5718, 5719, 5722], 'Дім'],
  [[5732, 5734, 5045, 5946], 'Електроніка'],
  [[7832, 7841, 7911, 7922, 7929, 7932, 7933, 7941, 7991, 7992, 7996, 7997, 7998, 7999], 'Розваги'],
  [[3000, 4511, 4722, 7011, 3500], 'Подорожі'],
  [[5641, 5945, 8211, 8220, 8241, 8244, 8249, 8299, 8351], 'Діти та освіта'],
  [[5995, 742], 'Тварини'],
  [[8398], 'Благодійність'],
  [[5977, 7230, 7297, 7298], 'Краса'],
];
export function mccCat(mcc) {
  for (const [list, name] of MCC) if (list.includes(mcc)) return name;
  if (mcc >= 3000 && mcc <= 3999) return 'Подорожі';
  return 'Інше';
}
const TRANSFER_MCC = [4829, 6010, 6011, 6012, 6538, 6540];

async function call(path) {
  const r = await fetch(API + path, { headers: { 'X-Token': S.settings.mono.token } });
  if (r.status === 429) throw new Error('Монобанк просить зачекати хвилину (ліміт запитів).');
  if (r.status === 403 || r.status === 401) throw new Error('Токен не підходить. Перевір його на api.monobank.ua.');
  if (!r.ok) throw new Error('Монобанк відповів помилкою ' + r.status);
  return r.json();
}
export async function clientInfo() {
  const j = await call('/personal/client-info');
  const cards = (j.accounts || []).map(a => ({ id: a.id, type: a.type, currency: CUR[a.currencyCode] || String(a.currencyCode), mask: (a.maskedPan?.[0] || '').slice(-4),
    balance: (a.balance - (a.creditLimit || 0)) / 100, iban: a.iban })); // свої гроші = баланс мінус кредитний ліміт
  const jars = (j.jars || []).map(a => ({ id: a.id, type: 'jar', currency: CUR[a.currencyCode] || String(a.currencyCode), mask: '', title: a.title, balance: a.balance / 100 }));
  S.settings.mono.info = { name: j.name, accounts: [...cards, ...jars] };
  S.settings.mono.infoAt = Date.now();
  save();
  return S.settings.mono.info;
}
// Звірка балансів прив'язаних рахунків із банком (один запит, без виписок)
export function reconcile(info = S.settings.mono.info) {
  const m = S.settings.mono; const d = new Date().toISOString().slice(0, 10);
  for (const [cid, accId] of Object.entries(m.cards || {})) {
    const c = accId && info?.accounts.find(a => a.id === cid); if (!c) continue;
    const diff = Math.round((c.balance - balance(accId)) * 100) / 100;
    if (Math.abs(diff) >= 0.01) S.ops.push({ id: uid(), src: 'mono', acc: accId, amt: diff, type: 'adjust', date: d, note: 'Звірка з Монобанком' });
  }
  save();
}
// Вхідний переказ — дохід, якщо він не зі своїх карток/банок
const isOwn = (t, name) => OWN.test(t.description || '') || (name && t.counterName && t.counterName.trim().toLowerCase() === name.trim().toLowerCase());
export function reclassify() {
  for (const o of S.ops) if (o.src === 'mono' && o.type === 'transfer' && o.amt > 0 && !o.own && !OWN.test(o.note || '')) { o.type = 'income'; o.cat = 'Дохід'; }
}
const wait = ms => new Promise(r => setTimeout(r, ms));

// Синхронізація: client-info + виписка по кожній прив'язаній картці (з паузами через ліміт)
// Синхронізація: баланси одразу, виписки по черзі з паузами (ліміт банку 1 запит/хв).
// Можна переривати: що не встигли — догрузиться наступного разу.
const FRESH = 10 * 60e3;
async function stmtSlot() { // чекаємо, поки мине хвилина з попереднього запиту виписки
  const m = S.settings.mono, left = (m.lastStmtAt || 0) + 61000 - Date.now();
  if (left > 0) await wait(left);
  m.lastStmtAt = Date.now(); save();
}
export async function sync(onStep = () => {}, { force = false } = {}) {
  const m = S.settings.mono;
  if (!m.token) throw new Error('Спершу встав токен.');
  onStep('баланси…', 0, 0);
  const info = (!force && m.info && Date.now() - (m.infoAt || 0) < 61000) ? m.info : await clientInfo();
  reconcile(info); // баланси правильні одразу
  const isMain = id => S.accounts.find(a => a.id === id)?.main;
  const links = Object.entries(m.cards).filter(([cid, acc]) => acc && info.accounts.some(a => a.id === cid))
    .filter(([cid]) => force || Date.now() - (m.lastByCard?.[cid] || 0) * 1000 > FRESH) // свіжі пропускаємо — так і «продовжуємо з того ж місця»
    .sort(([, a], [, b]) => (isMain(b) ? 1 : 0) - (isMain(a) ? 1 : 0)); // спершу основні
  for (let i = 0; i < links.length; i++) {
    const [cardId, accId] = links[i];
    const card = info.accounts.find(a => a.id === cardId);
    const now = Math.floor(Date.now() / 1000);
    const from = Math.max(m.lastByCard?.[cardId] || (now - 31 * 86400), now - 31 * 86400 + 3600);
    onStep(`виписки ${i + 1}/${links.length}`, i, links.length);
    await stmtSlot();
    const items = await call(`/personal/statement/${cardId}/${from}/${now}`);
    const have = new Set(S.ops.filter(o => o.src === 'mono').map(o => o.mid));
    for (const t of items) {
      if (have.has(t.id)) continue;
      const amt = t.amount / 100;
      const own = card.type === 'jar' || isOwn(t, info.name);
      let type = TRANSFER_MCC.includes(t.mcc) ? 'transfer' : amt > 0 ? 'income' : 'expense';
      if (type === 'transfer' && amt > 0 && !own) type = 'income'; // переказ від інших = дохід
      if (card.type === 'jar') type = 'transfer';
      S.ops.push({ id: uid(), mid: t.id, src: 'mono', acc: accId, amt, type, own: own || undefined,
        cat: type === 'expense' ? mccCat(t.mcc) : type === 'income' ? 'Дохід' : 'Переказ',
        date: new Date(t.time * 1000).toISOString().slice(0, 10), note: t.description || '' });
    }
    m.lastByCard = m.lastByCard || {}; m.lastByCard[cardId] = now;
    reconcile(info);
    reclassify();
    S.ops.sort((a, b) => a.date < b.date ? -1 : 1);
    save();
    onStep(`виписки ${i + 1}/${links.length}`, i + 1, links.length, true);
  }
  m.last = Date.now();
  save();
}
