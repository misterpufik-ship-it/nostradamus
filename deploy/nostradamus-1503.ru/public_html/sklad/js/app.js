const WORKDAY_MS = 9 * 60 * 60 * 1000;
const BALANCE_RESET_AT = new Date("2026-06-01T00:00:00+03:00");
const API_BASE = "api";

const finishDayBtn = document.querySelector("#finishDayBtn");
const finishDayDialog = document.querySelector("#finishDayDialog");
let dayClosed = false;
let currentFbsAudit = null;
let fbsAuditFailed = false;
document.querySelector("#workErrorsBtn")?.addEventListener("click", () => {
  const dialog = document.querySelector("#workErrorsDialog");
  if (dialog && !dialog.open) dialog.showModal();
});

const arrivalBtn = document.querySelector("#arrivalBtn");
const leaveBtn = document.querySelector("#leaveBtn");
const employeeName = document.querySelector("#employeeName");
const saveEmployeeName = document.querySelector("#saveEmployeeName");
const fbsDelivery = document.querySelector("#fbsDelivery");
const fbsCount = document.querySelector("#fbsCount");
const saveFbsDelivery = document.querySelector("#saveFbsDelivery");
const fbsStatus = document.querySelector("#fbsStatus");
const employeeNameStatus = document.querySelector("#employeeNameStatus");
const skladToast = document.querySelector("#skladToast");
let toastTimer;

function showToast(message) {
  clearTimeout(toastTimer);
  skladToast.textContent = message;
  toastTimer = setTimeout(() => { skladToast.textContent = ""; }, 3200);
}
const statusText = document.querySelector("#statusText");
const recordsBody = document.querySelector("#recordsBody");
const geoDays = document.querySelector("#geoDays");
const geoNotice = document.querySelector("#geoNotice");
const geoNoticeDialog = document.querySelector("#geoNoticeDialog");
document.querySelector("#showGeoNotice")?.addEventListener("click", () => {
  if (geoNoticeDialog && !geoNoticeDialog.open) geoNoticeDialog.showModal();
});
const dateFilter = document.querySelector("#dateFilter");
const clearDayBtn = document.querySelector("#clearDayBtn");
const todayLabel = document.querySelector("#todayLabel");
const workedToday = document.querySelector("#workedToday");
const underTime = document.querySelector("#underTime");
const overTime = document.querySelector("#overTime");

const formatterDate = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "long",
  year: "numeric",
});

const formatterWorkDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" });

const formatterTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

if (todayLabel) todayLabel.textContent = formatDateKey(formatterWorkDate.format(new Date()));
dateFilter.value = formatterWorkDate.format(new Date());

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.error || "Ошибка сохранения данных.");
    error.code = data.code;
    if (data.code === "VPN_BLOCKED") {
      document.querySelector("#vpnBlockedDialog").showModal();
    }
    throw error;
  }

  return data;
}

async function loadRecords(dateKey) {
  const data = await requestJson(`${API_BASE}/records?date=${encodeURIComponent(dateKey)}`);
  return data.records || [];
}

async function loadAllRecords() {
  const data = await requestJson(`${API_BASE}/records`);
  return data.records || [];
}

function setStatus(message, type = "info") {
  statusText.textContent = message;
  statusText.classList.toggle("is-error", type === "error");
}

function toDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDuration(ms) {
  const safeMs = Math.max(0, ms);
  const totalMinutes = Math.floor(safeMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours} ч ${String(minutes).padStart(2, "0")} мин`;
}

function formatDateKey(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return formatterDate.format(new Date(year, month - 1, day));
}

function formatTime(isoValue) {
  return isoValue ? formatterTime.format(new Date(isoValue)) : "-";
}

function settingsUrl(date) {
  return `${API_BASE}/settings?date=${encodeURIComponent(date)}`;
}

let settingsRequest = 0;

async function loadSettings(date) {
  const request = ++settingsRequest;
  fbsDelivery.checked = false;
  fbsDelivery.disabled = true;
  fbsCount.value = "1";
  fbsCount.disabled = true;
  if (saveFbsDelivery) saveFbsDelivery.disabled = true;
  fbsStatus.textContent = "";
  try {
    const { name, fbs, fbsCount: count = 1, fbsEditable, todayClosed } = await requestJson(settingsUrl(date));
    if (request !== settingsRequest) return;
    if (employeeName?.disabled && saveEmployeeName.disabled) {
      employeeName.value = name;
      employeeName.disabled = false;
      saveEmployeeName.disabled = false;
    }
    fbsDelivery.checked = fbs;
    fbsCount.value = String(count);
    dayClosed = todayClosed;
    if (finishDayBtn) {
      finishDayBtn.disabled = dayClosed;
      arrivalBtn.disabled = dayClosed;
      leaveBtn.disabled = dayClosed;
      if (dayClosed) setStatus("Рабочий день завершён. Данные зафиксированы.");
    }
    if (saveFbsDelivery && fbsEditable) {
      fbsDelivery.disabled = false;
      fbsCount.disabled = false;
      saveFbsDelivery.disabled = false;
    } else if (saveFbsDelivery) {
      fbsStatus.textContent = "Отметку ФБС можно менять только за сегодня (по Москве).";
    } else {
      fbsStatus.textContent = fbs ? "Доставка ФБС отмечена" : "Доставка ФБС не отмечена";
    }
  } catch (error) {
    if (request === settingsRequest) fbsStatus.textContent = error.message;
  }
}

saveEmployeeName?.addEventListener("click", async () => {
  saveEmployeeName.disabled = true;
  try {
    const { name } = await requestJson(settingsUrl(dateFilter.value), {
      method: "POST",
      body: JSON.stringify({ name: employeeName.value }),
    });
    employeeName.value = name;
    employeeNameStatus.textContent = "";
    showToast("Имя сохранено");
  } catch (error) {
    employeeNameStatus.textContent = error.message;
  } finally {
    saveEmployeeName.disabled = false;
  }
});

saveFbsDelivery?.addEventListener("click", async () => {
  const date = dateFilter.value;
  const checked = fbsDelivery.checked;
  const count = Number(fbsCount.value);
  const request = ++settingsRequest;
  saveFbsDelivery.disabled = true;
  fbsDelivery.disabled = true;
  fbsCount.disabled = true;
  try {
    const { fbs, fbsCount: savedCount } = await requestJson(settingsUrl(date), {
      method: "POST",
      body: JSON.stringify({ fbs: checked, fbsCount: count }),
    });
    if (request !== settingsRequest) return;
    fbsDelivery.checked = fbs;
    fbsCount.value = String(savedCount);
    fbsStatus.textContent = "";
    showToast("Доставка ФБС сохранена");
    await refreshPayrollTrips();
  } catch (error) {
    if (request === settingsRequest) fbsStatus.textContent = error.message;
  } finally {
    if (request === settingsRequest) {
      saveFbsDelivery.disabled = false;
      fbsDelivery.disabled = false;
      fbsCount.disabled = false;
    }
  }
});

function requestPosition(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function getGeoPosition() {
  if (!window.isSecureContext || !navigator.geolocation) {
    throw new Error("Геопозиция недоступна в этом браузере. Откройте страницу в обычной вкладке по HTTPS.");
  }

  let position;
  try {
    position = await requestPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 0 });
  } catch (error) {
    if (error.code === 1) {
      throw error;
    }
    position = await requestPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }

  const latitude = Number(position.coords.latitude.toFixed(6));
  const longitude = Number(position.coords.longitude.toFixed(6));
  return { latitude, longitude };
}

async function requireGeoPosition(actionName, purpose = "arrival", operation = purpose) {
  setStatus("Проверяю подключение…");
  let checkingPosition = false;
  try {
    await requestJson(`${API_BASE}/connection?purpose=${purpose}`);
    setStatus(`Получаю геопозицию ${actionName}…`);
    checkingPosition = true;
    return await getGeoPosition();
  } catch (error) {
    if (checkingPosition) {
      const reason = ({ 1: "geo_denied", 2: "geo_unavailable", 3: "geo_timeout" })[error.code] || "geo_unsupported";
      requestJson("api.php?action=client-error", {
        method: "POST", body: JSON.stringify({ operation, reason }),
      }).catch(() => {});
    }
    const messages = {
      1: "Доступ к геопозиции заблокирован. Проверьте разрешения сайта и службы геолокации в настройках устройства.",
      2: "Устройство не смогло определить координаты. Включите службы геолокации и попробуйте снова.",
      3: "Устройство не успело определить координаты. Попробуйте ещё раз там, где лучше сигнал.",
    };
    setStatus(messages[error.code] || error.message || "Не удалось получить координаты.", "error");
    return null;
  }
}

function getOpenRecord(records, employee, dateKey) {
  return records.find((record) => record.employee === employee && record.date === dateKey && !record.leaveTime);
}

function calculateWorked(record) {
  if (!record.arrivalTime || !record.leaveTime) {
    return 0;
  }

  return Math.max(0, new Date(record.leaveTime) - new Date(record.arrivalTime));
}

const workerPayroll = document.querySelector("#payroll")?.dataset.view === "worker";
const payrollStart = document.querySelector("#payrollStart");
const payrollForm = document.querySelector("#payrollForm");
const payrollInputs = document.querySelector("#payrollInputs");
const payrollStatus = document.querySelector("#payrollStatus");
const payrollResult = document.querySelector("#payrollResult");
const payrollWeeks = document.querySelector("#payrollWeeks");
const hourlyRate = document.querySelector("#hourlyRate");
const payrollBonus = document.querySelector("#payrollBonus");
const payrollBonusAmount = document.querySelector("#payrollBonusAmount");
const payrollBonusNote = document.querySelector("#payrollBonusNote");
let autoBonus = 0;
let legacyBonus = 0;
const payrollTripRate = document.querySelector("#payrollTripRate");
const payrollExtra = document.querySelector("#payrollExtra");
const payrollDailySalary = document.querySelector("#payrollDailySalary");
const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const weekday = new Intl.DateTimeFormat("ru-RU", { weekday: "long" });
let payrollRecords = null;
let loadedStart = "";
let payrollRequest = 0;

function shiftedDate(key, offset) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day + offset);
}

function moneyInput(input, optional = false) {
  const value = input.value.trim();
  if (optional && !value) return 0;
  if (!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value.replace(",", ".")) * 100);
}

function dayWork(records) {
  const durations = new Map();
  for (const record of records) {
    const worked = calculateWorked(record);
    if (worked > 0) durations.set(record.date, (durations.get(record.date) ?? 0) + worked);
  }
  return durations;
}

const payrollDayLabels = { auto: "По отметкам", work: "Ручные часы", sick: "Больничный", vacation: "Отпуск" };

function dayEditor(override) {
  const { kind = "auto", mode = "percent", value } = override ?? {};
  const choices = Object.entries(payrollDayLabels).map(([key, label]) =>
    `<option value="${key}" ${kind === key ? "selected" : ""}>${label}</option>`,
  ).join("");
  return `<details class="payroll-day-editor"><summary data-day-label>${payrollDayLabels[kind]}</summary>
    <label>Тип дня<select data-day-kind>${choices}</select></label>
    <label data-field="work" hidden>Часы<input data-day-value="work" type="text" inputmode="decimal" maxlength="5"
      placeholder="Например, 7,5" value="${kind === "work" ? value / 100 : ""}"></label>
    <label data-field="absence" hidden>Оплата<select data-day-mode>
      <option value="percent" ${mode === "percent" ? "selected" : ""}>Процент от оклада</option>
      <option value="fixed" ${mode === "fixed" ? "selected" : ""}>Фиксированная сумма</option>
    </select></label>
    <label data-field="percent" hidden>Процент за день<input data-day-value="percent" type="text" inputmode="decimal" maxlength="6"
      value="${kind !== "auto" && kind !== "work" && mode === "percent" ? value / 100 : ""}"></label>
    <label data-field="fixed" hidden>Сумма за день, ₽<input data-day-value="fixed" type="text" inputmode="decimal" maxlength="9"
      value="${kind !== "auto" && kind !== "work" && mode === "fixed" ? value / 100 : ""}"></label>
  </details>`;
}

function readPayrollDay(row) {
  const kind = row.querySelector("[data-day-kind]").value;
  const mode = kind === "work" ? "work" : row.querySelector("[data-day-mode]").value;
  const value = kind === "auto" ? "" : row.querySelector(`[data-day-value="${mode}"]`).value.trim();
  return { kind, mode, value };
}

function calculatePayrollDay(day, logged, rate, dailySalary) {
  const { kind, mode, value } = day;
  const amount = kind === "auto" ? 0 : moneyInput({ value });
  if (kind === "auto" || kind === "work") {
    const worked = kind === "auto" ? logged : (amount ?? 0) * 36000;
    const valid = kind === "auto" || (amount !== null && amount > 0 && amount <= 2400);
    return { worked: valid ? worked : 0, pay: valid ? Math.round(worked * rate / 3600000) : null, absence: false };
  }
  if (amount === null || (mode === "percent" && (!dailySalary || amount > 10000))) {
    return { worked: 0, pay: null, absence: true };
  }
  return { worked: 0, pay: mode === "fixed" ? amount : Math.round(dailySalary * amount / 10000), absence: true };
}

function tripEditor(key, count = 1) {
  return `<span data-trip-date="${key}" data-trip-count="${count}">—</span>`;
}

function syncTripFields(trips, counts = {}) {
  for (const row of payrollWeeks.querySelectorAll("[data-pay-day]")) {
    const key = row.dataset.payDay;
    row.querySelector("[data-fbs-cell]").innerHTML = Object.hasOwn(trips, key) ? tripEditor(key, counts[key] ?? 1) : "—";
  }
}

function showPayrollWeeks(trips, overrides, counts = {}) {
  payrollWeeks.innerHTML = [0, 7].map((offset, week) => {
    const dates = Array.from({ length: 7 }, (_, day) => shiftedDate(loadedStart, offset + day));
    const rows = dates.map((date) => {
      const key = toDateKey(date);
      const trip = Object.hasOwn(trips, key) ? tripEditor(key, counts[key] ?? 1) : "—";
      return `<tr data-pay-day="${key}"><th scope="row">${weekday.format(date)}<small>${formatDateKey(key)}</small></th>
        <td>${workerPayroll ? payrollDayLabels[overrides[key]?.kind ?? "auto"] : ""}<div ${workerPayroll ? "hidden" : ""}>${dayEditor(overrides[key])}</div></td><td data-hours>—</td><td data-pay>—</td><td data-fbs-cell>${trip}</td></tr>`;
    }).join("");
    return `<section class="payroll-week">
      <h3>Неделя ${week + 1} · ${formatDateKey(toDateKey(dates[0]))} — ${formatDateKey(toDateKey(dates[6]))}</h3>
      <div class="table-wrap"><table><thead><tr><th>День</th><th>Отметка</th><th>Часы</th><th>Оплата дня</th><th>ФБС, ₽</th></tr></thead>
      <tbody>${rows}</tbody><tfoot>
        <tr><th colspan="2">Итого за неделю</th><td data-week-hours>—</td><td data-week-pay>—</td><td data-week-trips>—</td></tr>
        <tr><th colspan="4">Оплата дней и ФБС</th><td data-week-total>—</td></tr>
      </tfoot></table></div>
    </section>`;
  }).join("");
}

function renderPayroll() {
  if (!loadedStart || payrollRecords === null) return;
  const durations = dayWork(payrollRecords);
  const rate = moneyInput(hourlyRate);
  const bonus = payrollBonus.checked ? autoBonus : 0;
  const extra = moneyInput(payrollExtra, true);
  const dailySalary = moneyInput(payrollDailySalary, true);
  let workPay = 0, absencePay = 0, tripPay = 0, hours = 0, workedDays = 0;
  let sickDays = 0, vacationDays = 0, validTrips = true, validDays = true;
  const money = (amount) => amount === null ? "—" : rubles.format(amount / 100);

  for (const week of payrollWeeks.querySelectorAll(".payroll-week")) {
    let weeklyHours = 0, weeklyPay = 0, weeklyTrips = 0, validWeeklyTrips = true, validWeeklyDays = true;
    for (const row of week.querySelectorAll("[data-pay-day]")) {
      const day = readPayrollDay(row);
      row.querySelector("[data-day-label]").textContent = payrollDayLabels[day.kind];
      const absence = day.kind === "sick" || day.kind === "vacation";
      for (const field of row.querySelectorAll("[data-field]")) {
        const name = field.dataset.field;
        field.hidden = name === "work" ? day.kind !== "work"
          : !absence || (name !== "absence" && name !== day.mode);
      }
      const { worked, pay } = calculatePayrollDay(day, durations.get(row.dataset.payDay) ?? 0, rate ?? 0, dailySalary);
      if (pay === null) validWeeklyDays = false;
      if (day.kind === "sick") sickDays += 1;
      if (day.kind === "vacation") vacationDays += 1;
      if (absence) absencePay += pay ?? 0;
      else workPay += pay ?? 0;
      const trip = row.querySelector("[data-trip-date]");
      const tripRate = trip ? moneyInput(payrollTripRate, true) : 0;
      const count = trip ? Number(trip.dataset.tripCount) : 0;
      const amount = tripRate === null ? null : tripRate * count;
      if (trip) trip.textContent = `${count} × ${money(tripRate)} = ${money(amount)}`;
      if (amount === null) validWeeklyTrips = false;
      weeklyHours += worked;
      weeklyPay += pay ?? 0;
      weeklyTrips += amount ?? 0;
      if (worked > 0) workedDays += 1;
      row.querySelector("[data-hours]").textContent = formatDuration(worked);
      row.querySelector("[data-pay]").textContent = money(!absence && rate === null ? null : pay);
    }
    week.querySelector("[data-week-hours]").textContent = formatDuration(weeklyHours);
    week.querySelector("[data-week-pay]").textContent = money(rate === null || !validWeeklyDays ? null : weeklyPay);
    week.querySelector("[data-week-trips]").textContent = money(validWeeklyTrips ? weeklyTrips : null);
    week.querySelector("[data-week-total]").textContent = money(rate !== null && validWeeklyTrips && validWeeklyDays ? weeklyPay + weeklyTrips : null);
    hours += weeklyHours;
    validDays = validDays && validWeeklyDays;
    tripPay += weeklyTrips;
    validTrips = validTrips && validWeeklyTrips;
  }

  const subtotal = rate !== null && bonus !== null && extra !== null && dailySalary !== null && validTrips && validDays
    ? workPay + absencePay + tripPay + bonus + extra : null;
  const surcharge = subtotal === null ? null : Math.round(subtotal * 3 / 100);
  const total = subtotal === null ? null : subtotal + surcharge;
  document.querySelector("#payrollTotals").innerHTML = [
    ["Отработано за две недели", `${workedDays} дн. · ${formatDuration(hours)}`],
    ["Оплата часов", money(rate === null ? null : workPay)],
    ["Больничный и отпуск", `${sickDays} дн. / ${vacationDays} дн. · ${money(validDays ? absencePay : null)}`],
    ["Поездки ФБС", money(validTrips ? tripPay : null)],
    ["Премия", money(bonus)],
    ["Дополнительно", money(extra)],
    ["Итого до надбавки", money(subtotal)],
    ["Безнал от юрлица · 3%", money(surcharge)],
    ["К оплате", money(total)],
  ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
  return total;
}

function payrollUrl(start) {
  return `${API_BASE}/payroll?start=${encodeURIComponent(start)}`;
}

async function refreshPayrollTrips() {
  if (workerPayroll) return loadPayPeriod();
  if (!loadedStart || payrollInputs.disabled) return;
  const start = loadedStart;
  const request = payrollRequest;
  try {
    const { trips, tripCounts } = await requestJson(payrollUrl(start));
    if (request !== payrollRequest || payrollInputs.disabled) return;
    syncTripFields(trips, tripCounts);
    renderPayroll();
  } catch {
    // The next refresh can retry without disturbing an in-progress calculation.
  }
}

async function loadPayPeriod() {
  const selected = payrollStart.value;
  if (!selected) return;
  const date = shiftedDate(selected, 0);
  const start = toDateKey(shiftedDate(selected, -((date.getDay() + 6) % 7)));
  const request = ++payrollRequest;
  payrollStart.value = start;
  renderWorkErrors();
  payrollInputs.disabled = true;
  payrollResult.textContent = "";
  if (!workerPayroll || loadedStart !== start) {
    loadedStart = "";
    payrollWeeks.textContent = "";
    document.querySelector("#payrollTotals").textContent = "";
  }
  payrollStatus.textContent = "Загрузка расчёта…";
  try {
    const data = await requestJson(payrollUrl(start));
    if (request !== payrollRequest) return;
    loadedStart = start;
    payrollTripRate.value = data.tripRate ? String(data.tripRate / 100) : "";
    hourlyRate.value = data.rateKopecks === null ? "" : String(data.rateKopecks / 100);
    payrollBonus.checked = data.bonusEnabled;
    autoBonus = data.autoBonus;
    legacyBonus = data.legacyBonus;
    payrollBonusAmount.textContent = rubles.format(autoBonus / 100);
    payrollBonusNote.textContent = legacyBonus > 0
      ? `Ранее сохранённая ручная премия: ${rubles.format(legacyBonus / 100)}. При новом расчёте учитывается настройка выше.`
      : "Из 10 000 ₽ в месяц, пропорционально календарным дням периода.";
    payrollExtra.value = data.extra ? String(data.extra / 100) : "";
    payrollDailySalary.value = data.dailySalary ? String(data.dailySalary / 100) : "";
    showPayrollWeeks(data.trips, data.days ?? {}, data.tripCounts);
    renderPayroll();
    payrollInputs.disabled = workerPayroll;
    payrollStatus.textContent = "";
  } catch (error) {
    if (request === payrollRequest) payrollStatus.textContent = error.message;
  }
}

if (payrollStart) {
  payrollStart.value = formatterWorkDate.format(new Date());
  function changePayPeriod() {
    if (!payrollStart.value) payrollStart.value = dateFilter.min;
    loadPayPeriod();
    render(false);
  }
  payrollStart.addEventListener("change", changePayPeriod);
  for (const [id, offset] of [["previousPayPeriod", -14], ["nextPayPeriod", 14]]) {
    document.querySelector("#" + id).addEventListener("click", () => {
      if (!payrollStart.value) return;
      payrollStart.value = toDateKey(shiftedDate(payrollStart.value, offset));
      changePayPeriod();
    });
  }
  payrollForm.addEventListener("input", () => {
    payrollResult.textContent = "";
    renderPayroll();
  });
  payrollForm.addEventListener("invalid", () => {
    const settings = payrollForm.querySelector(".payroll-settings");
    settings.open = true;
  }, true);
  payrollForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const settingsOnly = event.submitter?.name === "saveSettings";
    if (!loadedStart) return;
    const start = loadedStart;
    const request = payrollRequest;
    const days = Object.fromEntries([...payrollWeeks.querySelectorAll("[data-pay-day]")]
      .map(row => [row.dataset.payDay, readPayrollDay(row)]).filter(([, day]) => day.kind !== "auto"));
    payrollInputs.disabled = true;
    payrollResult.textContent = "";
    payrollStatus.textContent = settingsOnly ? "Сохраняю настройки…" : "Рассчитываю зарплату…";
    try {
      const [records, current] = await Promise.all([loadAllRecords(), requestJson(payrollUrl(start))]);
      if (request !== payrollRequest) return;
      syncTripFields(current.trips, current.tripCounts);
      await requestJson(payrollUrl(start), {
        method: "POST",
        body: JSON.stringify({ rate: hourlyRate.value.trim(), bonusEnabled: payrollBonus.checked,
          extra: payrollExtra.value.trim(), dailySalary: payrollDailySalary.value.trim(), tripRate: payrollTripRate.value.trim(), days }),
      });
      if (request === payrollRequest) {
        payrollRecords = records;
        legacyBonus = 0;
        payrollBonusNote.textContent = "Из 10 000 ₽ в месяц, пропорционально календарным дням периода.";
        const total = renderPayroll();
        payrollResult.textContent = settingsOnly ? "" : `К оплате: ${rubles.format(total / 100)}`;
        payrollStatus.textContent = "";
        showToast(settingsOnly ? "Настройки сохранены в базе" : "Расчёт сохранён");
      }
    } catch (error) {
      if (request === payrollRequest) payrollStatus.textContent = error.message;
    } finally {
      if (request === payrollRequest) payrollInputs.disabled = workerPayroll;
    }
  });
  if (!workerPayroll) loadPayPeriod();
}

function isClosedRecord(record) {
  return Boolean(record.arrivalTime && record.leaveTime);
}

function isAfterBalanceReset(record) {
  return new Date(record.arrivalTime) >= BALANCE_RESET_AT;
}

function calculateTotals(records, dateKey) {
  const dayRecords = records.filter((record) => record.date === dateKey);
  const worked = dayRecords.reduce((total, record) => total + calculateWorked(record), 0);
  return {
    worked,
    under: Math.max(0, WORKDAY_MS - worked),
    over: Math.max(0, worked - WORKDAY_MS),
  };
}

function calculateCumulativeBalance(records) {
  const workedByDate = records.filter(isClosedRecord).filter(isAfterBalanceReset).reduce((days, record) => {
    if (!days[record.date]) {
      days[record.date] = 0;
    }

    days[record.date] += calculateWorked(record);
    return days;
  }, {});

  const balance = Object.values(workedByDate).reduce((total, worked) => total + worked - WORKDAY_MS, 0);

  return {
    under: Math.max(0, -balance),
    over: Math.max(0, balance),
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function hasGeoCoordinates(geo) {
  return geo && Number.isFinite(geo.latitude) && Math.abs(geo.latitude) <= 90
    && Number.isFinite(geo.longitude) && Math.abs(geo.longitude) <= 180;
}

function renderGeo(geo) {
  if (!geo) {
    return "-";
  }

  if (!hasGeoCoordinates(geo)) {
    return escapeHtml(geo.label || "Геопозиция не сохранена");
  }

  const label = !geo.label || /^[-+]?\d+(?:\.\d+)?,\s*[-+]?\d+(?:\.\d+)?$/.test(geo.label)
    || geo.label === "Улица и дом не найдены" ? "Открыть на карте" : geo.label;
  return `<a class="geo-link" href="https://maps.google.com/?q=${geo.latitude},${geo.longitude}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`;
}

