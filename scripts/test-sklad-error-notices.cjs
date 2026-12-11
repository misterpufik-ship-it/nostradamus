const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('deploy/nostradamus-1503.ru/public_html/sklad/js/app.js', 'utf8');
const elements = new Map();
const element = id => elements.get(id) ?? (elements.set(id, {
  textContent: '', innerHTML: '', dataset: {}, classes: new Set(),
  classList: { toggle(name, on) { if (on) element(id).classes.add(name); else element(id).classes.delete(name); } },
}), elements.get(id));
const finding = { postingNumber: '<img src=x>', acceptedAt: '13:07', windowStart: '12:57', windowEnd: '13:17' };
const context = {
  formatTime: value => value, formatDateKey: value => value,
  formatterWorkDate: { format: () => '2026-12-11' },
  payrollStart: { value: '2026-12-07' }, fbsAuditFailed: false,
  currentFbsAudit: { stale: false, days: {
    '2026-12-06': [finding], '2026-12-07': [finding], '2026-12-20': [finding], '2026-12-21': [finding],
  } },
  shiftedDate: (key, n) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d; },
  toDateKey: d => d.toISOString().slice(0, 10),
  document: { querySelector: element },
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function escapeHtml('), source.indexOf('let lastGeoMarkup')), context);
vm.runInContext(source.slice(source.indexOf('function renderWorkErrors()'), source.indexOf('async function refreshFbsAudit()')), context);
context.renderWorkErrors();
assert.equal(element('#workErrorsLabel').textContent, 'Ошибки: 2');
assert(element('#workErrorsBtn').classes.has('has-errors'));
const html = element('#workErrorsList').innerHTML;
assert(html.includes('2026-12-07') && html.includes('2026-12-20'));
assert(!html.includes('2026-12-06') && !html.includes('2026-12-21'));
assert(!html.includes('<img') && html.includes('&lt;img'));
assert(!/<details[^>]*\sopen/.test(html));
context.payrollStart.value = '2027-01-04';
context.renderWorkErrors();
assert.equal(element('#workErrorsLabel').textContent, 'Ошибок нет');
assert(!element('#workErrorsBtn').classes.has('has-errors'));
context.fbsAuditFailed = true;
context.renderWorkErrors();
assert.equal(element('#workErrorsLabel').textContent, 'Проверка недоступна');
const geo = context.geoHistoryMarkup([{ date: '2026-12-07', employee: 'Test', arrivalTime: '10:00', leaveTime: '18:00' }], context.currentFbsAudit);
assert(geo.includes('ошибки ФБС: 1') && geo.includes('<h4>Ошибки</h4>'));
assert(geo.indexOf('<h4>Ошибки</h4>') < geo.lastIndexOf('</details>'));
assert(!/<details[^>]*\sopen/.test(geo));
console.log('PASS: exact two-week boundaries, period switching, badge highlight, failed check, collapsed per-date errors, escaping');
