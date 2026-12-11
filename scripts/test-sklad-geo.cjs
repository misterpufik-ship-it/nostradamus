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