function geoHistoryPoint(title, time, geo) {
  const coordinates = hasGeoCoordinates(geo)
    ? `<small>Координаты: ${geo.latitude.toFixed(6)}, ${geo.longitude.toFixed(6)}</small>` : "";
  return `<div class="sklad-geo-point"><h4>${title} · ${escapeHtml(formatTime(time))}</h4>
    ${time ? `<p>${geo ? renderGeo(geo) : "Геопозиция не сохранена"}</p>${coordinates}`
      : "<p>Уход ещё не отмечен.</p>"}</div>`;
}

const GEO_EXCLUDED_DATES = new Set(["2026-12-08"]);

function normalizeGeoAddress(value) {
  return String(value || "").toLocaleLowerCase("ru-RU").replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function isWarehouseAddress(label) {
  const parts = String(label || "").split(",").map(normalizeGeoAddress);
  const street = parts.some(part => /^(?:(?:улица|ул) репищева|репищева (?:улица|ул))$/.test(part));
  const city = parts.some(part => /^(?:(?:г|город) )?санкт петербург$/.test(part));
  const building = parts.some(part => /^(?:(?:д|дом)\s*)?14\s*(?:(?:литера|литер|лит)\s*)?р$/.test(part));
  return street && city && building;
}

function geoAddressFindings(records) {
  const findings = [];
  for (const record of records) {
    if (GEO_EXCLUDED_DATES.has(record.date)) continue;
    for (const [type, time, geo] of [
      ["Приход", record.arrivalTime, record.arrivalGeo], ["Уход", record.leaveTime, record.leaveGeo],
    ]) {
      if (!time || isWarehouseAddress(geo?.label)) continue;
      const label = String(geo?.label || "").trim();
      const unknown = !label || label === "Улица и дом не найдены"
        || /^[-+]?\d+(?:\.\d+)?,\s*[-+]?\d+(?:\.\d+)?$/.test(label);
      findings.push({ date: record.date, employee: record.employee, type, time, geo,
        reason: unknown ? "Адрес не сохранён — проверить нельзя" : "Адрес отличается от адреса склада" });
    }
  }
  return findings.sort((a, b) => b.date.localeCompare(a.date) || a.time.localeCompare(b.time));
}

function geoFindingsMarkup(findings) {
  return findings.map(item => `<li><strong>${escapeHtml(formatDateKey(item.date))} · ${escapeHtml(item.employee)}</strong>
    <p>${escapeHtml(item.reason)}</p>${geoHistoryPoint(item.type, item.time, item.geo)}</li>`).join("");
}

function fbsDayErrorsMarkup(findings) {
  if (!findings.length) return "";
  return `<section class="work-day-errors"><h4>Ошибки</h4>
    <p>Некорректно время работы сотрудника по отгрузке ФБС</p>
    <ul>${findings.map(f => `<li>Отправление ${escapeHtml(f.postingNumber)}: приёмка ${formatTime(f.acceptedAt)}; обязательное нерабочее окно ${formatTime(f.windowStart)}–${formatTime(f.windowEnd)} по Москве пересекает рабочие отметки.</li>`).join("")}</ul></section>`;
}

function fbsPeriodFindings(audit, start, end) {
  return Object.entries(audit?.days || {}).filter(([date]) => date >= start && date <= end)
    .sort(([a], [b]) => b.localeCompare(a));
}

function geoHistoryMarkup(records, audit = null) {
  if (!records.length) return "<p>Сохранённых отметок пока нет.</p>";
  const days = new Map();
  for (const record of records) {
    if (!days.has(record.date)) days.set(record.date, []);
    days.get(record.date).push(record);
  }
  return [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, entries]) =>
    `<details class="sklad-geo-day" data-geo-day="${escapeHtml(date)}">
      <summary>${escapeHtml(formatDateKey(date))} · записей: ${entries.length}${audit?.days?.[date]?.length ? ` · ошибки ФБС: ${audit.days[date].length}` : ""}${GEO_EXCLUDED_DATES.has(date)
        ? " · не проверяется" : geoAddressFindings(entries).length ? " · проверьте адрес" : ""}</summary>
      ${[...entries].sort((a, b) => String(a.arrivalTime).localeCompare(String(b.arrivalTime))).map(record =>
        `<article class="sklad-geo-record"><p class="sklad-geo-employee">${escapeHtml(record.employee)}</p>
          <div class="sklad-geo-points">${geoHistoryPoint("Приход", record.arrivalTime, record.arrivalGeo)}
          ${geoHistoryPoint("Уход", record.leaveTime, record.leaveGeo)}</div></article>`).join("")}
      ${fbsDayErrorsMarkup(audit?.days?.[date] || [])}
    </details>`).join("");
}

