const WORKDAY_MS = 9 * 60 * 60 * 1000;
const BALANCE_RESET_AT = new Date("2026-06-01T00:00:00+03:00");
const ADDRESS_LOOKUP_URL = "https://nominatim.openstreetmap.org/reverse";
const API_BASE = "api";

const arrivalBtn = document.querySelector("#arrivalBtn");
const leaveBtn = document.querySelector("#leaveBtn");
const employeeName = document.querySelector("#employeeName");
const saveEmployeeName = document.querySelector("#saveEmployeeName");
const fbsDelivery = document.querySelector("#fbsDelivery");
const saveFbsDelivery = document.querySelector("#saveFbsDelivery");
const fbsStatus = document.querySelector("#fbsStatus");
const statusText = document.querySelector("#statusText");
const recordsBody = document.querySelector("#recordsBody");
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

const formatterTime = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

todayLabel.textContent = formatterDate.format(new Date());
dateFilter.value = toDateKey(new Date());

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Ошибка сохранения данных.");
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
  if (saveFbsDelivery) saveFbsDelivery.disabled = true;
  fbsStatus.textContent = "";
  try {
    const { name, fbs } = await requestJson(settingsUrl(date));
    if (request !== settingsRequest) return;
    if (employeeName?.disabled && saveEmployeeName.disabled) {
      employeeName.value = name;
      employeeName.disabled = false;
      saveEmployeeName.disabled = false;
    }
    fbsDelivery.checked = fbs;
    if (saveFbsDelivery) {
      fbsDelivery.disabled = false;
      saveFbsDelivery.disabled = false;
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
    setStatus("Имя сохранено.");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    saveEmployeeName.disabled = false;
  }
});

