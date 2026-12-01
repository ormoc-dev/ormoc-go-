<?php
/**
 * Public env for local Apache. Drops server secrets before the browser sees them.
 */
declare(strict_types=1);

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');

$file = dirname(__DIR__) . DIRECTORY_SEPARATOR . '.env';
if (!is_file($file)) {
    http_response_code(404);
    exit;
}

$lines = file($file, FILE_IGNORE_NEW_LINES);
if (!is_array($lines)) {
    http_response_code(500);
    exit;
}

foreach ($lines as $line) {
    if (preg_match('/^\s*APIFY_TOKEN\s*=/', $line)) {
        continue;
    }
    echo $line, "\n";
}
