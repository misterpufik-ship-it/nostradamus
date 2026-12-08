<?php
// Included only by authenticated admin screens. Receipt contains no database data.
function laptop_backup_message(): string
{
    $path = __DIR__ . '/../../sklad-data/laptop-backup.json';
    $receipt = is_readable($path) ? json_decode((string) file_get_contents($path), true) : null;
    try {
        $date = empty($receipt['completed_at']) ? null : new DateTimeImmutable($receipt['completed_at']);
    } catch (Exception $e) {
        $date = null;
    }
    if (!$date) {
        return 'Копия базы на ноутбук: успешное скачивание пока не подтверждено.';
    }
    $formatted = $date->setTimezone(new DateTimeZone('Asia/Singapore'))->format('d.m.Y H:i');
    $stale = $date->getTimestamp() < time() - 8 * 86400;
    return 'Последняя копия базы на ноутбук: ' . $formatted . ' (Сингапур, UTC+8).'
        . ($stale ? ' Копия старше недели — проверьте ноутбук и подключение.' : '');
}