let lastGeoMarkup = "";
let lastGeoNoticeSignature = "";
function renderGeoNotice(records) {
  if (!geoNotice || !geoNoticeDialog) return;
  const findings = geoAddressFindings(records);
  geoNotice.hidden = findings.length === 0;
  if (!findings.length) {
    if (geoNoticeDialog.open) geoNoticeDialog.close();
    lastGeoNoticeSignature = "";
    return;
  }
  const dates = [...new Set(findings.map(item => item.date))].map(formatDateKey);
  document.querySelector("#geoNoticeText").textContent = `Проверьте адреса отметок за ${dates.join(", ")}.`;
  const signature = JSON.stringify(findings);
  if (signature !== lastGeoNoticeSignature) {
    document.querySelector("#geoNoticeList").innerHTML = geoFindingsMarkup(findings);
    if (!geoNoticeDialog.open) geoNoticeDialog.showModal();
    lastGeoNoticeSignature = signature;
  }
}

function renderGeoHistory(records) {
  if (!geoDays) return;
  const periodRecords = records.filter(record => record.date >= dateFilter.min && record.date <= dateFilter.max);
  renderGeoNotice(periodRecords);
  const markup = geoHistoryMarkup(periodRecords, currentFbsAudit);
  if (markup === lastGeoMarkup) return;
  const openDates = new Set([...geoDays.querySelectorAll("details[open]")].map(day => day.dataset.geoDay));
  geoDays.innerHTML = markup;
  for (const day of geoDays.querySelectorAll("details")) day.open = openDates.has(day.dataset.geoDay);
  lastGeoMarkup = markup;
}

