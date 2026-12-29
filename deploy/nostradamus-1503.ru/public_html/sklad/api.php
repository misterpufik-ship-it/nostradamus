<?php

declare(strict_types=1);

require __DIR__ . '/access.php';
require __DIR__ . '/fbs-audit.php';

header('Content-Type: application/json; charset=utf-8');

function log_sklad_error(string $action, int $status, string $reason): void
{
    global $role;
    $actions = ['connection', 'settings', 'records', 'payroll', 'finish', 'arrival', 'leave', 'fbs-audit', 'client-error'];
    $action = in_array($action, $actions, true) ? $action : 'unknown';
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    $now = work_now();
    try {
        $log = new PDO('sqlite:' . PRIVATE_DIR . '/errors.sqlite', null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 1,
        ]);
        $log->exec('CREATE TABLE IF NOT EXISTS errors (minute TEXT, role TEXT, method TEXT, action TEXT, status INTEGER, reason TEXT, count INTEGER,
            PRIMARY KEY (minute, role, method, action, status, reason))');
        $log->beginTransaction();
        $log->prepare('DELETE FROM errors WHERE minute < ?')->execute([$now->modify('-9 days')->format('Y-m-d')]);
        $log->prepare('INSERT INTO errors VALUES (?, ?, ?, ?, ?, ?, 1)
            ON CONFLICT (minute, role, method, action, status, reason) DO UPDATE SET count = count + 1')->execute([
            $now->format('Y-m-d H:i'), $role ?: 'guest', in_array($method, ['GET', 'POST', 'DELETE'], true) ? $method : 'other',
            $action, $status, $reason,
        ]);
        $log->commit();
    } catch (Throwable $failure) {
        error_log('sklad: diagnostic journal unavailable');
    }
}

function send_json(int $statusCode, array $payload): void
{
    if ($statusCode >= 400) {
        $action = $_GET['action'] ?? '';
        log_sklad_error(is_string($action) ? $action : '', $statusCode, $payload['error'] ?? 'Ошибка API');
    }
    http_response_code($statusCode);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function read_json(): array
{
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
        send_json(415, ['error' => 'Требуется JSON.']);
    }
    $raw = file_get_contents('php://input');
    $data = json_decode($raw ?: '{}', true);

    if (!is_array($data)) {
        send_json(400, ['error' => 'Некорректный JSON.']);
    }

    return $data;
}

function fetch_location_json(string $url): ?array
{
    $curl = curl_init($url);
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_TIMEOUT => 7,
        CURLOPT_USERAGENT => 'Nostradamus-Sklad/1.0 (+https://nostradamus-1503.ru/sklad/)',
        CURLOPT_HTTPHEADER => ['Accept: application/json'],
    ]);
    $body = curl_exec($curl);
    if (!is_string($body) || curl_getinfo($curl, CURLINFO_RESPONSE_CODE) !== 200) {
        return null;
    }
    $result = json_decode($body, true);
    return is_array($result) ? $result : null;
}

function require_direct_connection(bool $allowUnavailable = false): void
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    if (!filter_var($ip, FILTER_VALIDATE_IP)) {
        send_json(503, ['error' => 'Не удалось проверить подключение. Попробуйте ещё раз.']);
    }
    $result = fetch_location_json('https://api.vpndetection.io/' . $ip);
    if (($result['is_vpn'] ?? null) === true || ($result['is_tor'] ?? null) === true
        || ($result['is_relay'] ?? null) === true) {
        send_json(403, ['code' => 'VPN_BLOCKED', 'error' => 'Выключите VPN или приватный ретранслятор и повторите отметку.']);
    }
    if ($allowUnavailable && !is_bool($result['is_vpn'] ?? null)) {
        return;
    }
    if (($result['is_vpn'] ?? null) !== false || ($result['is_bogon'] ?? false) === true) {
        send_json(503, ['error' => 'Проверка VPN сейчас недоступна. Попробуйте ещё раз.']);
    }
}

