<?php
/**
 * Local XAMPP launcher. The feed itself is api/facebook-posts.js.
 * Vercel calls that file directly and does not use this script.
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$script = __DIR__ . DIRECTORY_SEPARATOR . 'facebook-posts.js';
$candidates = array_filter([
    getenv('NODE') ?: '',
    'C:\\Program Files\\nodejs\\node.exe',
    'C:\\Program Files (x86)\\nodejs\\node.exe',
    'node',
]);

$node = '';
foreach ($candidates as $candidate) {
    if ($candidate === 'node' || is_file($candidate)) {
        $node = $candidate;
        break;
    }
}

if ($node === '' || !is_file($script)) {
    http_response_code(500);
    echo json_encode([
        'ok' => false,
        'error' => 'The posts API could not start.',
        'posts' => [],
    ]);
    exit;
}

$query = $_SERVER['QUERY_STRING'] ?? '';
$descriptors = [
    0 => ['pipe', 'r'],
    1 => ['pipe', 'w'],
    2 => ['pipe', 'w'],
];
$process = proc_open([$node, $script, $query], $descriptors, $pipes, dirname(__DIR__));
if (!is_resource($process)) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'The posts API could not start.', 'posts' => []]);
    exit;
}

fclose($pipes[0]);
$stdout = stream_get_contents($pipes[1]);
fclose($pipes[1]);
fclose($pipes[2]);
proc_close($process);

if (!is_string($stdout) || trim($stdout) === '') {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'The posts API returned nothing.', 'posts' => []]);
    exit;
}

echo $stdout;
