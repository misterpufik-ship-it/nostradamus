<?php
declare(strict_types=1);

// Actual Ozon acceptance timestamps only; payroll and work records are never changed.
function fbs_audit(array $records, string $path, ?int $now = null): array
{
    $now ??= time();
    $data = is_file($path) ? json_decode((string) file_get_contents($path), true) : null;
    if (!is_array($data) || !isset($data['checkedAt'], $data['acceptances'])) {
        return ['checkedAt' => null, 'stale' => true, 'days' => []];
    }
    $days = [];
    $zone = new DateTimeZone('Europe/Moscow');
    foreach ($data['acceptances'] as $acceptance) {
        $accepted = strtotime((string) ($acceptance['acceptedAt'] ?? ''));
        if (!$accepted || $accepted + 600 > $now) continue; // Wait for the entire return window.
        $start = $accepted - 600;
        $end = $accepted + 600;
        $overlaps = [];
        foreach ($records as $record) {
            $arrival = strtotime($record['arrivalTime']);
            $leave = $record['leaveTime'] ? strtotime($record['leaveTime']) : $now;
            if ($arrival !== false && $leave !== false && $leave > $arrival && $arrival < $end && $leave > $start) {
                $overlaps[] = ['date' => $record['date'], 'from' => max($arrival, $start), 'to' => min($leave, $end)];
            }
        }
        $date = (new DateTimeImmutable('@' . $accepted))->setTimezone($zone)->format('Y-m-d');
        foreach (array_unique(array_column($overlaps, 'date')) as $workDate) {
            $days[$workDate][] = [
                'postingNumber' => $acceptance['postingNumber'],
                'acceptedAt' => gmdate(DATE_ATOM, $accepted),
                'windowStart' => gmdate(DATE_ATOM, $start),
                'windowEnd' => gmdate(DATE_ATOM, $end),
                'acceptanceDate' => $date,
            ];
        }
    }
    foreach ($days as &$findings) {
        usort($findings, fn($a, $b) => [$a['acceptedAt'], $a['postingNumber']] <=> [$b['acceptedAt'], $b['postingNumber']]);
    }
    unset($findings);
    krsort($days);
    $checked = strtotime((string) $data['checkedAt']);
    return ['checkedAt' => $data['checkedAt'], 'stale' => !$checked || $now - $checked > 36 * 3600, 'days' => $days];
}
