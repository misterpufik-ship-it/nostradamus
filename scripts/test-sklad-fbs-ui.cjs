// Run the actual payroll renderer with a synthetic row, without touching production.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('deploy/nostradamus-1503.ru/public_html/sklad/js/app.js', 'utf8');
const renderer = source.slice(source.indexOf('function renderPayroll()'), source.indexOf('function payrollUrl('));
const trip = { dataset: { tripCount: '3' }, textContent: '' };
const cells = new Map();
const cell = key => cells.get(key) ?? (cells.set(key, { textContent: '' }), cells.get(key));
const row = {
  dataset: { payDay: '2026-06-01' },
  querySelector: key => key === '[data-trip-date]' ? trip : cell(key),
  querySelectorAll: () => [],
};
const week = {
  querySelectorAll: () => [row],
  querySelector: cell,
};
const context = {
  loadedStart: '2026-06-01', payrollRecords: [],
  dayWork: () => new Map(), hourlyRate: {}, payrollBonus: { checked: false }, autoBonus: 0,
  payrollExtra: {}, payrollDailySalary: {}, payrollTripRate: {},
  moneyInput: input => input === context.payrollTripRate ? 15000 : 0,
  payrollWeeks: { querySelectorAll: () => [week] },
  readPayrollDay: () => ({ kind: 'auto' }), payrollDayLabels: { auto: 'По отметкам' },
  calculatePayrollDay: () => ({ worked: 9 * 3600000, pay: 180000 }),
  rubles: new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' }),
  formatDuration: () => '9 ч 00 мин',
  document: { querySelector: () => ({ innerHTML: '' }) },
};
vm.createContext(context);
vm.runInContext(renderer, context);
assert.equal(context.renderPayroll(), 231750); // (1800 + 3 * 150) * 1.03
assert.match(trip.textContent, /^3 × /);
trip.dataset.tripCount = '1';
assert.equal(context.renderPayroll(), 200850); // legacy one-trip day
console.log('PASS: actual payroll renderer multiplies quantity; legacy one-trip total unchanged');
