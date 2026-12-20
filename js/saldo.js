// Імпорт експорту Saldo (CSV, подвійний запис).
import { S, uid, save } from './store.js';

export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const ASSET = { BANK_ACCOUNTS: 'bank', CASH: 'cash', OTHER_ASSETS: 'asset' };
export const CAT_UA = {
  'Groceries': 'Продукти', 'Eating out': 'Кафе та ресторани', 'Transport': 'Транспорт', 'Digital': 'Цифрові сервіси',
  'Services': 'Послуги', 'Clothing': 'Одяг', 'Entertainment': 'Розваги', 'Health': "Здоров'я", 'Charity': 'Благодійність',
  'Home': 'Дім', 'Travel': 'Подорожі', 'Education': 'Освіта', 'Electronics': 'Електроніка', 'Bills': 'Комуналка',
  'Gifts': 'Подарунки', 'Fees': 'Комісії', 'Pets': 'Тварини', 'Uncategorised expense': 'Без категорії',
};

// Аналіз файлу без змін у даних — для екрана попереднього перегляду
export function analyze(rows) {
  const txns = new Map();
  for (const r of rows) { if (!txns.has(r['Transaction ID'])) txns.set(r['Transaction ID'], []); txns.get(r['Transaction ID']).push(r); }
  const accs = new Map(); const cats = new Set(); const curs = new Set(); let ops = 0, uncat = 0, exp = 0;
  let minD = '9999', maxD = '0000';
  for (const [, legs] of txns) {
    const others = legs.filter(l => !ASSET[l['Account Type']] && l['Account Type'] !== 'MONEY_ON_THE_WAY');
    for (const l of legs) {
      const t = l['Account Type'];
      if (!ASSET[t]) continue;
      const name = l['Account'].trim(), cur = l['Currency'];
      const key = name + '|' + cur;
      const s = l['Journal Type'] === 'DEBIT' ? 1 : -1;
      const a = accs.get(key) || { name, currency: cur, group: ASSET[t], bal: 0, archivedFlag: false, n: 0 };
      a.bal += s * parseFloat(l['Amount']); a.n++; if (l['Archived'] === '1') a.archivedFlag = true;
      accs.set(key, a); curs.add(cur); ops++;
      const d = l['Transaction Date'].slice(0, 10); if (d < minD) minD = d; if (d > maxD) maxD = d;
    }
    for (const o of others) if (o['Account Type'] === 'EXPENSES' && o['Account'] !== 'Balance correction') {
      exp++; if (o['Account'] === 'Uncategorised expense') uncat++; else cats.add(o['Account']);
    }
  }
  const list = [...accs.values()];
  return { txns, accs: list, cats: [...cats], curs: [...curs], ops, uncatPct: exp ? uncat / exp : 0, archived: list.filter(a => a.archivedFlag || Math.abs(a.bal) < 0.01).length, minD, maxD };
}

export function doImport(an, { archive = true } = {}) {
  // повторний імпорт замінює попередні дані з Saldo
  const oldSaldoAcc = new Set(S.accounts.filter(a => a.src === 'saldo').map(a => a.id));
  S.ops = S.ops.filter(o => o.src !== 'saldo');
  const keep = S.accounts.filter(a => !oldSaldoAcc.has(a.id) || S.ops.some(o => o.acc === a.id));
  const byKey = new Map();
  for (const a of keep) byKey.set(a.name + '|' + a.currency, a);
  for (const a of an.accs) {
    const k = a.name + '|' + a.currency;
    if (!byKey.has(k)) {
      const acc = { id: uid(), name: a.name, currency: a.currency, group: a.group, src: 'saldo',
        savings: /заощадж|збереж|банка/i.test(a.name), archived: false };
      byKey.set(k, acc);
    }
    const acc = byKey.get(k);
    acc.archived = archive && (Math.abs(a.bal) < 0.01);
  }
  S.accounts = [...byKey.values()];
  for (const [tid, legs] of an.txns) {
    const others = legs.filter(l => !ASSET[l['Account Type']]);
    let type = 'transfer', cat = null;
    const eq = others.find(o => o['Account Type'] === 'EQUITY');
    const ex = others.find(o => o['Account Type'] === 'EXPENSES');
    const inc = others.find(o => o['Account Type'] === 'INCOME');
    if (eq) type = 'init';
    else if ((ex && ex['Account'] === 'Balance correction') || (inc && inc['Account'] === 'Balance correction')) type = 'adjust';
    else if (ex) { type = 'expense'; cat = CAT_UA[ex['Account']] || ex['Account']; }
    else if (inc) { type = 'income'; cat = 'Дохід'; }
    for (const l of legs) {
      if (!ASSET[l['Account Type']]) continue;
      const acc = byKey.get(l['Account'].trim() + '|' + l['Currency']);
      const amt = (l['Journal Type'] === 'DEBIT' ? 1 : -1) * parseFloat(l['Amount']);
      S.ops.push({ id: uid(), tid: 's' + tid, date: l['Transaction Date'].slice(0, 10), acc: acc.id, amt, type, cat,
        note: (l['Notes'] || l['Description'] || '').replace(/^Initial balance$/, 'Початковий залишок'), src: 'saldo' });
    }
  }
  S.ops.sort((a, b) => a.date < b.date ? -1 : 1);
  save();
}