function renderWorkErrors() {
  const button = document.querySelector("#workErrorsBtn");
  if (!button) return;
  const today = formatterWorkDate.format(new Date());
  const start = payrollStart?.value || toDateKey(shiftedDate(today, -((shiftedDate(today, 0).getDay() + 6) % 7)));
  const end = toDateKey(shiftedDate(start, 13));
  const days = fbsPeriodFindings(currentFbsAudit, start, end);
  const count = days.reduce((total, [, findings]) => total + findings.length, 0);
  const unavailable = fbsAuditFailed || !currentFbsAudit || currentFbsAudit.stale;
  button.classList.toggle("has-errors", count > 0);
  button.classList.toggle("is-unavailable", unavailable);
  document.querySelector("#workErrorsLabel").textContent = count ? `Ошибки: ${count}` : unavailable ? "Проверка недоступна" : "Ошибок нет";
  document.querySelector("#workErrorsPeriod").textContent = `${formatDateKey(start)} — ${formatDateKey(end)}`;
  const markup = `${unavailable ? "<p>Сверка ФБС требует обновления. Показаны последние доступные результаты.</p>" : ""}
    ${days.length ? days.map(([date, findings]) => `<details class="sklad-geo-day"><summary>${escapeHtml(formatDateKey(date))} · ошибок: ${findings.length}</summary>${fbsDayErrorsMarkup(findings)}</details>`).join("") : "<p>Ошибок по отгрузке ФБС за этот период не найдено.</p>"}`;
  const list = document.querySelector("#workErrorsList");
  if (list.dataset.markup !== markup) { list.innerHTML = markup; list.dataset.markup = markup; }
}