function resolve_work_address($geo): array
{
    $latitude = $geo['latitude'] ?? null;
    $longitude = $geo['longitude'] ?? null;
    if (!is_numeric($latitude) || !is_numeric($longitude)
        || abs((float) $latitude) > 90 || abs((float) $longitude) > 180) {
        send_json(400, ['error' => 'Браузер не передал корректную геопозицию. Повторите отметку.']);
    }
    $position = ['lat' => round((float) $latitude, 6), 'lon' => round((float) $longitude, 6)];
    $data = fetch_location_json('https://nominatim.openstreetmap.org/reverse?' . http_build_query($position + [
        'format' => 'jsonv2', 'zoom' => 18, 'accept-language' => 'ru',
    ]));
    $label = trim((string) ($data['display_name'] ?? ''));
    if ($label === '') {
        send_json(503, ['error' => 'Не удалось определить адрес. Попробуйте отметить ещё раз.']);
    }
    return ['label' => mb_substr($label, 0, 500, 'UTF-8'), 'latitude' => $position['lat'], 'longitude' => $position['lon']];
}

function db(): PDO
{
    $configPath = __DIR__ . '/config/db.php';

    if (!file_exists($configPath)) {
        return sqlite_database();
    }

    $config = require $configPath;
    $dsn = sprintf(
        'mysql:host=%s;dbname=%s;charset=%s',
        $config['host'],
        $config['database'],
        $config['charset'] ?? 'utf8mb4'
    );

    return new PDO($dsn, $config['username'], $config['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
}

function sqlite_database(): PDO
{
    if (!is_dir(PRIVATE_DIR) && !mkdir(PRIVATE_DIR, 0700, true) && !is_dir(PRIVATE_DIR)) {
        throw new RuntimeException('Cannot create the private data directory.');
    }
    umask(0077);
    $pdo = new PDO('sqlite:' . PRIVATE_DIR . '/work-records.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec('CREATE TABLE IF NOT EXISTS work_records (
        id TEXT PRIMARY KEY NOT NULL,
        work_date TEXT NOT NULL,
        employee TEXT NOT NULL,
        arrival_time TEXT NOT NULL,
        arrival_label TEXT NOT NULL,
        arrival_latitude REAL,
        arrival_longitude REAL,
        leave_time TEXT,
        leave_label TEXT,
        leave_latitude REAL,
        leave_longitude REAL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_records_date ON work_records (work_date, employee, leave_time)');
    return $pdo;
}

function map_record(array $row): array
{
    return [
        'id' => $row['id'],
        'date' => $row['work_date'],
        'employee' => $row['display_name'] ?? $row['employee'],
        'arrivalTime' => $row['arrival_time'],
        'arrivalGeo' => [
            'label' => $row['arrival_label'],
            'latitude' => $row['arrival_latitude'] === null ? null : (float) $row['arrival_latitude'],
            'longitude' => $row['arrival_longitude'] === null ? null : (float) $row['arrival_longitude'],
        ],
        'leaveTime' => $row['leave_time'],
        'leaveGeo' => $row['leave_time'] === null ? null : [
            'label' => $row['leave_label'],
            'latitude' => $row['leave_latitude'] === null ? null : (float) $row['leave_latitude'],
            'longitude' => $row['leave_longitude'] === null ? null : (float) $row['leave_longitude'],
        ],
    ];
}

function ensure_settings(PDO $pdo): void
{
    $pdo->exec('CREATE TABLE IF NOT EXISTS sklad_settings (setting_key VARCHAR(100) PRIMARY KEY, setting_value VARCHAR(255) NOT NULL)');
}

function setting(PDO $pdo, string $key, string $default): string
{
    $stmt = $pdo->prepare('SELECT setting_value FROM sklad_settings WHERE setting_key = ?');
    $stmt->execute([$key]);
    $value = $stmt->fetchColumn();
    return $value === false ? $default : $value;
}

function save_setting(PDO $pdo, string $key, string $value): void
{
    $stmt = $pdo->prepare('REPLACE INTO sklad_settings (setting_key, setting_value) VALUES (?, ?)');
    $stmt->execute([$key, $value]);
}

function payroll_money($value, bool $optional = false): int
{
    if ($optional && $value === '') {
        return 0;
    }
    if (!is_string($value) || !preg_match('/^\d{1,6}(?:[.,]\d{1,2})?$/D', $value)) {
        send_json(400, ['error' => 'Введите суммы в рублях с точностью до копеек.']);
    }
    [$rubles, $kopecks] = array_pad(explode('.', str_replace(',', '.', $value)), 2, '');
    return (int) $rubles * 100 + (int) str_pad($kopecks, 2, '0');
}

function fortnight_bonus(DateTimeImmutable $monday): int
{
    $total = 0.0;
    for ($offset = 0; $offset < 14; $offset++) {
        $day = $monday->modify("+$offset days");
        $total += 1000000 / (int) $day->format('t');
    }
    return (int) round($total);
}

function work_now(): DateTimeImmutable
{
    return new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
}

function require_work_date(string $date, DateTimeImmutable $now): void
{
    if ($date !== $now->format('Y-m-d')) {
        send_json(403, ['error' => 'Сотрудник может менять отметки только за сегодня по московскому времени.']);
    }
}

function require_open_day(PDO $pdo, string $date): void
{
    if (setting($pdo, 'closed:' . $date, '') !== '') {
        send_json(409, ['error' => 'Рабочий день завершён. Изменения доступны только администратору.']);
    }
}

function fbs_count(PDO $pdo, string $date): int
{
    return max(0, min(5, (int) setting($pdo, 'fbs:' . $date, '0')));
}

function submitted_fbs_count(array $payload, PDO $pdo, string $date): int
{
    $count = $payload['fbsCount'] ?? max(1, fbs_count($pdo, $date));
    if (!is_int($count) || $count < 1 || $count > 5) {
        send_json(400, ['error' => 'Выберите количество поездок ФБС от 1 до 5.']);
    }
    return $payload['fbs'] ? $count : 0;
}

function handle_payroll(PDO $pdo): void
{
    $start = $_GET['start'] ?? '';
    $monday = is_string($start) ? DateTimeImmutable::createFromFormat('!Y-m-d', $start) : false;
    if (!$monday || $monday->format('Y-m-d') !== $start || $monday->format('N') !== '1') {
        send_json(400, ['error' => 'Выберите понедельник начала расчёта.']);
    }
    $end = $monday->modify('+13 days')->format('Y-m-d');
    $key = 'payroll:' . $start . ':';
    $autoBonus = fortnight_bonus($monday);
    $bonusEnabled = setting($pdo, $key . 'bonus_enabled', '') === '1';
    $legacyBonus = (int) setting($pdo, $key . 'bonus', '0');
    $dailySalary = (int) setting($pdo, $key . 'daily_salary', '0');
    $overrides = [];
    $dayKeys = [];
    for ($offset = 0; $offset < 14; $offset++) {
        $date = $monday->modify("+$offset days")->format('Y-m-d');
        $dayKeys[$date] = 'payroll_day:' . $date;
        $storedDay = setting($pdo, $dayKeys[$date], '');
        if ($storedDay !== '') {
            $overrides[$date] = json_decode($storedDay, true, 8, JSON_THROW_ON_ERROR);
        }
    }
    $stmt = $pdo->prepare("SELECT setting_key, setting_value FROM sklad_settings WHERE setting_key BETWEEN ? AND ?");
    $stmt->execute(['fbs:' . $start, 'fbs:' . $end]);
    $trips = [];
    $tripCounts = [];
    foreach ($stmt->fetchAll() as $row) {
        if ((int) $row['setting_value'] > 0 && (setting($pdo, 'closed:' . substr($row['setting_key'], 4), '') !== '' || substr($row['setting_key'], 4) < work_now()->format('Y-m-d'))) {
            $date = substr($row['setting_key'], 4);
            $tripCounts[$date] = fbs_count($pdo, $date);
            $trips[$date] = (int) setting($pdo, 'trip_pay:' . $date, '0');
        }
    }

    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $payload = read_json();
        $rate = payroll_money($payload['rate'] ?? null);
        $bonusEnabled = $payload['bonusEnabled'] ?? null;
        if (!is_bool($bonusEnabled)) {
            send_json(400, ['error' => 'Обновите страницу и выберите, начислять ли премию.']);
        }
        $extra = payroll_money($payload['extra'] ?? '', true);
        $tripRate = payroll_money($payload['tripRate'] ?? '', true);
        foreach ($trips as $date => $amount) {
            $trips[$date] = $tripRate * $tripCounts[$date];
        }
        $submittedDays = $payload['days'] ?? null;
        if ($submittedDays !== null) {
            if (!is_array($submittedDays) || array_diff_key($submittedDays, $dayKeys)) {
                send_json(400, ['error' => 'Проверьте даты ручных отметок.']);
            }
            $dailySalary = payroll_money($payload['dailySalary'] ?? '', true);
            $overrides = [];
            foreach ($submittedDays as $date => $day) {
                $kind = $day['kind'] ?? '';
                $mode = $day['mode'] ?? '';
                if ($kind === 'work') {
                    $hours = payroll_money($day['value'] ?? null);
                    if ($hours <= 0 || $hours > 2400) {
                        send_json(400, ['error' => 'Укажите отработанное время от 0 до 24 часов.']);
                    }
                    $overrides[$date] = ['kind' => $kind, 'value' => $hours];
                    continue;
                }
                if (!in_array($kind, ['sick', 'vacation'], true) || !in_array($mode, ['percent', 'fixed'], true)) {
                    send_json(400, ['error' => 'Проверьте тип отметки и способ оплаты.']);
                }
                $value = payroll_money($day['value'] ?? null);
                if ($mode === 'percent' && ($value > 10000 || $dailySalary === 0)) {
                    send_json(400, ['error' => 'Для оплаты по проценту укажите дневной оклад и процент от 0 до 100.']);
                }
                $overrides[$date] = ['kind' => $kind, 'mode' => $mode, 'value' => $value];
            }
        }
        $pdo->beginTransaction();
        save_setting($pdo, 'hourly_rate_kopecks', (string) $rate);
        save_setting($pdo, $key . 'trip_rate', (string) $tripRate);
        save_setting($pdo, 'fbs_trip_rate', (string) $tripRate);
        save_setting($pdo, $key . 'rate', (string) $rate);
        save_setting($pdo, $key . 'bonus_enabled', $bonusEnabled ? '1' : '0');
        save_setting($pdo, $key . 'bonus', '0');
        $legacyBonus = 0;
        save_setting($pdo, $key . 'extra', (string) $extra);
        foreach ($trips as $date => $amount) {
            save_setting($pdo, 'trip_pay:' . $date, (string) $amount);
        }
        if ($submittedDays !== null) {
            save_setting($pdo, $key . 'daily_salary', (string) $dailySalary);
            $removeDay = $pdo->prepare('DELETE FROM sklad_settings WHERE setting_key = ?');
            foreach ($dayKeys as $date => $settingKey) {
                if (isset($overrides[$date])) {
                    save_setting($pdo, $settingKey, json_encode($overrides[$date], JSON_THROW_ON_ERROR));
                } else {
                    $removeDay->execute([$settingKey]);
                }
            }
        }
        $pdo->commit();
    }
    $rate = setting($pdo, $key . 'rate', setting($pdo, 'hourly_rate_kopecks', ''));
    send_json(200, [
        'rateKopecks' => $rate === '' ? null : (int) $rate,
        'bonusEnabled' => $bonusEnabled,
        'autoBonus' => $autoBonus,
        'legacyBonus' => $legacyBonus,
        'extra' => (int) setting($pdo, $key . 'extra', '0'),
        'trips' => (object) $trips,
        'tripCounts' => (object) $tripCounts,
        'tripRate' => (int) setting($pdo, $key . 'trip_rate', setting($pdo, 'fbs_trip_rate', '0')),
        'dailySalary' => $dailySalary,
        'days' => (object) $overrides,
    ]);
}

function get_records(PDO $pdo, ?string $date, ?string $employee): array
{
    $conditions = [];
    $params = [];
    if ($date !== null) {
        $conditions[] = 'work_date = ?';
        $params[] = $date;
    }
    if ($employee !== null) {
        $conditions[] = 'employee = ?';
        $params[] = $employee;
    }
    $where = $conditions ? ' WHERE ' . implode(' AND ', $conditions) : '';
    $nameKey = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? "CONCAT('name:', id)" : "'name:' || id";
    $stmt = $pdo->prepare("SELECT work_records.*, setting_value AS display_name FROM work_records
        LEFT JOIN sklad_settings ON setting_key = $nameKey" . $where . ' ORDER BY arrival_time');
    $stmt->execute($params);
    return array_map('map_record', $stmt->fetchAll());
}

function find_open_record(PDO $pdo, string $employee, string $date): ?array
{
    $stmt = $pdo->prepare(
        'SELECT * FROM work_records
         WHERE employee = ? AND work_date = ? AND leave_time IS NULL
         ORDER BY arrival_time DESC
         LIMIT 1'
    );
    $stmt->execute([$employee, $date]);
    $record = $stmt->fetch();

    return $record ?: null;
}

if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === '--init-db') {
    db();
    echo "Database ready.\n";
    exit;
}

if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === '--fbs-audit') {
    $pdo = db();
    ensure_settings($pdo);
    echo json_encode(fbs_audit(get_records($pdo, null, WORKER), PRIVATE_DIR . '/fbs-acceptances.json'), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

start_access();
$role = access_role(passwords());

if (!$role) {
    send_json(401, ['error' => 'Войдите в систему.']);
}

try {
    $action = $_GET['action'] ?? '';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if ($action === 'client-error' && $method === 'POST' && $role === 'worker') {
        $report = read_json();
        if (!in_array($report['operation'] ?? null, ['arrival', 'leave', 'finish'], true)
            || !in_array($report['reason'] ?? null, ['geo_denied', 'geo_unavailable', 'geo_timeout', 'geo_unsupported'], true)) {
            send_json(400, ['error' => 'Некорректная диагностика.']);
        }
        log_sklad_error($report['operation'], 0, $report['reason']);
        send_json(200, ['ok' => true]);
    }
    if ($action === 'connection' && $method === 'GET') {
        if ($role !== 'worker') {
            send_json(403, ['error' => 'Недостаточно прав.']);
        }
        require_direct_connection(($_GET['purpose'] ?? '') === 'leave');
        send_json(200, ['ok' => true]);
    }

    if (($action === 'payroll' && $role !== 'owner'
            && !($role === 'worker' && $method === 'GET'))
        || (!in_array($action, ['payroll', 'settings'], true) && $method === 'POST' && $role !== 'worker')
        || ($method === 'DELETE' && $role !== 'owner')) {
        send_json(403, ['error' => 'Недостаточно прав.']);
    }
    $pdo = db();
    ensure_settings($pdo);

    if ($action === 'payroll' && in_array($method, ['GET', 'POST'], true)) {
        handle_payroll($pdo);
    }

    if ($action === 'finish' && $method === 'POST') {
        $payload = read_json();
        $now = work_now();
        $date = (string) ($payload['date'] ?? '');
        require_work_date($date, $now);
        if (($payload['confirmed'] ?? false) !== true || !is_bool($payload['fbs'] ?? null)) {
            send_json(400, ['error' => 'Подтвердите завершение дня.']);
        }
        if (setting($pdo, 'closed:' . $date, '') !== '') {
            send_json(200, ['closed' => true]);
        }
        $fbsCount = submitted_fbs_count($payload, $pdo, $date);
        $record = find_open_record($pdo, WORKER, $date);
        $geo = null;
        if ($record) {
            require_direct_connection(true);
            $geo = resolve_work_address($payload['geo'] ?? null);
        }
        $pdo->beginTransaction();
        if ($record) {
            $stmt = $pdo->prepare('UPDATE work_records SET leave_time = ?, leave_label = ?, leave_latitude = ?, leave_longitude = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND leave_time IS NULL');
            $stmt->execute([$now->format(DATE_ATOM), $geo['label'], $geo['latitude'], $geo['longitude'], $record['id']]);
        }
        save_setting($pdo, 'fbs:' . $date, (string) $fbsCount);
        save_setting($pdo, 'closed:' . $date, $now->format(DATE_ATOM));
        $pdo->commit();
        send_json(200, ['closed' => true]);
    }

    if ($action === 'settings' && in_array($method, ['GET', 'POST'], true)) {
        $date = $_GET['date'] ?? '';
        if (!is_string($date) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)
            || !checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
            send_json(400, ['error' => 'Выберите корректную дату.']);
        }
        if ($method === 'POST') {
            $payload = read_json();
            if ($role !== 'owner') {
                require_open_day($pdo, $date);
            }
            if (array_key_exists('name', $payload)) {
                if ($role !== 'worker') {
                    send_json(403, ['error' => 'Недостаточно прав.']);
                }
                $name = is_string($payload['name']) ? trim($payload['name']) : '';
                if ($name === '' || !preg_match('/^.{1,80}$/uD', $name)) {
                    send_json(400, ['error' => 'Введите имя длиной до 80 символов.']);
                }
                save_setting($pdo, 'worker_name', $name);
            } elseif (is_bool($payload['fbs'] ?? null)) {
                if ($role !== 'owner') {
                    require_work_date($date, work_now());
                }
                $count = submitted_fbs_count($payload, $pdo, $date);
                save_setting($pdo, 'fbs:' . $date, (string) $count);
            } else {
                send_json(400, ['error' => 'Укажите имя или отметку доставки.']);
            }
        }
        send_json(200, [
            'name' => setting($pdo, 'worker_name', 'Лера'),
            'fbs' => fbs_count($pdo, $date) > 0,
            'fbsCount' => max(1, fbs_count($pdo, $date)),
            'closed' => setting($pdo, 'closed:' . $date, '') !== '',
            'todayClosed' => setting($pdo, 'closed:' . work_now()->format('Y-m-d'), '') !== '',
            'fbsEditable' => $role === 'owner' || ($date === work_now()->format('Y-m-d') && setting($pdo, 'closed:' . $date, '') === ''),
        ]);
    }

    if ($method === 'GET' && $action === 'fbs-audit') {
        send_json(200, fbs_audit(get_records($pdo, null, WORKER), PRIVATE_DIR . '/fbs-acceptances.json'));
    }

    if ($method === 'GET' && $action === 'records') {
        send_json(200, ['records' => get_records($pdo, $_GET['date'] ?? null, $role === 'worker' ? WORKER : null)]);
    }

    if ($method === 'POST' && $action === 'arrival') {
        $payload = read_json();
        $now = work_now();
        $date = (string) ($payload['date'] ?? '');
        require_work_date($date, $now);
        require_open_day($pdo, $date);
        $employee = WORKER;

        if ($date === '' || $employee === '') {
            send_json(400, ['error' => 'Дата или сотрудник не указаны.']);
        }

        if (find_open_record($pdo, $employee, $date)) {
            send_json(409, ['error' => 'Приход уже отмечен. Сначала отметьте уход.']);
        }
        require_direct_connection();
        $geo = resolve_work_address($payload['arrivalGeo'] ?? null);

        $stmt = $pdo->prepare(
            'INSERT INTO work_records (
                id, work_date, employee, arrival_time, arrival_label, arrival_latitude, arrival_longitude
             ) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $pdo->beginTransaction();
        $stmt->execute([
            $payload['id'],
            $date,
            $employee,
            $now->format(DATE_ATOM),
            $geo['label'],
            $geo['latitude'],
            $geo['longitude'],
        ]);
        save_setting($pdo, 'name:' . $payload['id'], setting($pdo, 'worker_name', 'Лера'));
        $pdo->commit();

        send_json(201, ['records' => get_records($pdo, $date, WORKER), 'address' => $geo['label'], 'recordedAt' => $now->format(DATE_ATOM)]);
    }

    if ($method === 'POST' && $action === 'leave') {
        $payload = read_json();
        $now = work_now();
        $date = (string) ($payload['date'] ?? '');
        require_work_date($date, $now);
        require_open_day($pdo, $date);
        $employee = WORKER;
        $record = find_open_record($pdo, $employee, $date);

        if (!$record) {
            send_json(404, ['error' => 'Нет открытого прихода за сегодня для этого сотрудника.']);
        }
        require_direct_connection(true);
        $geo = resolve_work_address($payload['leaveGeo'] ?? null);

        $stmt = $pdo->prepare(
            'UPDATE work_records
             SET leave_time = ?, leave_label = ?, leave_latitude = ?, leave_longitude = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?'
        );
        $stmt->execute([
            $now->format(DATE_ATOM),
            $geo['label'],
            $geo['latitude'],
            $geo['longitude'],
            $record['id'],
        ]);

        send_json(200, ['records' => get_records($pdo, $date, WORKER), 'address' => $geo['label'], 'recordedAt' => $now->format(DATE_ATOM)]);
    }

    if ($method === 'DELETE' && $action === 'records') {
        $date = (string) ($_GET['date'] ?? '');

        if ($date === '') {
            send_json(400, ['error' => 'Дата не указана.']);
        }

        $pdo->beginTransaction();
        $nameKey = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? "CONCAT('name:', id)" : "'name:' || id";
        $names = $pdo->prepare("DELETE FROM sklad_settings WHERE setting_key IN (SELECT $nameKey FROM work_records WHERE work_date = ?)");
        $names->execute([$date]);
        $stmt = $pdo->prepare('DELETE FROM work_records WHERE work_date = ?');
        $stmt->execute([$date]);
        $daySettings = $pdo->prepare('DELETE FROM sklad_settings WHERE setting_key IN (?, ?, ?, ?)');
        $daySettings->execute(['fbs:' . $date, 'trip_pay:' . $date, 'payroll_day:' . $date, 'closed:' . $date]);
        $pdo->commit();
        send_json(200, ['records' => []]);
    }

    send_json(404, ['error' => 'Метод API не найден.']);
} catch (Throwable $error) {
    error_log('sklad API: ' . get_class($error));
    send_json(500, ['error' => 'Ошибка сервера или базы данных.']);
}
