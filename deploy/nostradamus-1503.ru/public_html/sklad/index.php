<?php
require __DIR__ . '/access.php';
start_access();
$values = passwords();
$_SESSION['csrf'] ??= bin2hex(random_bytes(32));
$error = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals($_SESSION['csrf'], (string) ($_POST['csrf'] ?? ''))) {
        http_response_code(403);
        exit;
    }
    if (isset($_POST['logout'])) {
        $_SESSION = [];
        session_destroy();
        header('Location: ./', true, 303);
        exit;
    }
    $role = [OWNER => 'owner', WORKER_LOGIN => 'worker'][trim((string) ($_POST['login'] ?? ''))] ?? null;
    $key = $role === 'owner' ? 'OWNER_PASSWORD' : 'WORKER_PASSWORD';
    if ($role && configured($values) && hash_equals($values[$key], (string) ($_POST['password'] ?? ''))) {
        session_regenerate_id(true);
        $_SESSION = ['role' => $role, 'credential' => hash('sha256', $values[$key])];
        header('Location: ./', true, 303);
        exit;
    }
    $error = 'Неверный логин или пароль.';
}
$role = access_role($values);
?>
<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>AI Nostradamus | Учёт времени</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
      rel="stylesheet"
    />
    <link rel="stylesheet" href="css/styles.css?v=20261217-worker-pay" />
  </head>
  <body<?= $role ? ' class="sklad-dashboard-page"' : '' ?>>
  <?php if (!$role): ?>
    <main class="sklad-login">
      <section class="sklad-login-card" aria-label="Вход">
        <img class="sklad-login-logo" src="../assets/ai-nostradamus-logo.png" alt="AI Nostradamus" width="52" height="52" />
        <h1>Вход в учёт времени</h1>
        <?php if (configured($values)): ?>
          <form class="sklad-login-form" method="post">
            <input type="hidden" name="csrf" value="<?= $_SESSION['csrf'] ?>">
            <label>Логин <input name="login" autocapitalize="none" spellcheck="false" autocomplete="username" required></label>
            <label>Пароль <input name="password" type="password" autocomplete="current-password" required></label>
            <button class="btn btn-start">Войти</button>
            <?php if ($error): ?><p role="alert"><?= $error ?></p><?php endif; ?>
          </form>
        <?php else: ?>
          <p>Доступ ещё не настроен. Обратитесь к владельцу.</p>
        <?php endif; ?>
      </section>
    </main>
  <?php else: ?>

    <main class="home sklad-dashboard">
      <header class="home-header">
        <img
          class="brand-logo"
          src="../assets/ai-nostradamus-logo.png"
          alt="AI Nostradamus"
          width="56"
          height="56"
        />
        <h1 class="home-title"><?= $role === 'owner' ? 'Журнал склада' : 'Учёт времени' ?></h1>
        <nav class="sklad-dashboard-nav" aria-label="Навигация">
          <a class="service-back" href="../">← Сервисы</a>
          <form method="post"><input type="hidden" name="csrf" value="<?= $_SESSION['csrf'] ?>"><button class="ghost-btn" name="logout">Выйти</button></form>
        </nav>
      </header>

      <div class="service-content">
        <?php if ($role === 'owner'): ?>
          <?php require_once __DIR__ . '/../admin/backup-status.php'; ?>
          <p class="status" role="status"><?= htmlspecialchars(laptop_backup_message(), ENT_QUOTES, 'UTF-8') ?></p>
        <?php endif; ?>
        <?php if ($role === 'worker'): ?>
        <section class="service-section">
          <div class="section-head">
            <time class="today" id="todayLabel"></time>
          </div>

          <div class="actions">
            <button class="btn btn-start" id="arrivalBtn" type="button">Пришел на рабочее место</button>
            <button class="btn btn-end" id="leaveBtn" type="button">Ушел с рабочего места</button>
            <button class="ghost-btn" id="finishDayBtn" type="button">Закончил рабочий день</button>
          </div>
          <dialog id="finishDayDialog"><h2>Вы уверены?</h2><p>День будет завершён, а часы и доставка ФБС сохранены. Изменить данные после этого сможет администратор.</p><form method="dialog"><button class="ghost-btn" value="cancel">Нет</button><button class="btn btn-start" value="confirm">Да, завершить день</button></form></dialog>

          <p class="status" id="statusText" role="status">Готово к отметке. Браузер попросит доступ к геопозиции.</p>
        </section>
        <?php else: ?><p class="status" id="statusText" role="status"></p><?php endif; ?>

        <section class="stats-grid" aria-label="Итоги за выбранный день">
          <article class="stat-card">
            <span>Отработано за день</span>
            <strong id="workedToday">0 ч 00 мин</strong>
          </article>
          <article class="stat-card">
            <span>Недоработка общая</span>
            <strong id="underTime">9 ч 00 мин</strong>
          </article>
          <article class="stat-card">
            <span>Переработка общая</span>
            <strong id="overTime">0 ч 00 мин</strong>
          </article>
        </section>

        <section class="records-section" id="payroll" data-view="<?= $role ?>">
          <h2>Расчёт зарплаты</h2>
          <div class="payroll-period-row" <?= $role === 'worker' ? 'hidden style="display:none"' : '' ?>>
          <div class="sklad-payroll-controls payroll-period">
            <button class="ghost-btn" type="button" id="previousPayPeriod">← 2 недели</button>
            <label>Начало периода (понедельник) <input id="payrollStart" type="date" required /></label>
            <button class="ghost-btn" type="button" id="nextPayPeriod">2 недели →</button>
          </div>
          <?php if ($role === 'owner'): ?><button id="workErrorsBtn" type="button" class="work-errors-button" aria-haspopup="dialog" aria-controls="workErrorsDialog"><span class="work-errors-dot" aria-hidden="true"></span><span id="workErrorsLabel">Проверка ошибок…</span><small>За выбранные 2 недели</small></button><?php endif; ?>
          </div>
          <form id="payrollForm">
            <fieldset id="payrollInputs" disabled>
              <legend>Расчёт за период</legend>
              <details class="payroll-settings" <?= $role === 'worker' ? 'hidden' : '' ?>>
                <summary>Ставки и доплаты</summary>
              <div class="sklad-payroll-controls">
                <label>Ставка, ₽/час <input id="hourlyRate" type="text" inputmode="decimal" maxlength="9" required /></label>
                <label>За поездку ФБС, ₽ <input id="payrollTripRate" type="text" inputmode="decimal" maxlength="9" placeholder="0" /></label>
                <label>Дополнительно, ₽ <input id="payrollExtra" type="text" inputmode="decimal" maxlength="9" placeholder="0" /></label>
                <label>Дневной оклад для больничных и отпусков, ₽ <input id="payrollDailySalary" type="text" inputmode="decimal" maxlength="9" placeholder="0" /></label>
              </div>
                <button class="ghost-btn" type="submit" name="saveSettings">Сохранить настройки</button>
              </details>
              <?php if ($role === 'worker'): ?><p>Часы по отметкам учитываются после завершения смены.</p><?php else: ?><p class="status">Раскройте отметку нужного дня, чтобы указать часы, больничный или отпуск.</p><?php endif; ?>
              <div id="payrollWeeks"></div>
              <div <?= $role === 'worker' ? 'hidden' : '' ?>><label class="payroll-bonus"><input id="payrollBonus" type="checkbox" /> Начислить премию <output id="payrollBonusAmount"></output></label>
              <p id="payrollBonusNote" class="status"></p></div>
              <dl id="payrollTotals" class="payroll-totals"></dl>
              <div <?= $role === 'worker' ? 'hidden' : '' ?>><div class="payroll-submit">
                <button class="btn btn-start" type="submit">Рассчитать зарплату</button>
                <output id="payrollResult" aria-live="polite"></output>
              </div>
            </div></fieldset>
            <p id="payrollStatus" role="status"></p>
          </form>
        </section>
        <section class="records-section">
          <div class="section-toolbar">
            <h2>Отметки по дням</h2>
            <div class="toolbar-actions">
              <input id="dateFilter" type="date" aria-label="Выбрать дату" />
              <?php if ($role === 'owner'): ?><button class="ghost-btn sklad-clear-day" id="clearDayBtn" type="button">Очистить выбранный день</button><?php endif; ?>
            </div>
          </div>

          <div class="sklad-inline sklad-delivery">
            <label><input id="fbsDelivery" type="checkbox" disabled /> Доставка ФБС</label>
            <label>Количество поездок <select id="fbsCount" disabled aria-label="Количество поездок ФБС">
              <?php for ($count = 1; $count <= 5; $count++): ?><option value="<?= $count ?>"><?= $count ?></option><?php endfor; ?>
            </select></label>
            <button class="ghost-btn" id="saveFbsDelivery" type="button" disabled>Сохранить ФБС</button>
          </div>
          <p id="fbsStatus" role="status"></p>
          <?php if ($role === 'worker'): ?><button id="workErrorsBtn" type="button" class="work-errors-button" aria-haspopup="dialog" aria-controls="workErrorsDialog"><span class="work-errors-dot" aria-hidden="true"></span><span id="workErrorsLabel">Проверка ошибок…</span><small>За выбранные 2 недели</small></button><?php endif; ?>
          <section class="sklad-geo-history" aria-labelledby="geoHistoryTitle">
            <h3 id="geoHistoryTitle">Геопозиции по дням</h3>
            <p>Сохранённые адреса и координаты телефона при приходе и уходе. Нажмите на дату, чтобы раскрыть. Время — московское.</p>
            <?php if ($role === 'owner'): ?>
            <div id="geoNotice" class="sklad-geo-notice" hidden>
              <p id="geoNoticeText" role="status"></p>
              <button id="showGeoNotice" class="ghost-btn" type="button">Посмотреть адреса</button>
            </div>
            <?php endif; ?>
            <div id="geoDays" aria-live="polite"><p>Загрузка геопозиций…</p></div>
          </section>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Сотрудник</th>
                  <th>Пришел</th>
                  <th>Ушел</th>
                  <th>Итого</th>
                  <th>Недоработка</th>
                  <th>Переработка</th>
                </tr>
              </thead>
              <tbody id="recordsBody"></tbody>
            </table>
          </div>
          <footer class="sklad-map-credit"><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></footer>
        </section>
        <?php if ($role === 'worker'): ?>
        <details class="sklad-employee-settings">
          <summary>Настройки сотрудника</summary>
          <div class="employee-row sklad-inline sklad-employee">
            <label for="employeeName">Имя</label>
            <input id="employeeName" type="text" value="Лера" maxlength="80" required autocomplete="name" disabled />
            <button class="ghost-btn" id="saveEmployeeName" type="button" disabled>Сохранить имя</button>
          </div>
          <p id="employeeNameStatus" role="status"></p>
        </details>
        <?php endif; ?>
      </div>
      <?php if ($role === 'owner'): ?>
      <dialog id="geoNoticeDialog" class="sklad-geo-dialog" aria-labelledby="geoNoticeTitle">
        <h2 id="geoNoticeTitle">Проверка адресов отметок</h2>
        <p>Адрес склада: Санкт-Петербург, Репищева улица, 14 литР.</p>
        <p>8 декабря 2026 года исключено из проверки. Адрес определяется геолокацией телефона; при отличиях проверьте отметку.</p>
        <ul id="geoNoticeList"></ul>
        <form method="dialog"><button class="ghost-btn">Понятно</button></form>
      </dialog>
      <?php endif; ?>
      <?php if ($role === 'worker'): ?>
      <dialog id="vpnBlockedDialog" class="sklad-vpn-dialog">
        <h2>Выключите VPN</h2>
        <p>Обнаружен VPN или приватный ретранслятор. Отключите его и повторите отметку. Рабочая смена не открыта.</p>
        <form method="dialog"><button class="btn btn-start">Понятно</button></form>
      </dialog>
      <?php endif; ?>
      <dialog id="workErrorsDialog" class="sklad-geo-dialog work-errors-dialog" aria-labelledby="workErrorsTitle">
        <h2 id="workErrorsTitle">Ошибки за 2 недели</h2>
        <p id="workErrorsPeriod"></p>
        <div id="workErrorsList"></div>
        <form method="dialog"><button class="ghost-btn">Закрыть</button></form>
      </dialog>
      <div id="skladToast" class="sklad-toast" role="status"></div>
    </main>

    <script src="js/app.js?v=20261217-worker-pay"></script>
  <?php endif; ?>
  </body>
</html>