async function refreshFbsAudit() {
  try {
    currentFbsAudit = await requestJson(`${API_BASE}/fbs-audit`);
    fbsAuditFailed = false;
  } catch {
    fbsAuditFailed = true;
  }
  renderWorkErrors();
  if (payrollRecords !== null) renderGeoHistory(payrollRecords);
}

let renderRequest = 0;

async function render(refreshPayroll = true) {
  const request = ++renderRequest;
  const anchor = payrollStart.value || formatterWorkDate.format(new Date());
  const monday = toDateKey(shiftedDate(anchor, -((shiftedDate(anchor, 0).getDay() + 6) % 7)));
  dateFilter.min = monday;
  dateFilter.max = toDateKey(shiftedDate(monday, 13));
  document.querySelector("#marksPeriod").textContent = formatDateKey(monday) + " — " + formatDateKey(dateFilter.max);
  const candidate = dateFilter.value || formatterWorkDate.format(new Date());
  const selectedDate = candidate >= monday && candidate <= dateFilter.max ? candidate : monday;
  if (payrollRecords !== null) renderGeoHistory(payrollRecords);
  dateFilter.value = selectedDate;
  loadSettings(selectedDate);
  refreshFbsAudit();
  if (refreshPayroll) refreshPayrollTrips();
  let visibleRecords = [];
  let allRecords = [];

  try {
    [visibleRecords, allRecords] = await Promise.all([loadRecords(selectedDate), loadAllRecords()]);
    if (request !== renderRequest) return;
    payrollRecords = allRecords;
    renderPayroll();
    renderGeoHistory(allRecords);
  } catch (error) {
    if (request === renderRequest) {
      setStatus(error.message, "error");
      if (geoDays) {
        geoDays.textContent = "Не удалось загрузить геопозиции. Повторите загрузку страницы.";
        if (geoNotice) geoNotice.hidden = true;
        if (geoNoticeDialog?.open) geoNoticeDialog.close();
        lastGeoMarkup = "";
      }
    }
    return;
  }

  const records = visibleRecords;
  const totals = calculateTotals(records, selectedDate);
  const cumulativeBalance = calculateCumulativeBalance(allRecords);

  workedToday.textContent = formatDuration(totals.worked);
  underTime.textContent = formatDuration(cumulativeBalance.under);
  overTime.textContent = formatDuration(cumulativeBalance.over);

  if (!visibleRecords.length) {
    recordsBody.innerHTML = `<tr><td class="empty" colspan="${geoDays ? 7 : 9}">За этот день отметок пока нет.</td></tr>`;
    return;
  }

  const rows = visibleRecords
    .map((record) => {
      const worked = calculateWorked(record);

      return `
        <tr>
          <td>${formatDateKey(record.date)}</td>
          <td>${escapeHtml(record.employee)}</td>
          <td>${formatTime(record.arrivalTime)}</td>
          ${geoDays ? "" : `<td>${renderGeo(record.arrivalGeo)}</td>`}
          <td>${formatTime(record.leaveTime)}</td>
          ${geoDays ? "" : `<td>${renderGeo(record.leaveGeo)}</td>`}
          <td>${formatDuration(worked)}</td>
          <td>-</td>
          <td>-</td>
        </tr>
      `;
    })
    .join("");

  recordsBody.innerHTML = `${rows}
    <tr class="day-total-row">
      <td colspan="${geoDays ? 4 : 6}">Итого за день</td>
      <td>${formatDuration(totals.worked)}</td>
      <td>${formatDuration(totals.under)}</td>
      <td>${formatDuration(totals.over)}</td>
    </tr>
  `;
}

