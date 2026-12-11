<?php
require __DIR__ . '/../deploy/nostradamus-1503.ru/public_html/sklad/fbs-audit.php';
$file = tempnam(sys_get_temp_dir(), 'fbs-test-');
$now = strtotime('2026-12-11T12:00:00Z');
function check($value, $message) { if (!$value) throw new RuntimeException($message); }
function record($start, $end, $date = '2026-12-10') {
    return ['date' => $date, 'arrivalTime' => $start, 'leaveTime' => $end];
}
try {
    file_put_contents($file, json_encode(['checkedAt' => gmdate(DATE_ATOM, $now), 'acceptances' => [
        ['postingNumber' => 'test', 'acceptedAt' => '2026-12-10T10:07:00Z']]]));
    $run = fn($records, $time = null) => fbs_audit($records, $file, $time ?? $now);
    $before = record('2026-12-10T10:00:00+03:00', '2026-12-10T12:57:00+03:00');
    $after = record('2026-12-10T13:17:00+03:00', '2026-12-10T18:00:00+03:00');
    check(!$run([$before, $after])['days'], 'Exact 20 minute break must pass');
    $short = $after; $short['arrivalTime'] = '2026-12-10T13:16:59+03:00';
    check(count($run([$before, $short])['days']['2026-12-10']) === 1, 'One second overlap must flag');
    check(isset($run([record('2026-12-10T10:25:23+03:00', '2026-12-10T13:55:37+03:00')])['days']['2026-12-10']), 'Continuous shift must flag');
    check(!$run([])['days'], 'No work records is not a violation');
    check(!$run([$after], strtotime('2026-12-10T10:16:59Z'))['days'], 'Wait until full window ends');
    check(isset($run([record('2026-12-10T10:00:00+03:00', null)])['days']['2026-12-10']), 'Open work interval must flag');
    check($run([], $now + 37 * 3600)['stale'], 'Stale data must be explicit');
    check(fbs_audit([], $file . '-missing', $now)['stale'], 'Missing data must be explicit');
    file_put_contents($file, json_encode(['checkedAt' => gmdate(DATE_ATOM, $now), 'acceptances' => [
        ['postingNumber' => 'midnight', 'acceptedAt' => '2026-12-10T21:05:00Z']]]));
    $midnight = $run([record('2026-12-10T23:00:00+03:00', '2026-12-10T23:59:00+03:00')]);
    check(isset($midnight['days']['2026-12-10']), 'Cross-midnight overlap must flag affected work date');
    echo "PASS: exact break boundaries, second overlap, continuous/open shifts, delayed check, stale/missing data, midnight\n";
} finally { unlink($file); }
