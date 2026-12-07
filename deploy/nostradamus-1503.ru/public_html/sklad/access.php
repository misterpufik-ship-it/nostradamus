<?php
declare(strict_types=1);

const PRIVATE_DIR = __DIR__ . '/../../sklad-data';
const OWNER = 'Misterpufik';
const WORKER_LOGIN = 'Sklad';
const WORKER = 'склад';

function start_access(): void
{
    ini_set('session.use_strict_mode', '1');
    session_name('sklad_session');
    session_set_cookie_params([
        'path' => '/sklad/',
        'httponly' => true,
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
        'samesite' => 'Strict',
    ]);
    session_start();
    header('Cache-Control: no-store');
}

function passwords(): array
{
    $path = PRIVATE_DIR . '/.env';
    $values = [];
    foreach (is_readable($path) ? file($path, FILE_IGNORE_NEW_LINES) : [] as $line) {
        if (preg_match('/^(OWNER_PASSWORD|WORKER_PASSWORD)=(.*)$/', $line, $match)) {
            $values[$match[1]] = $match[2];
        }
    }
    return $values;
}

function configured(array $values): bool
{
    $owner = $values['OWNER_PASSWORD'] ?? '';
    $worker = $values['WORKER_PASSWORD'] ?? '';
    return strlen($owner) >= 8 && strlen($worker) >= 8 && $owner !== $worker;
}

function access_role(array $values): ?string
{
    if (!configured($values)) {
        return null;
    }
    $role = $_SESSION['role'] ?? null;
    $key = ['owner' => 'OWNER_PASSWORD', 'worker' => 'WORKER_PASSWORD'][$role ?? ''] ?? null;
    if (!$key || !hash_equals(hash('sha256', $values[$key]), $_SESSION['credential'] ?? '')) {
        return null;
    }
    return $role;
}