arrivalBtn?.addEventListener("click", async () => {
  const now = new Date();
  const dateKey = formatterWorkDate.format(now);

  const geo = await requireGeoPosition("прихода");

  if (!geo) {
    return;
  }

  let address, recordedAt;
  setStatus("Определяю адрес и сохраняю отметку…");
  try {
    ({ address, recordedAt } = await requestJson(`${API_BASE}/arrival`, {
      method: "POST",
      body: JSON.stringify({
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        date: dateKey,
        arrivalGeo: geo,
      }),
    }));
  } catch (error) {
    setStatus(error.message, "error");
    return;
  }

  dateFilter.value = dateKey;
  setStatus(`Приход зафиксирован: ${formatterTime.format(new Date(recordedAt))}. Адрес: ${address}.`);
  render();
});

leaveBtn?.addEventListener("click", async () => {
  const now = new Date();
  const dateKey = formatterWorkDate.format(now);

  const geo = await requireGeoPosition("ухода", "leave");

  if (!geo) {
    return;
  }

  let records, address, recordedAt;
  setStatus("Определяю адрес и сохраняю отметку…");
  try {
    ({ records, address, recordedAt } = await requestJson(`${API_BASE}/leave`, {
      method: "POST",
      body: JSON.stringify({
        date: dateKey,
        leaveGeo: geo,
      }),
    }));
  } catch (error) {
    setStatus(error.message, "error");
    return;
  }

  dateFilter.value = dateKey;
  const { worked } = calculateTotals(records, dateKey);
  setStatus(`Уход зафиксирован: ${formatterTime.format(new Date(recordedAt))}. Отработано за день: ${formatDuration(worked)}. Адрес: ${address}.`);
  render();
});

