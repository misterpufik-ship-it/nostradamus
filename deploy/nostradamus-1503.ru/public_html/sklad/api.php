<?php

declare(strict_types=1);

require __DIR__ . '/access.php';

header('Content-Type: application/json; charset=utf-8');

function send_json(int $statusCode, array $payload): void
{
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
        'employee' => $row['employee'],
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
    $stmt = $pdo->prepare('SELECT * FROM work_records' . $where . ' ORDER BY arrival_time');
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

start_access();
$role = access_role(passwords());
session_write_close();
if (!$role) {
    send_json(401, ['error' => 'Войдите в систему.']);
}

try {
    $action = $_GET['action'] ?? '';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if (($method === 'POST' && $role !== 'worker') || ($method === 'DELETE' && $role !== 'owner')) {
        send_json(403, ['error' => 'Недостаточно прав.']);
    }
    $pdo = db();

    if ($method === 'GET' && $action === 'records') {
        send_json(200, ['records' => get_records($pdo, $_GET['date'] ?? null, $role === 'worker' ? WORKER : null)]);
    }

    if ($method === 'POST' && $action === 'arrival') {
        $payload = read_json();
        $date = (string) ($payload['date'] ?? '');
        $employee = WORKER;

        if ($date === '' || $employee === '') {
            send_json(400, ['error' => 'Дата или сотрудник не указаны.']);
        }

        if (find_open_record($pdo, $employee, $date)) {
            send_json(409, ['error' => 'Приход уже отмечен. Сначала отметьте уход.']);
        }

        $stmt = $pdo->prepare(
            'INSERT INTO work_records (
                id, work_date, employee, arrival_time, arrival_label, arrival_latitude, arrival_longitude
             ) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([
            $payload['id'],
            $date,
            $employee,
            $payload['arrivalTime'],
            $payload['arrivalGeo']['label'],
            $payload['arrivalGeo']['latitude'],
            $payload['arrivalGeo']['longitude'],
        ]);

        send_json(201, ['records' => get_records($pdo, $date, WORKER)]);
    }

    if ($method === 'POST' && $action === 'leave') {
        $payload = read_json();
        $date = (string) ($payload['date'] ?? '');
        $employee = WORKER;
        $record = find_open_record($pdo, $employee, $date);

        if (!$record) {
            send_json(404, ['error' => 'Нет открытого прихода за сегодня для этого сотрудника.']);
        }

        $stmt = $pdo->prepare(
            'UPDATE work_records
             SET leave_time = ?, leave_label = ?, leave_latitude = ?, leave_longitude = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?'
        );
        $stmt->execute([
            $payload['leaveTime'],
            $payload['leaveGeo']['label'],
            $payload['leaveGeo']['latitude'],
            $payload['leaveGeo']['longitude'],
            $record['id'],
        ]);

        send_json(200, ['records' => get_records($pdo, $date, WORKER)]);
    }

    if ($method === 'DELETE' && $action === 'records') {
        $date = (string) ($_GET['date'] ?? '');

        if ($date === '') {
            send_json(400, ['error' => 'Дата не указана.']);
        }

        $stmt = $pdo->prepare('DELETE FROM work_records WHERE work_date = ?');
        $stmt->execute([$date]);
        send_json(200, ['records' => []]);
    }

    send_json(404, ['error' => 'Метод API не найден.']);
} catch (Throwable $error) {
    error_log('sklad API: ' . get_class($error));
    send_json(500, ['error' => 'Ошибка сервера или базы данных.']);
}
