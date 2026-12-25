const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('deploy/nostradamus-1503.ru/public_html/sklad/js/app.js', 'utf8');
const context = {
  formatTime: value => value || '-',
  formatDateKey: value => value,
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function escapeHtml('), source.indexOf('let lastGeoMarkup')), context);
const geo = { label: 'Сохранённый адрес <script>alert(1)</script>', latitude: 60, longitude: 30 };
const record = {
  date: '2026-12-10', employee: '<img src=x onerror=alert(1)>',
  arrivalTime: '2026-12-10T09:00:00+03:00', arrivalGeo: geo,
  leaveTime: '2026-12-10T18:00:00+03:00', leaveGeo: { ...geo, label: 'Другой адрес' },
};
const records = [record, { ...record, date: '2026-12-11', leaveTime: null, leaveGeo: null },
  { ...record, arrivalGeo: { label: 'Старый адрес', latitude: null, longitude: null }, leaveGeo: null }];
const snapshot = JSON.stringify(records);
const html = context.geoHistoryMarkup(records);
assert.equal((html.match(/<details /g) || []).length, 2);
assert(html.indexOf('data-geo-day="2026-12-11"') < html.indexOf('data-geo-day="2026-12-10"'));
assert(html.includes('записей: 2'));
assert(!/<details[^>]*\sopen(?:\s|>)/.test(html));
assert(html.includes('Приход') && html.includes('Уход'));
assert(html.includes('Координаты: 60.000000, 30.000000'));
assert(html.includes('https://maps.google.com/?q=60,30'));
assert(html.includes('Другой адрес') && html.includes('Старый адрес'));
assert(html.includes('Уход ещё не отмечен.') && html.includes('Геопозиция не сохранена'));
assert(!html.includes('<script>') && !html.includes('<img'));
assert(!html.includes('undefined') && !html.includes('NaN'));
assert.equal(JSON.stringify(records), snapshot);
assert(!context.renderGeo({ label: 'x', latitude: '" onmouseover="alert(1)', longitude: 30 }).includes('<a'));
assert(context.renderGeo({ label: '', latitude: 0, longitude: 0 }).includes('?q=0,0'));
assert(context.geoHistoryMarkup([]).includes('отметок пока нет'));
console.log('PASS: day grouping/order; collapsed details; saved addresses/coordinates/maps; missing geo; escaping; no record mutations');

const approved = '14 литР, Репищева улица, округ Юнтолово, Санкт-Петербург, Северо-Западный федеральный округ, 197349, Россия';
assert(context.isWarehouseAddress(approved));
assert(context.isWarehouseAddress('г. Санкт-Петербург, ул. Репищева, д. 14 лит. Р'));
assert(context.isWarehouseAddress('САНКТ-ПЕТЕРБУРГ, РЕПИЩЕВА УЛИЦА, 14 ЛИТЕРА Р'));
for (const label of ['14 литР, Вербная улица, Санкт-Петербург', '15 литР, Репищева улица, Санкт-Петербург',
  '114 литР, Репищева улица, Санкт-Петербург', '14 литА, Репищева улица, Санкт-Петербург',
  '14, Репищева улица, Санкт-Петербург', '14 литР, Репищева улица, Москва', '60.0248, 30.27622']) {
  assert(!context.isWarehouseAddress(label), label);
}
const normal = { ...record, arrivalGeo: { ...geo, label: approved }, leaveGeo: { ...geo, label: approved } };
assert.equal(context.geoAddressFindings([normal]).length, 0);
const ignored = { ...record, date: '2026-12-08' };
assert.equal(context.geoAddressFindings([ignored]).length, 0);
assert.equal(context.geoAddressFindings([{ ...record, date: '2027-12-08' }]).length, 2);
assert.equal(context.geoAddressFindings([{ ...normal, leaveTime: null, leaveGeo: null }]).length, 0);
const absent = context.geoAddressFindings([{ ...normal, leaveGeo: null }]);
assert.equal(absent.length, 1);
assert.match(absent[0].reason, /проверить нельзя/);
assert(context.geoHistoryMarkup([ignored]).includes('не проверяется'));
assert(context.geoHistoryMarkup([record]).includes('проверьте адрес'));
assert(!context.geoFindingsMarkup(context.geoAddressFindings([record])).includes('<script>'));

let opens = 0;
context.geoNotice = { hidden: true };
context.geoNoticeDialog = {
  open: false,
  showModal() { this.open = true; opens++; },
  close() { this.open = false; },
};
const noticeText = { textContent: '' }, noticeList = { innerHTML: '' };
context.document = { querySelector: selector => selector === '#geoNoticeText' ? noticeText : noticeList };
vm.runInContext(source.slice(source.indexOf('let lastGeoMarkup'), source.indexOf('function renderGeoHistory(')), context);
context.renderGeoNotice([normal, ignored]);
assert.equal(opens, 0);
context.renderGeoNotice([record, ignored]);
assert.equal(opens, 1);
assert(!context.geoNotice.hidden);
assert(noticeText.textContent.includes('2026-12-10'));
assert(!noticeText.textContent.includes('2026-12-08'));
context.geoNoticeDialog.close();
context.renderGeoNotice([record, ignored]);
assert.equal(opens, 1); // no repeated modal on the 30-second refresh
context.renderGeoNotice([{ ...record, date: '2026-12-11' }, ignored]);
assert.equal(opens, 2);
context.renderGeoNotice([normal, ignored]);
assert(context.geoNotice.hidden && !context.geoNoticeDialog.open);
context.geoNotice = null;
context.renderGeoNotice([record]); // worker page never opens the admin dialog
assert.equal(opens, 2);
console.log('PASS: accepted warehouse; formatting variants; street/house/city mismatch; exact date exclusion; missing address; dialog lifecycle and role guard');

context.geoDays = { innerHTML: '', querySelectorAll: () => [] };
context.dateFilter = { min: '2026-12-07', max: '2026-12-20' };
context.currentFbsAudit = null;
vm.runInContext(source.slice(source.indexOf('function renderGeoHistory('), source.indexOf('function renderWorkErrors(')), context);
const boundaryRecords = ['2026-12-06', '2026-12-07', '2026-12-20', '2026-12-21'].map(date => ({ ...record, date }));
context.renderGeoHistory(boundaryRecords);
assert.deepEqual([...context.geoDays.innerHTML.matchAll(/data-geo-day="([^"]+)"/g)].map(match => match[1]), ['2026-12-20', '2026-12-07']);
context.dateFilter = { min: '2026-12-21', max: '2027-01-03' };
context.renderGeoHistory(boundaryRecords);
assert.deepEqual([...context.geoDays.innerHTML.matchAll(/data-geo-day="([^"]+)"/g)].map(match => match[1]), ['2026-12-21']);
console.log('PASS: marks history follows period changes and includes both boundaries');
