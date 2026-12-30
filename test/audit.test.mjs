// Regressions found in an audit of the money logic. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../src/state.js';
import { newDay } from '../src/core/dates.js';
import { blank, cleanPlan } from '../src/data/clean.js';
import { folderDb } from '../src/data/storage.js';
import { acct } from '../src/model/accounts.js';
import { sim } from '../src/model/debt.js';
import { hsaYear } from '../src/model/hsa.js';
import { cashNow, keepPaid } from '../src/model/project.js';
import { moveMoney, srcFor, xAvail } from '../src/model/transfers.js';
import { csvRows, guessColumns, parseCSV, parseDate } from '../src/import/parse.js';

// the views reach modules that add listeners to the window as they load
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.document ??= { addEventListener() {} };
const { topSeries } = await import('../src/views/trends.js');
const { vDebt } = await import('../src/views/debt.js');

const day = iso => { state.TODAY = iso; const [y, m, d] = iso.split('-').map(Number); state.now = new Date(y, m - 1, d); state.view = { y, m: m - 1 }; };
const plan = (p, tx) => { state.plan = { ...blank(), ...p }; state.tx = tx || {}; };
const pay = key => { state.plan.done[key] = 1; keepPaid(); };
const chk = x => ({ id: 'chk', name: 'Checking', type: 'checking', bal: 1000, upd: '2026-11-05', updAt: 100, ...x });

test('a paid card statement stays paid after the month turns or the next statement is entered', () => {
  day('2026-11-21');
  const card = { id: 'cc', name: 'Visa', type: 'credit', bal: 600, stmt: 600, dueDay: 20, duedate: '2026-11-20', payfrom: 'chk' };
  plan({ accounts: [chk(), card] });
  pay('out:c-cc:2026-11-20');
  assert.equal(cashNow(acct('chk')), 400);
  Object.assign(acct('cc'), { stmt: 50, duedate: '2026-12-20' });
  assert.equal(cashNow(acct('chk')), 400, 'the next statement does not bring the money back');
  day('2026-12-02');
  assert.equal(cashNow(acct('chk')), 400, 'nor does a new month');
});

test('a card payment checked off and then recorded as a transfer is taken once', () => {
  day('2026-11-21');
  plan({ accounts: [chk(), { id: 'cc', name: 'Visa', type: 'credit', bal: 600, stmt: 600, dueDay: 20, duedate: '2026-11-20', payfrom: 'chk' }] });
  pay('out:c-cc:2026-11-20');
  const undo = moveMoney('chk', 'cc', 600);
  assert.equal(cashNow(acct('chk')), 400);
  keepPaid();
  assert.equal(cashNow(acct('chk')), 400);
  undo();
  assert.equal(cashNow(acct('chk')), 400, 'undo leaves the checked-off payment');
  assert.equal(acct('cc').stmt, 600);
});

test('a bill paid ahead of next month, and one deleted after it was paid, both count', () => {
  day('2026-11-30');
  plan({ accounts: [chk()], bills: [{ id: 'rent', name: 'Rent', amt: 300, freq: 'monthly', date: '2026-01-01', acct: 'chk' }] });
  pay('out:rent:2026-12-01');
  assert.equal(cashNow(acct('chk')), 700);
  state.plan.bills = [];
  assert.equal(cashNow(acct('chk')), 700);
  delete state.plan.done['out:rent:2026-12-01']; keepPaid();
  assert.equal(cashNow(acct('chk')), 1000, 'unchecked: not paid');
});

test('a transfer looks at what a cash account holds now', () => {
  day('2026-11-18');
  plan({ accounts: [chk(), { id: 'sav', name: 'Savings', type: 'savings', bal: 900, upd: '2026-11-05' }] },
    { '2026-11': { items: [{ id: 'a', date: '2026-11-10', desc: 'TV', amt: -800, cat: 'Shopping', acct: 'sav', tag: '' }] } });
  assert.equal(xAvail(acct('sav')), 100);
  assert.equal(srcFor({ acct: 'chk', amount: 500 }), undefined, 'the money is already spent');
});

test('debt that never gets paid off', () => {
  day('2026-11-18');
  const loan = { id: 'l', name: 'Loan', type: 'loan', bal: 10000, apr: 24, min: 100 };
  plan({ accounts: [loan] });
  assert.equal(sim(0, 'avalanche', false).last, null);
  assert.match(String(vDebt()), /More than 50 years/);
  state.plan.extra = 500;
  const page = String(vDebt());
  assert.doesNotMatch(page, /Infinity|NaN|undefined|sooner/);
  plan({ accounts: [loan, { id: 'm', name: 'Small', type: 'loan', bal: 100, apr: 5, min: 50 }] });
  assert.equal(sim(0, 'avalanche', false).last, null, 'one paid off is not debt-free');
  assert.match(String(vDebt()), />Loan</, 'the unpaid one is listed');
});

test('HSA: contributions between the recorded total and this month count', () => {
  day('2026-11-18');
  plan({ accounts: [{ id: 'h', type: 'hsa', bal: 0, contrib: 100, cfreq: 'monthly', cdate: '2026-01-10', ytd: 100, ytdOn: '2026-01-15' }] });
  assert.equal(hsaYear(acct('h')).total, 1200);
});

test('Trends keeps a category called Other in the chart', () => {
  const d = by => ({ m: '2026-11', by, tags: {}, n: 1, total: 0, all: by, allTotal: 0 });
  for (const by of [{ A: 50, Other: 40 }, { A: 60, Other: 50, B: 40, C: 30, D: 20, E: 10 }]) {
    const S = topSeries([d(by)]), sum = Object.values(by).reduce((s, v) => s + v, 0);
    assert.equal(new Set(S.names).size, S.names.length);
    assert.ok(S.names.length <= 5);
    assert.equal(S.names.reduce((s, n) => s + S.val(d(by), n), 0), sum);
  }
});

test('CSV with "Debit Amount" and "Credit Amount" keeps the money in', () => {
  const raw = parseCSV('Date,Description,Debit Amount,Credit Amount\n03/01/2026,Shop,20.00,\n03/02/2026,Pay,,100\n'), g = guessColumns(raw);
  assert.deepEqual(csvRows(raw.slice(1), g.map, g.sign, 'mdy').map(r => r.amt), [-20, 100]);
});

test('dates: no year is not 2001, and an impossible date in a backup is dropped', () => {
  assert.equal(parseDate('Mar 5'), null);
  assert.equal(parseDate('Mar 5, 2001'), '2001-03-05');
  const p = Object.assign(blank(), { bills: [{ id: 'b', name: 'B', amt: 1, freq: 'monthly', date: '2026-99-99' }], kickoff: '2026-13-01' });
  cleanPlan(p);
  assert.deepEqual([p.bills[0].date, p.kickoff], ['', '']);
});

test('a new month moves the month shown only if it was the current one', () => {
  day('2020-01-31'); newDay();
  const n = new Date();
  assert.deepEqual(state.view, { y: n.getFullYear(), m: n.getMonth() });
  day('2020-01-31'); state.view = { y: 2019, m: 5 }; newDay();
  assert.deepEqual(state.view, { y: 2019, m: 5 });
});

test('shared folder: a file that cannot be read is not treated as missing', async () => {
  const db = folderDb({ read: async () => { throw new Error('EPERM'); } });
  await assert.rejects(db.doc('x/plan').get());
  assert.equal((await folderDb({ read: async () => null }).doc('x/plan').get()).exists, false);
  assert.equal((await folderDb({ read: async () => '{half' }).doc('x/plan').get()).exists, false);
});
