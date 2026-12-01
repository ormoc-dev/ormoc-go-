<?php
/**
 * Public OrmocNU posts for the Community tab.
 * The Apify token stays in apify.local.php and is never sent to the browser.
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$root = dirname(__DIR__);
$cacheFile = $root . '/storage/facebook-posts.json';
$rawFile = $root . '/storage/apify-facebook-raw.json';
$secretFile = __DIR__ . '/apify.local.php';
$pageUrl = 'https://www.facebook.com/OrmocNU/';

function isRecentPost(array $post): bool
{
    $time = $post['time'] ?? '';
    if (!is_string($time) || $time === '') {
        return false;
    }
    $timestamp = strtotime($time);
    if ($timestamp === false) {
        return false;
    }
    return $timestamp >= time() - (2 * 24 * 60 * 60);
}

function keepRecent(array $payload): array
{
    if (!isset($payload['posts']) || !is_array($payload['posts'])) {
        return $payload;
    }
    $payload['posts'] = array_values(array_filter(
        $payload['posts'],
        static function ($post) {
            return is_array($post) && isRecentPost($post);
        }
    ));
    $payload['window'] = '2 days';
    return $payload;
}

function respond(array $payload, int $status = 200): void
{
    $payload = keepRecent($payload);
    http_response_code($status);
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($json === false) {
        $json = '{"ok":false,"error":"Could not encode posts.","posts":[]}';
    }
    echo $json;
    exit;
}

function readJsonFile(string $path): ?array
{
    if (!is_file($path)) {
        return null;
    }
    $decoded = json_decode((string) file_get_contents($path), true);
    return is_array($decoded) ? $decoded : null;
}

function clip(string $text, int $max): string
{
    $text = trim($text);
    if ($text === '') {
        return '';
    }
    if (function_exists('mb_strlen') && mb_strlen($text) > $max) {
        return rtrim(mb_substr($text, 0, $max - 1)) . '…';
    }
    if (strlen($text) > $max) {
        return rtrim(substr($text, 0, $max - 1)) . '…';
    }
    return $text;
}

function postType(string $text): string
{
    $haystack = strtolower($text);
    if (preg_match('/\b(alert|advisory|warning|closure|typhoon|flood|rain|earthquake|outage|interruption|break)\b/', $haystack)) {
        return 'alert';
    }
    if (preg_match('/\b(event|festival|market|concert|parade|celebration|invitation|join us)\b/', $haystack)) {
        return 'event';
    }
    return 'update';
}

function postImages(array $item): array
{
    $media = $item['media'] ?? [];
    if (!is_array($media)) {
        return [];
    }
    $images = [];
    $seen = [];
    foreach ($media as $entry) {
        if (!is_array($entry) || isVideoMedia($entry)) {
            continue;
        }
        $url = '';
        if (!empty($entry['image']['uri']) && is_string($entry['image']['uri'])) {
            $url = $entry['image']['uri'];
        } elseif (!empty($entry['photo_image']['uri']) && is_string($entry['photo_image']['uri'])) {
            $url = $entry['photo_image']['uri'];
        } elseif (!empty($entry['thumbnail']) && is_string($entry['thumbnail'])) {
            $url = $entry['thumbnail'];
        }
        if ($url === '') {
            continue;
        }
        $key = (string) ($entry['id'] ?? strtok($url, '?'));
        if ($key === '' || isset($seen[$key])) {
            continue;
        }
        $seen[$key] = true;
        $images[] = $url;
    }
    return $images;
}

function isVideoMedia(array $entry): bool
{
    $type = (string) ($entry['__typename'] ?? '');
    return $type === 'Video' || !empty($entry['videoId']) || !empty($entry['playable_duration_in_ms']);
}

function videoFromMedia(array $entry): ?array
{
    if (!isVideoMedia($entry)) {
        return null;
    }
    $poster = '';
    if (!empty($entry['thumbnailImage']['uri']) && is_string($entry['thumbnailImage']['uri'])) {
        $poster = $entry['thumbnailImage']['uri'];
    } elseif (!empty($entry['thumbnail']) && is_string($entry['thumbnail'])) {
        $poster = $entry['thumbnail'];
    } elseif (!empty($entry['image']['uri']) && is_string($entry['image']['uri'])) {
        $poster = $entry['image']['uri'];
    }
    $watchUrl = '';
    foreach (['permalink_url', 'url'] as $key) {
        $candidate = $entry[$key] ?? '';
        if (is_string($candidate) && str_contains($candidate, 'facebook.com')) {
            $watchUrl = $candidate;
            break;
        }
    }
    if ($poster === '' && $watchUrl === '') {
        return null;
    }
    $playback = '';
    $legacy = $entry['videoDeliveryLegacyFields'] ?? null;
    if (is_array($legacy) && !empty($legacy['browser_native_sd_url']) && is_string($legacy['browser_native_sd_url'])) {
        $playback = $legacy['browser_native_sd_url'];
    }
    return [
        'poster' => $poster,
        'src' => $playback,
        'url' => $watchUrl,
        'duration' => (int) ($entry['playable_duration_in_ms'] ?? 0),
        'width' => (int) ($entry['width'] ?? 0),
        'height' => (int) ($entry['height'] ?? 0),
    ];
}

function postVideos(array $item): array
{
    $videos = [];
    foreach ($item['media'] ?? [] as $entry) {
        if (!is_array($entry)) {
            continue;
        }
        $video = videoFromMedia($entry);
        if ($video) {
            $videos[] = $video;
        }
    }
    return $videos;
}

function sharedCard(array $item): ?array
{
    $shared = $item['sharedPost'] ?? null;
    if (!is_array($shared) || $shared === []) {
        return null;
    }

    $user = is_array($shared['user'] ?? null) ? $shared['user'] : [];
    $page = $shared['pageName'] ?? null;
    $author = (string) ($user['name'] ?? '');
    $avatar = (string) ($user['profilePic'] ?? '');
    if ($author === '' && is_array($page)) {
        $author = (string) ($page['name'] ?? '');
    } elseif ($author === '' && is_string($page)) {
        $author = $page;
    }
    if ($avatar === '' && is_array($page)) {
        $avatar = (string) ($page['profilePic'] ?? '');
    }

    $videos = [];
    $images = [];
    $seen = [];
    foreach ($shared['media'] ?? [] as $entry) {
        if (!is_array($entry)) {
            continue;
        }
        $video = videoFromMedia($entry);
        if ($video) {
            $videos[] = $video;
            continue;
        }
        $url = '';
        if (!empty($entry['image']['uri']) && is_string($entry['image']['uri'])) {
            $url = $entry['image']['uri'];
        } elseif (!empty($entry['thumbnail']) && is_string($entry['thumbnail'])) {
            $url = $entry['thumbnail'];
        }
        if ($url === '' || isset($seen[$url])) {
            continue;
        }
        $seen[$url] = true;
        $images[] = $url;
    }

    $sharedUrl = is_string($shared['url'] ?? null) ? $shared['url'] : '';
    if ($videos === [] && !empty($shared['isVideo']) && $sharedUrl !== '') {
        $videos[] = [
            'poster' => '',
            'url' => $sharedUrl,
            'duration' => 0,
            'width' => 0,
            'height' => 0,
        ];
    } elseif ($sharedUrl !== '' && $videos !== [] && $videos[0]['url'] === '') {
        $videos[0]['url'] = $sharedUrl;
    }

    $text = trim((string) ($shared['text'] ?? ''));
    if ($author === '' && $text === '' && $videos === [] && $images === []) {
        return null;
    }

    return [
        'author' => $author !== '' ? $author : 'Facebook',
        'avatar' => $avatar,
        'time' => is_string($shared['time'] ?? null) ? $shared['time'] : '',
        'text' => clip($text, 900),
        'videos' => $videos,
        'images' => $images,
    ];
}

function normalizeItem(array $item): ?array
{
    $text = trim((string) ($item['text'] ?? ''));
    $url = '';
    foreach (['url', 'topLevelUrl', 'facebookUrl'] as $key) {
        if (!empty($item[$key]) && is_string($item[$key])) {
            $url = $item[$key];
            break;
        }
    }
    if ($text === '' && $url === '') {
        return null;
    }

    $lines = preg_split("/\r\n|\n|\r/", $text) ?: [];
    $lines = array_values(array_filter(array_map('trim', $lines), static function ($line) {
        return $line !== '';
    }));
    $title = $lines[0] ?? 'Ormoc News update';
    $body = trim(implode("\n", array_slice($lines, 1)));
    if ($body === '') {
        $body = $text;
    }

    $author = 'Ormoc News and Updates';
    if (!empty($item['user']['name']) && is_string($item['user']['name'])) {
        $author = $item['user']['name'];
    } elseif (!empty($item['pageName']) && is_string($item['pageName'])) {
        $author = $item['pageName'];
    }

    $avatar = '';
    if (!empty($item['user']['profilePic']) && is_string($item['user']['profilePic'])) {
        $avatar = $item['user']['profilePic'];
    }

    $id = (string) ($item['postId'] ?? $item['facebookId'] ?? '');
    if ($id === '') {
        $id = substr(sha1($url . $title), 0, 16);
    }

    $time = '';
    if (!empty($item['time']) && is_string($item['time'])) {
        $time = $item['time'];
    } elseif (!empty($item['timestamp']) && is_numeric($item['timestamp'])) {
        $time = gmdate('c', (int) $item['timestamp']);
    }

    $images = postImages($item);
    $videos = postVideos($item);
    $shared = sharedCard($item);

    return [
        'id' => 'fb-' . $id,
        'type' => postType($text),
        'title' => clip($title, 88),
        'body' => clip($body, 1800),
        'author' => $author,
        'avatar' => $avatar,
        'place' => 'Ormoc',
        'time' => $time,
        'image' => $images[0] ?? ($videos[0]['poster'] ?? ($shared['videos'][0]['poster'] ?? '')),
        'images' => $images,
        'videos' => $videos,
        'shared' => $shared,
        'likes' => (int) ($item['likes'] ?? 0),
        'comments' => (int) ($item['comments'] ?? 0),
        'shares' => (int) ($item['shares'] ?? 0),
        'url' => $url,
    ];
}

function normalizeList(array $items): array
{
    $posts = [];
    $seen = [];
    foreach ($items as $item) {
        if (!is_array($item) || isset($item['error'])) {
            continue;
        }
        $post = normalizeItem($item);
        if (!$post || isset($seen[$post['id']])) {
            continue;
        }
        $seen[$post['id']] = true;
        $posts[] = $post;
    }
    return $posts;
}

function payloadFromItems(array $items, string $fetchedAt): array
{
    return [
        'ok' => true,
        'source' => 'https://www.facebook.com/OrmocNU',
        'fetchedAt' => $fetchedAt,
        'shape' => 3,
        'posts' => normalizeList($items),
    ];
}

function writeCache(string $cacheFile, array $payload): void
{
    $dir = dirname($cacheFile);
    if (!is_dir($dir)) {
        mkdir($dir, 0775, true);
    }
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($json === false) {
        $json = '{"ok":false,"posts":[]}';
    }
    file_put_contents($cacheFile, $json);
}

function isLocalRequest(): bool
{
    $remote = $_SERVER['REMOTE_ADDR'] ?? '';
    return $remote === '127.0.0.1' || $remote === '::1';
}

function fetchFromApify(string $token, string $pageUrl): array
{
    $endpoint = 'https://api.apify.com/v2/acts/apify~facebook-posts-scraper/run-sync-get-dataset-items?timeout=180&maxTotalChargeUsd=0.40';
    $body = json_encode([
        'startUrls' => [['url' => $pageUrl]],
        'resultsLimit' => 40,
        'onlyPostsNewerThan' => '2 days',
    ]);

    if (!function_exists('curl_init')) {
        return [0, '', 'PHP curl is not enabled'];
    }

    $ch = curl_init($endpoint);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
            'Accept: application/json',
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 200,
    ]);
    $raw = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $error = curl_error($ch);
    curl_close($ch);

    return [$code, is_string($raw) ? $raw : '', $error];
}

$cache = readJsonFile($cacheFile);
$refresh = isset($_GET['refresh']) && $_GET['refresh'] === '1';

if ($refresh && !isLocalRequest()) {
    respond(['ok' => false, 'error' => 'Refresh is only available on this computer.', 'posts' => $cache['posts'] ?? []], 403);
}

if (!$refresh && $cache && !empty($cache['posts'])) {
    $first = $cache['posts'][0] ?? null;
    $staleShape = (int) ($cache['shape'] ?? 0) < 3 || !is_array($first) || !array_key_exists('images', $first);
    if ($staleShape) {
        $raw = readJsonFile($rawFile);
        if (is_array($raw) && array_is_list($raw)) {
            $rebuilt = payloadFromItems($raw, (string) ($cache['fetchedAt'] ?? gmdate('c')));
            if (!empty($rebuilt['posts'])) {
                writeCache($cacheFile, $rebuilt);
                $cache = $rebuilt;
            }
        }
    }
    respond($cache);
}

if (!$refresh && !$cache) {
    $raw = readJsonFile($rawFile);
    if (is_array($raw) && array_is_list($raw)) {
        $payload = payloadFromItems($raw, gmdate('c'));
        if (!empty($payload['posts'])) {
            writeCache($cacheFile, $payload);
            respond($payload);
        }
    }
    respond([
        'ok' => false,
        'source' => $pageUrl,
        'posts' => [],
        'error' => 'OrmocNU posts are not ready yet.',
    ], 503);
}

set_time_limit(210);

if (!is_file($secretFile)) {
    respond(['ok' => false, 'error' => 'Apify token is missing on the server.', 'posts' => $cache['posts'] ?? []], 500);
}

$token = include $secretFile;
if (!is_string($token) || $token === '') {
    respond(['ok' => false, 'error' => 'Apify token is missing on the server.', 'posts' => $cache['posts'] ?? []], 500);
}

[$code, $raw, $error] = fetchFromApify($token, $pageUrl);
$decoded = json_decode($raw, true);

if ($code < 200 || $code >= 300 || !is_array($decoded)) {
    $message = 'Facebook refresh failed.';
    if (is_array($decoded) && !empty($decoded['error']['message'])) {
        $message = (string) $decoded['error']['message'];
    } elseif ($error !== '') {
        $message = $error;
    }
    if ($cache && !empty($cache['posts'])) {
        $cache['ok'] = false;
        $cache['error'] = $message;
        respond($cache, 200);
    }
    respond(['ok' => false, 'error' => $message, 'posts' => []], 502);
}

if (!array_is_list($decoded)) {
    $message = !empty($decoded['error']['message']) ? (string) $decoded['error']['message'] : 'Facebook refresh returned no posts.';
    if ($cache && !empty($cache['posts'])) {
        $cache['error'] = $message;
        respond($cache, 200);
    }
    respond(['ok' => false, 'error' => $message, 'posts' => []], 502);
}

file_put_contents($rawFile, json_encode($decoded, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
$payload = payloadFromItems($decoded, gmdate('c'));
if (empty($payload['posts'])) {
    if ($cache && !empty($cache['posts'])) {
        $cache['error'] = 'Facebook refresh returned no posts.';
        respond($cache, 200);
    }
    respond(['ok' => false, 'error' => 'Facebook refresh returned no posts.', 'posts' => []], 502);
}

writeCache($cacheFile, $payload);
respond($payload);