clearDayBtn?.addEventListener("click", async () => {
  const selectedDate = dateFilter.value;
  if (!selectedDate || !window.confirm(`Очистить ${formatDateKey(selectedDate)}? Будут удалены отметки, доставка ФБС и ручные данные зарплаты за эту дату.`)) return;

  clearDayBtn.disabled = true;
  try {
    await requestJson(`${API_BASE}/records?date=${encodeURIComponent(selectedDate)}`, { method: "DELETE" });
  } catch (error) {
    setStatus(error.message, "error");
    return;
  } finally {
    clearDayBtn.disabled = false;
  }

  setStatus("");
  showToast("Данные за выбранный день удалены");
  render();
});

dateFilter.addEventListener("change", render);
render();
if (arrivalBtn) setStatus("Готово к отметке. При первом нажатии разрешите доступ к геопозиции.");

if (payrollStart) {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render();
  });
  setInterval(() => {
    if (!document.hidden) render();
  }, 30000);
}

finishDayBtn?.addEventListener("click", () => {
  finishDayDialog.returnValue = "";
  finishDayDialog.showModal();
});

finishDayDialog?.addEventListener("close", async () => {
  if (finishDayDialog.returnValue !== "confirm") return;
  finishDayBtn.disabled = true;
  const date = formatterWorkDate.format(new Date());
  try {
    const settings = await requestJson(settingsUrl(date));
    const fbs = dateFilter.value === date ? fbsDelivery.checked : settings.fbs;
    const count = dateFilter.value === date ? Number(fbsCount.value) : settings.fbsCount;
    const records = await loadRecords(date);
    let geo = null;
    if (records.some(record => !record.leaveTime)) {
      geo = await requireGeoPosition("завершения дня", "leave", "finish");
      if (!geo) return;
    }
    await requestJson(`${API_BASE}/finish`, {
      method: "POST", body: JSON.stringify({date, confirmed: true, fbs, fbsCount: count, geo}),
    });
    dateFilter.value = date;
    await render();
    showToast("Рабочий день завершён. Данные сохранены");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    finishDayBtn.disabled = dayClosed;
  }
});