saveFbsDelivery?.addEventListener("click", async () => {
  const date = dateFilter.value;
  const request = ++settingsRequest;
  saveFbsDelivery.disabled = true;
  fbsDelivery.disabled = true;
  try {
    const { fbs } = await requestJson(settingsUrl(date), {
      method: "POST",
      body: JSON.stringify({ fbs: fbsDelivery.checked }),
    });
    if (request !== settingsRequest) return;
    fbsDelivery.checked = fbs;
    fbsStatus.textContent = "Сохранено.";
  } catch (error) {
    if (request === settingsRequest) fbsStatus.textContent = error.message;
  } finally {
    if (request === settingsRequest) {
      saveFbsDelivery.disabled = false;
      fbsDelivery.disabled = false;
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
  return { label: `${latitude}, ${longitude}`, latitude, longitude };
}

function buildAddress(parts = {}) {
  return [parts.road, parts.house_number].filter(Boolean).join(", ");
}

async function getAddressFromGeo(latitude, longitude) {
  const url = new URL(ADDRESS_LOOKUP_URL);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", latitude);
  url.searchParams.set("lon", longitude);
  url.searchParams.set("accept-language", "ru");
  url.searchParams.set("zoom", "18");
  url.searchParams.set("addressdetails", "1");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1800);
  try {
    const response = await fetch(url.toString(), { cache: "no-store", signal: controller.signal });

    if (!response.ok) {
      return "";
    }

    const data = await response.json();
    return buildAddress(data.address);
  } catch {
    return "";
  } finally {
    clearTimeout(timeout);
  }
}

async function requireGeoPosition(actionName) {
  setStatus(`Получаю геопозицию ${actionName}…`);
  try {
    const geo = await getGeoPosition();
    const address = await getAddressFromGeo(geo.latitude, geo.longitude);
    if (address) geo.label = address;
    return geo;
  } catch (error) {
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

const payrollMonth = document.querySelector("#payrollMonth");
const hourlyRate = document.querySelector("#hourlyRate");
const saveHourlyRate = document.querySelector("#saveHourlyRate");
const payrollStatus = document.querySelector("#payrollStatus");
const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
let rateKopecks = null;
let payrollRecords = null;

function payrollByDay(records, month, rate) {
  const durations = new Map();
  for (const record of records) {
    const worked = calculateWorked(record);
    if (record.date.slice(0, 7) !== month || !(worked > 0)) continue;
    durations.set(record.date, (durations.get(record.date) ?? 0) + worked);
  }
  return [...durations].sort(([a], [b]) => a.localeCompare(b)).map(([date, worked]) => ({
    date, worked, pay: rate === null ? null : Math.round(worked * rate / 3600000),
  }));
}

function renderPayroll() {
  if (!payrollMonth || payrollRecords === null) return;
  const days = payrollByDay(payrollRecords, payrollMonth.value, rateKopecks);
  document.querySelector("#payrollDays").innerHTML = days.map(({ date, worked, pay }) =>
    `<tr><td>${formatDateKey(date)}</td><td>${formatDuration(worked)}</td><td>${pay === null ? "—" : rubles.format(pay / 100)}</td></tr>`,
  ).join("") || '<tr><td colspan="3">Закрытых отметок за месяц пока нет.</td></tr>';
  document.querySelector("#payrollHours").textContent = formatDuration(days.reduce((total, day) => total + day.worked, 0));
  document.querySelector("#payrollAmount").textContent = rateKopecks === null
    ? "—" : rubles.format(days.reduce((total, day) => total + day.pay, 0) / 100);
}

async function loadHourlyRate() {
  try {
    ({ rateKopecks } = await requestJson(`${API_BASE}/payroll`));
    hourlyRate.value = rateKopecks === null ? "" : String(rateKopecks / 100);
    hourlyRate.disabled = false;
    saveHourlyRate.disabled = false;
    renderPayroll();
  } catch (error) {
    payrollStatus.textContent = error.message;
  }
}

document.querySelector("#hourlyRateForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const rate = hourlyRate.value.trim();
  saveHourlyRate.disabled = true;
  hourlyRate.disabled = true;
  try {
    ({ rateKopecks } = await requestJson(`${API_BASE}/payroll`, {
      method: "POST", body: JSON.stringify({ rate }),
    }));
    hourlyRate.value = String(rateKopecks / 100);
    payrollStatus.textContent = "Ставка сохранена.";
    renderPayroll();
  } catch (error) {
    payrollStatus.textContent = error.message;
  } finally {
    hourlyRate.disabled = false;
    saveHourlyRate.disabled = false;
  }
});

if (payrollMonth) {
  payrollMonth.value = toDateKey(new Date()).slice(0, 7);
  payrollMonth.addEventListener("change", renderPayroll);
  loadHourlyRate();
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

function renderGeo(geo) {
  if (!geo) {
    return "-";
  }

  if (geo.latitude === null || geo.longitude === null) {
    return escapeHtml(geo.label);
  }

  return `<a class="geo-link" href="https://maps.google.com/?q=${geo.latitude},${geo.longitude}" target="_blank" rel="noreferrer">${escapeHtml(geo.label)}</a>`;
}

let renderRequest = 0;

async function render() {
  const request = ++renderRequest;
  const selectedDate = dateFilter.value || toDateKey(new Date());
  dateFilter.value = selectedDate;
  loadSettings(selectedDate);
  let visibleRecords = [];
  let allRecords = [];

  try {
    [visibleRecords, allRecords] = await Promise.all([loadRecords(selectedDate), loadAllRecords()]);
    if (request !== renderRequest) return;
    payrollRecords = allRecords;
    renderPayroll();
  } catch (error) {
    if (request === renderRequest) setStatus(error.message, "error");
    return;
  }

  const records = visibleRecords;
  const totals = calculateTotals(records, selectedDate);
  const cumulativeBalance = calculateCumulativeBalance(allRecords);

  workedToday.textContent = formatDuration(totals.worked);
  underTime.textContent = formatDuration(cumulativeBalance.under);
  overTime.textContent = formatDuration(cumulativeBalance.over);

  if (!visibleRecords.length) {
    recordsBody.innerHTML = `<tr><td class="empty" colspan="9">За этот день отметок пока нет.</td></tr>`;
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
          <td>${renderGeo(record.arrivalGeo)}</td>
          <td>${formatTime(record.leaveTime)}</td>
          <td>${renderGeo(record.leaveGeo)}</td>
          <td>${formatDuration(worked)}</td>
          <td>-</td>
          <td>-</td>
        </tr>
      `;
    })
    .join("");

  recordsBody.innerHTML = `${rows}
    <tr class="day-total-row">
      <td colspan="6">Итого за день</td>
      <td>${formatDuration(totals.worked)}</td>
      <td>${formatDuration(totals.under)}</td>
      <td>${formatDuration(totals.over)}</td>
    </tr>
  `;
}

arrivalBtn?.addEventListener("click", async () => {
  const now = new Date();
  const dateKey = toDateKey(now);

  const geo = await requireGeoPosition("прихода");

  if (!geo) {
    return;
  }

  try {
    await requestJson(`${API_BASE}/arrival`, {
      method: "POST",
      body: JSON.stringify({
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        date: dateKey,
        arrivalTime: now.toISOString(),
        arrivalGeo: geo,
      }),
    });
  } catch (error) {
    setStatus(error.message, "error");
    return;
  }

  dateFilter.value = dateKey;
  setStatus(`Приход зафиксирован: ${formatterTime.format(now)}. Гео: ${geo.label}.`);
  render();
});

leaveBtn?.addEventListener("click", async () => {
  const now = new Date();
  const dateKey = toDateKey(now);

  const geo = await requireGeoPosition("ухода");

  if (!geo) {
    return;
  }

  let records;
  try {
    ({ records } = await requestJson(`${API_BASE}/leave`, {
      method: "POST",
      body: JSON.stringify({
        date: dateKey,
        leaveTime: now.toISOString(),
        leaveGeo: geo,
      }),
    }));
  } catch (error) {
    setStatus(error.message, "error");
    return;
  }

  dateFilter.value = dateKey;
  const { worked } = calculateTotals(records, dateKey);
  setStatus(`Уход зафиксирован: ${formatterTime.format(now)}. Отработано за день: ${formatDuration(worked)}.`);
  render();
});

clearDayBtn?.addEventListener("click", async () => {
  const selectedDate = dateFilter.value;
  if (!window.confirm("Удалить все отметки за выбранный день?")) return;

  try {
    await requestJson(`${API_BASE}/records?date=${encodeURIComponent(selectedDate)}`, { method: "DELETE" });
  } catch (error) {
    setStatus(error.message, "error");
    return;
  }

  setStatus("Отметки за выбранный день очищены.");
  render();
});

dateFilter.addEventListener("change", render);
render();
if (arrivalBtn) setStatus("Готово к отметке. При первом нажатии разрешите доступ к геопозиции.");

if (payrollMonth) {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render();
  });
  setInterval(() => {
    if (!document.hidden) render();
  }, 30000);
}
