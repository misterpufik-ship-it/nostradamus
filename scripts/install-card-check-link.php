<?php
// CLI-only, additive homepage patch for a targeted deployment from an isolated branch.
declare(strict_types=1);
if (PHP_SAPI !== 'cli' || $argc !== 2) {
    exit(1);
}
if (PHP_VERSION_ID < 70400) {
    fwrite(STDERR, "Use PHP 7.4+ (BeGet: /usr/local/bin/php8.3)\n");
    exit(1);
}
$root = realpath($argv[1]);
if ($root !== '/home/m/mrpuffch/nostradamus-1503.ru/public_html') {
    throw new RuntimeException('Unexpected deployment target');
}
$file = $root . '/index.php';
$source = file_get_contents($file);
if ($source === false) {
    throw new RuntimeException('Cannot read homepage');
}
$snippet = <<<'PHP'
// Keep the new service visible with existing saved homepage configurations.
if (!in_array('proverka-kartochek', array_column($config['services'] ?? [], 'id'), true)) {
    $config['services'][] = ['id' => 'proverka-kartochek', 'label' => 'Проверка карточек', 'href' => 'proverka-kartochek/', 'accent' => false];
}
PHP;
if (strpos($source, $snippet) !== false) {
    echo "Homepage link already installed\n";
    exit(0);
}
$anchor = '$config = load_homepage_config();';
if (substr_count($source, $anchor) !== 1) {
    throw new RuntimeException('Homepage anchor changed; no changes applied');
}
$backupDir = dirname($root, 2) . '/deploy_backups/nostradamus-card-check';
if (!is_dir($backupDir) && !mkdir($backupDir, 0700, true)) {
    throw new RuntimeException('Cannot create private backup directory');
}
$backup = $backupDir . '/index-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(4)) . '.php';
if (!copy($file, $backup)) {
    throw new RuntimeException('Cannot back up homepage');
}
$updated = str_replace($anchor, $anchor . "\n" . $snippet, $source);
$temporary = tempnam($root, '.card-check-');
if ($temporary === false || file_put_contents($temporary, $updated) !== strlen($updated)) {
    throw new RuntimeException('Cannot write homepage');
}
chmod($temporary, fileperms($file) & 0777);
if (!rename($temporary, $file)) {
    throw new RuntimeException('Cannot install homepage');
}
echo "Homepage link installed; previous homepage backed up outside webroot\n";
