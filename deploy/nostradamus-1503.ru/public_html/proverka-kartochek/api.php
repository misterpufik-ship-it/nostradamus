<?php
declare(strict_types=1);
session_start();
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
if (empty($_SESSION['admin_logged_in'])) {
    http_response_code(401);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'Войдите в админку Nostradamus, затем обновите мониторинг.'], JSON_UNESCAPED_UNICODE);
    exit;
}
session_write_close();
$private = '/home/m/mrpuffch/nostradamus-card-check';
$image = (string) ($_GET['image'] ?? '');
if ($image !== '') {
    $isImage = preg_match('/^[a-f0-9]{64}\.jpg$/D', $image) === 1;
    $isEvidence = preg_match('/^(ozon|wb)-[0-9]+-[0-9]+\.png$/D', $image) === 1;
    if (!$isImage && !$isEvidence) {
        http_response_code(400);
        exit;
    }
    $file = $private . ($isImage ? '/images/' : '/evidence/') . $image;
    if (!is_file($file)) {
        http_response_code(404);
        exit;
    }
    header('Content-Type: ' . ($isImage ? 'image/jpeg' : 'image/png'));
    readfile($file);
    exit;
}
header('Content-Type: application/json; charset=utf-8');
$file = $private . '/report.json';
if (!is_file($file)) {
    echo json_encode(['status' => 'not_started', 'matches' => [], 'platforms' => [], 'errors' => [], 'message' => 'Ожидается первый отчёт фонового сборщика.'], JSON_UNESCAPED_UNICODE);
    exit;
}
readfile($file);
