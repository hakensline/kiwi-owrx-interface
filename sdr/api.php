<?php
declare(strict_types=1);
// first launch: no config.php yet -> the page shows the way to setup.php
$CFG_FILE = is_file(__DIR__ . '/config.php') ? __DIR__ . '/config.php' : (is_file(__DIR__ . '/data/config.php') ? __DIR__ . '/data/config.php' : null);
if (!$CFG_FILE) {
    header('Content-Type: application/json; charset=utf-8');
    http_response_code(503);
    echo json_encode(['error' => 'setup', 'setup' => 'setup.php']);
    exit;
}
require $CFG_FILE;
// Journal: a visit stays LOG_KEEP_MIN minutes after the visitor's last sign of life, then it is deleted from the database.
// (Can be changed in config.php: const LOG_KEEP_MIN = 30;)
if (!defined('LOG_KEEP_MIN')) define('LOG_KEEP_MIN', 30);
function purge_sessions(PDO $pdo, int $now): void
{
    $cut = $now - LOG_KEEP_MIN * 60;
    $q = $pdo->prepare('SELECT COUNT(*) FROM sessions WHERE last < ?');
    $q->execute([$cut]);
    if ((int)$q->fetchColumn() > 0) $pdo->prepare('DELETE FROM sessions WHERE last < ?')->execute([$cut]);
}

// Visit history for the admin map: kept VISIT_KEEP_DAYS days (config.php can change it). No IP address is stored,
// only an approximate place (city, country, rounded coordinates) looked up from the address when the visitor arrives.
if (!defined('VISIT_KEEP_DAYS')) define('VISIT_KEEP_DAYS', 90);
function visits_schema(PDO $pdo): void
{
    $pdo->exec('CREATE TABLE IF NOT EXISTS visits (
        id TEXT PRIMARY KEY, callsign TEXT NOT NULL, started INTEGER NOT NULL, last INTEGER NOT NULL,
        freqs TEXT DEFAULT "", cc TEXT, country TEXT, city TEXT, lat REAL, lon REAL, local INTEGER DEFAULT 0)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS v_started ON visits(started)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS geo (k TEXT PRIMARY KEY, cc TEXT, country TEXT, city TEXT, lat REAL, lon REAL, t INTEGER NOT NULL)');
}
// the visitor's address: REMOTE_ADDR, or the first public address a proxy of the NAS passed on
function client_ip(): string
{
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    $pub = fn($x) => (bool)filter_var($x, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
    if (!$pub($ip)) {
        foreach (explode(',', (string)($_SERVER['HTTP_X_FORWARDED_FOR'] ?? '')) as $x) { $x = trim($x); if ($pub($x)) return $x; }
    }
    return $ip;
}
// approximate place of an address; null if it is a local address or no service answered. Cached 30 days (keyed by a salted hash).
function geolocate(string $ip): ?array
{
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return null;
    $pdo = db();
    $k = hash('sha256', $ip . SALT);
    $q = $pdo->prepare('SELECT cc, country, city, lat, lon FROM geo WHERE k = ? AND t > ?');
    $q->execute([$k, time() - 30 * 86400]);
    if ($r = $q->fetch()) return $r;
    $g = null;
    $j = json_decode((string)http_get('https://ipwho.is/' . rawurlencode($ip) . '?fields=success,country,country_code,city,latitude,longitude', 4, $c, $t, WEB_UA), true);
    if (is_array($j) && !empty($j['success']) && isset($j['latitude'], $j['longitude']))
        $g = ['cc' => $j['country_code'] ?? '', 'country' => $j['country'] ?? '', 'city' => $j['city'] ?? '', 'lat' => (float)$j['latitude'], 'lon' => (float)$j['longitude']];
    if (!$g) {
        $j = json_decode((string)http_get('http://ip-api.com/json/' . rawurlencode($ip) . '?fields=status,country,countryCode,city,lat,lon', 4, $c, $t, WEB_UA), true);
        if (is_array($j) && ($j['status'] ?? '') === 'success')
            $g = ['cc' => $j['countryCode'] ?? '', 'country' => $j['country'] ?? '', 'city' => $j['city'] ?? '', 'lat' => (float)$j['lat'], 'lon' => (float)$j['lon']];
    }
    if (!$g) return null;
    $g = ['cc' => substr(preg_replace('/[^A-Z]/', '', strtoupper((string)$g['cc'])), 0, 2), 'country' => clean($g['country'], 60), 'city' => clean($g['city'], 60),
          'lat' => round(max(-90, min(90, $g['lat'])), 2), 'lon' => round(max(-180, min(180, $g['lon'])), 2)];
    $pdo->prepare('INSERT OR REPLACE INTO geo (k, cc, country, city, lat, lon, t) VALUES (?,?,?,?,?,?,?)')->execute([$k, $g['cc'], $g['country'], $g['city'], $g['lat'], $g['lon'], time()]);
    return $g;
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

// Toujours HTTP 200 : le serveur web du Synology remplace le contenu des réponses
// d'erreur (4xx/5xx) par sa propre page, et on perdrait le message utile.
function out(array $d, int $code = 200): void
{
    if ($code >= 400) { $d['ok'] = false; $d['code'] = $code; }
    http_response_code(200);
    echo json_encode($d, JSON_UNESCAPED_UNICODE);
    exit;
}

function u_substr(string $s, int $start, int $len): string
{
    if (function_exists('mb_substr')) return mb_substr($s, $start, $len);
    if (function_exists('iconv_substr')) return (string)iconv_substr($s, $start, $len, 'UTF-8');
    return substr($s, $start, $len);
}

function u_strlen(string $s): int
{
    if (function_exists('mb_strlen')) return mb_strlen($s);
    return (int)preg_match_all('/./us', $s);
}

function hint(Throwable $e): string
{
    $m = $e->getMessage();
    if (stripos($m, 'could not find driver') !== false || stripos($m, 'Class "PDO"') !== false)
        return 'Extension PHP pdo_sqlite non activée (Web Station > Paramètres de script > PHP > profil > Extensions).';
    if (stripos($m, 'unable to open database') !== false || stripos($m, 'readonly') !== false || stripos($m, 'read-only') !== false)
        return 'Le dossier de la base n\'est pas accessible en écriture par l\'utilisateur http du NAS (dossier sdr/data).';
    if (stripos($m, 'open_basedir') !== false)
        return 'Le chemin de la base est hors des dossiers autorisés par PHP (open_basedir).';
    return 'Erreur serveur : ' . u_substr($m, 0, 160);
}

// the database used to be data/sdr.sqlite, a name anyone could download: move it to DB_PATH
function sdr_migrate_db(): void
{
    $old = __DIR__ . '/data/sdr.sqlite';
    if (DB_PATH === $old || is_file(DB_PATH) || !is_file($old)) return;
    try { $o = new PDO('sqlite:' . $old); $o->exec('PRAGMA wal_checkpoint(TRUNCATE)'); $o = null; } catch (Throwable $e) { /* rien */ }
    if (@rename($old, DB_PATH)) { @unlink($old . '-wal'); @unlink($old . '-shm'); }
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo) return $pdo;
    $dir = dirname(DB_PATH);
    if (!is_dir($dir)) @mkdir($dir, 0770, true);
    sdr_migrate_db();
    $pdo = new PDO('sqlite:' . DB_PATH);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    try { $pdo->exec('PRAGMA journal_mode=WAL'); } catch (Throwable $e) { /* pas grave */ }
    $pdo->exec('CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, callsign TEXT NOT NULL, started INTEGER NOT NULL, last INTEGER NOT NULL,
        freq REAL, mode TEXT, src TEXT, freqs TEXT DEFAULT "")');
    $pdo->exec('CREATE INDEX IF NOT EXISTS s_started ON sessions(started)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS book (
        id INTEGER PRIMARY KEY AUTOINCREMENT, callsign TEXT NOT NULL, msg TEXT NOT NULL,
        created INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0, iphash TEXT)');
    visits_schema($pdo);
    // replies to the guestbook (written in admin.php)
    $cols = array_column($pdo->query('PRAGMA table_info(book)')->fetchAll(), 'name');
    if (!in_array('reply', $cols, true)) { $pdo->exec('ALTER TABLE book ADD COLUMN reply TEXT'); $pdo->exec('ALTER TABLE book ADD COLUMN reply_at INTEGER'); }
    return $pdo;
}

function clean($s, int $max): string
{
    $s = (string)$s;
    $s = preg_replace('/[\x00-\x09\x0B-\x1F\x7F]/u', '', $s) ?? '';
    $s = trim(strip_tags($s));
    return u_substr($s, 0, $max);
}

function cleanCall($s): string
{
    $s = preg_replace('/\s+/u', ' ', clean($s, 20)) ?? '';
    return $s;
}

function iphash(): string
{
    return hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . SALT);
}

// ---------- TDoA (service de kiwisdr.com) : le NAS fait le relais ----------
// La page est en https et le service TDoA en http : le navigateur bloquerait les appels directs.
function tdoa_base(): string
{
    return rtrim(defined('TDOA_SERVER') ? (string)TDOA_SERVER : 'http://tdoa.kiwisdr.com', '/');
}

function http_get(string $url, int $timeout, ?int &$code = null, ?string &$ctype = null, string $ua = 'HB3YQQ-SDR (KiwiSDR TDoA relay)', bool $follow = false): ?string
{
    $code = 0; $ctype = '';
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => $follow, CURLOPT_MAXREDIRS => 3, CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => $timeout, CURLOPT_USERAGENT => $ua]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
        curl_close($ch);
        return $body === false ? null : (string)$body;
    }
    if (!ini_get('allow_url_fopen')) return null;
    $ctx = stream_context_create(['http' => ['timeout' => $timeout, 'ignore_errors' => true, 'follow_location' => $follow ? 1 : 0, 'max_redirects' => 3,
        'header' => 'User-Agent: ' . $ua . "\r\n"]]);
    $body = @file_get_contents($url, false, $ctx);
    if ($body === false) { $e = error_get_last(); $GLOBALS['http_err'] = $e ? substr((string)$e['message'], 0, 200) : ''; }
    foreach ($http_response_header ?? [] as $h) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $h, $m)) $code = (int)$m[1];
        elseif (stripos($h, 'content-type:') === 0) $ctype = trim(substr($h, 13));
    }
    return $body === false ? null : $body;
}

// public lists (Kiwis with GPS, known transmitters): kept a while in data/
function tdoa_cached(string $name, string $path, int $ttl, bool $cjson = false): ?array
{
    $file = dirname(DB_PATH) . '/tdoa-' . $name;
    if (is_file($file) && filemtime($file) > time() - $ttl) {
        $j = json_decode((string)file_get_contents($file), true);
        if (is_array($j)) return $j;
    }
    $body = http_get(tdoa_base() . '/' . $path, 20, $code);
    if ($body !== null && $code === 200) {
        if ($cjson) $body = preg_replace('#^\s*//.*$#m', '', $body);   // comment lines, as the Kiwi removes them
        $j = json_decode($body, true);
        if (is_array($j)) { @file_put_contents($file, json_encode($j)); return $j; }
    }
    if (is_file($file)) { $j = json_decode((string)file_get_contents($file), true); if (is_array($j)) return $j; }   // stale copy
    return null;
}

// ---------- propagation (N0NBH) and DX spots (HamQTH): the NAS fetches them for everyone, with a cache ----------
// Files in data/ end in .php and start with an exit line: the web server runs them instead of sending them.
const CACHE_HEAD = "<?php exit; ?>\n";
define('WEB_UA', 'SDR-interface (https://' . preg_replace('/[^a-z0-9.:-]/i', '', (string)($_SERVER['HTTP_HOST'] ?? 'localhost')) . ')');
// without curl or openssl, PHP cannot open https:// addresses: use http:// then (public data, read only)
function web_url(string $url): string
{
    return (!function_exists('curl_init') && !in_array('https', stream_get_wrappers(), true)) ? preg_replace('#^https://#', 'http://', $url) : $url;
}
function cache_read(string $file): ?array
{
    $r = @file_get_contents($file);
    if ($r === false) return null;
    if (strncmp($r, CACHE_HEAD, strlen(CACHE_HEAD)) === 0) $r = substr($r, strlen(CACHE_HEAD));
    $j = json_decode($r, true);
    return is_array($j) ? $j : null;
}
// fresh copy if younger than $ttl, otherwise one fetch for all visitors (lock); after a failure, wait a minute before trying again
function web_cached(string $name, string $url, int $ttl, callable $parse): ?array
{
    $file = dirname(DB_PATH) . '/cache-' . $name . '.php';
    $now = time();
    $c = cache_read($file);
    $fresh = fn($c) => $c && isset($c['d']) && ($c['t'] ?? 0) > $now - $ttl;
    if ($fresh($c)) return ['d' => $c['d'], 'age' => $now - $c['t'], 'stale' => false];
    $lock = @fopen(dirname(DB_PATH) . '/cache-lock.php', 'c');
    if ($lock) flock($lock, LOCK_EX);
    try {
        $c = cache_read($file);
        if ($fresh($c)) return ['d' => $c['d'], 'age' => $now - $c['t'], 'stale' => false];
        if (!$c || ($c['f'] ?? 0) < $now - 60) {
            $body = http_get(web_url($url), 12, $code, $ctype, WEB_UA, true);
            $d = ($body !== null && $code === 200) ? $parse($body) : null;
            if ($d !== null) {
                @file_put_contents($file, CACHE_HEAD . json_encode(['t' => $now, 'd' => $d], JSON_UNESCAPED_UNICODE));
                return ['d' => $d, 'age' => 0, 'stale' => false];
            }
            $c = ($c ?: ['t' => 0, 'd' => null]); $c['f'] = $now;   // remember the failure: no new try for a minute
            @file_put_contents($file, CACHE_HEAD . json_encode($c, JSON_UNESCAPED_UNICODE));
        }
        return ($c && isset($c['d'])) ? ['d' => $c['d'], 'age' => $now - ($c['t'] ?? $now), 'stale' => true] : null;
    } finally {
        if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
    }
}
function xml_attrs(string $s): array
{
    preg_match_all('#([a-z_]+)\s*=\s*"([^"]*)"#i', $s, $m, PREG_SET_ORDER);
    $a = [];
    foreach ($m as $x) $a[strtolower($x[1])] = $x[2];
    return $a;
}
function prop_parse(string $xml): ?array
{
    if (stripos($xml, '<solardata') === false) return null;
    $d = [];
    foreach (['updated', 'solarflux', 'aindex', 'kindex', 'xray', 'sunspots', 'protonflux', 'electonflux', 'aurora', 'solarwind', 'magneticfield', 'geomagfield', 'signalnoise', 'muf'] as $k) {
        $d[$k] = preg_match('#<' . $k . '>\s*([^<]*?)\s*</' . $k . '>#i', $xml, $m) ? mb_substr(trim(html_entity_decode($m[1], ENT_QUOTES, 'UTF-8')), 0, 40) : '';
    }
    $bands = [];
    if (preg_match_all('#<band\s([^>]*)>\s*([^<]*?)\s*</band>#i', $xml, $mm, PREG_SET_ORDER)) {
        foreach ($mm as $m) {
            $a = xml_attrs($m[1]);
            $n = $a['name'] ?? ''; $t = strtolower($a['time'] ?? '');
            if (preg_match('#^\d+m-\d+m$#', $n) && ($t === 'day' || $t === 'night')) $bands[$n][$t] = mb_substr(trim($m[2]), 0, 20);
        }
    }
    $d['bands'] = $bands;
    return ($d['solarflux'] !== '' || $bands) ? $d : null;
}
function spots_parse(string $body): ?array
{
    $j = json_decode($body, true);
    if (!is_array($j) || !isset($j['spots']) || !is_array($j['spots'])) return null;
    $out = [];
    foreach ($j['spots'] as $s) {
        if (!is_array($s)) continue;
        $f = (float)($s['freq'] ?? 0);
        $dx = strtoupper(trim((string)($s['dxcall'] ?? '')));
        if ($f <= 0 || $f > 3e7 || !preg_match('#^[A-Z0-9/]{2,15}$#', $dx)) continue;
        $out[] = [
            'dx' => $dx, 'f' => round($f, 1),
            'mode' => substr(preg_replace('#[^A-Z0-9]#', '', strtoupper((string)($s['mode'] ?? ''))), 0, 8),
            'de' => substr(preg_replace('#[^A-Z0-9/-]#', '', strtoupper((string)($s['spotter'] ?? ''))), 0, 15),
            'c' => mb_substr(trim(preg_replace('#[\x00-\x1f]#', ' ', (string)($s['comment'] ?? ''))), 0, 60),
            't' => preg_match('#^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$#', (string)($s['time'] ?? '')) ? (string)$s['time'] : '',
            'cty' => mb_substr(trim((string)($s['country'] ?? '')), 0, 40),
        ];
        if (count($out) >= 200) break;
    }
    return $out;
}

// the browser keeps some characters as they are in a query string: do the same for the TDoA server
function tdoa_query(string $q): string
{
    return preg_replace_callback('/[\x00-\x20"#<>\'\x7f-\xff]/', fn($m) => sprintf('%%%02X', ord($m[0])), $q);
}

$raw = file_get_contents('php://input');
$in = $raw ? (json_decode($raw, true) ?: []) : [];
$a = (string)($_GET['a'] ?? $in['a'] ?? '');
$now = time();

try {
    switch ($a) {
        case 'diag':
            $dir = dirname(DB_PATH);
            $d = [
                'php' => PHP_VERSION,
                'pdo' => class_exists('PDO'),
                'pdo_drivers' => class_exists('PDO') ? PDO::getAvailableDrivers() : [],
                'mbstring' => function_exists('mb_substr'),
                'db_dir_exists' => is_dir($dir),
                'db_dir_writable' => is_writable($dir),
                'db_file_exists' => is_file(DB_PATH),
                'db_file_writable' => is_file(DB_PATH) ? is_writable(DB_PATH) : null,
                'open_basedir' => ini_get('open_basedir') ?: '',
                'curl' => function_exists('curl_init'),
                'allow_url_fopen' => (bool)ini_get('allow_url_fopen'),
                'openssl' => extension_loaded('openssl'),
                'https' => in_array('https', stream_get_wrappers(), true),
                'user' => function_exists('posix_geteuid') && function_exists('posix_getpwuid') ? (posix_getpwuid(posix_geteuid())['name'] ?? '') : get_current_user(),
            ];
            try { db()->query('SELECT COUNT(*) FROM sessions')->fetchColumn(); $d['db'] = 'ok'; }
            catch (Throwable $e) { $d['db'] = hint($e); }
            out($d);

        case 'config':
            $src = array_map(fn($s) => [
                'id' => $s['id'], 'type' => $s['type'], 'name' => $s['name'], 'desc' => $s['desc'] ?? '',
                'ws' => $s['ws'], 'wss' => $s['wss'] ?? '', 'native' => $s['native'], 'defaultFreq' => $s['defaultFreq'] ?? null,
                'smeter_offset' => (float)($s['smeter_offset'] ?? 0),
            ], SOURCES);
            // the station's name, place and locator (setup.php writes them; without them the page keeps its own)
            $station = defined('STATION_NAME') ? ['name' => STATION_NAME, 'place' => defined('STATION_PLACE') ? STATION_PLACE : '', 'loc' => defined('STATION_LOC') ? STATION_LOC : ''] : null;
            out(['sources' => $src, 'keep_min' => LOG_KEEP_MIN, 'station' => $station]);

        case 'join':
            $call = cleanCall($in['callsign'] ?? '');
            if (u_strlen($call) < 2) out(['error' => 'Indicatif trop court'], 400);
            $pdo = db();
            purge_sessions($pdo, $now);
            $id = bin2hex(random_bytes(12));
            $pdo->prepare('INSERT INTO sessions (id, callsign, started, last) VALUES (?,?,?,?)')->execute([$id, $call, $now, $now]);
            $pdo->prepare('DELETE FROM visits WHERE started < ?')->execute([$now - VISIT_KEEP_DAYS * 86400]);
            $ip = client_ip();
            $local = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) ? 0 : 1;
            $pdo->prepare('INSERT INTO visits (id, callsign, started, last, local) VALUES (?,?,?,?,?)')->execute([$id, $call, $now, $now, $local]);
            // answer first, then look up the place (the visitor does not wait for it)
            echo json_encode(['id' => $id]);
            if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
            if (!$local) {
                try {
                    $g = geolocate($ip);
                    if ($g) $pdo->prepare('UPDATE visits SET cc = ?, country = ?, city = ?, lat = ?, lon = ? WHERE id = ?')->execute([$g['cc'], $g['country'], $g['city'], $g['lat'], $g['lon'], $id]);
                } catch (Throwable $e) { /* no place: the visit stays in the list without a point on the map */ }
            }
            exit;

        case 'ping':
        case 'leave':
            $id = preg_replace('/[^a-f0-9]/', '', (string)($in['id'] ?? ''));
            if (!$id) out(['error' => 'id'], 400);
            $pdo = db();
            $row = $pdo->prepare('SELECT freqs FROM sessions WHERE id = ?');
            $row->execute([$id]);
            $r = $row->fetch();
            if (!$r) out(['error' => 'session inconnue'], 404);
            if ($a === 'leave') {
                $pdo->prepare('UPDATE sessions SET last = ? WHERE id = ?')->execute([$now - 60, $id]);
                $pdo->prepare('UPDATE visits SET last = ? WHERE id = ?')->execute([$now, $id]);
                out(['ok' => true]);
            }
            $freq = round((float)($in['freq'] ?? 0), 2);
            // mode or decoder (usb, nfm, ft8, dab…), receiver id
            $mode = substr(preg_replace('/[^a-z0-9]/', '', strtolower((string)($in['mode'] ?? ''))), 0, 12);
            $src = substr(preg_replace('/[^a-z0-9_-]/', '', (string)($in['src'] ?? '')), 0, 20);
            $list = array_values(array_filter(explode(',', (string)$r['freqs'])));
            if ($freq > 0) {
                // newest first, as "kHz|receiver|mode"; one entry per frequency and receiver (old entries are plain "kHz")
                $k = (string)round($freq);
                $list = array_values(array_filter($list, function ($x) use ($k, $src) {
                    $p = explode('|', $x);
                    return !($p[0] === $k && (!isset($p[1]) || $p[1] === $src));
                }));
                array_unshift($list, $k . '|' . $src . '|' . $mode);
                $list = array_slice($list, 0, 10);
            }
            $pdo->prepare('UPDATE sessions SET last = ?, freq = ?, mode = ?, src = ?, freqs = ? WHERE id = ?')
                ->execute([$now, $freq, $mode, $src, implode(',', $list), $id]);
            $pdo->prepare('UPDATE visits SET last = ?, freqs = ? WHERE id = ?')->execute([$now, implode(',', $list), $id]);
            out(['ok' => true]);

        case 'live':
            purge_sessions(db(), $now);
            $q = db()->prepare('SELECT callsign, started, freq, mode, src FROM sessions WHERE last > ? ORDER BY started');
            $q->execute([$now - 50]);
            out(['live' => $q->fetchAll()]);

        case 'log':
            // journal des connexions : seulement pour l'admin connecté dans admin.php (même cookie de session)
            if (empty($_COOKIE['sdradmin'])) out(['error' => 'Réservé à l\'admin']);
            session_name('sdradmin');
            session_start(['read_and_close' => true]);
            if (empty($_SESSION['admin'])) out(['error' => 'Réservé à l\'admin']);
            purge_sessions(db(), $now);
            $q = db()->prepare('SELECT callsign, started, last, freqs, freq, mode, src FROM sessions WHERE last >= ? ORDER BY started DESC LIMIT 60');
            $q->execute([$now - LOG_KEEP_MIN * 60]);
            out(['log' => $q->fetchAll(), 'keep_min' => LOG_KEEP_MIN]);

        case 'book':
            $q = db()->query('SELECT callsign, msg, created, reply, reply_at FROM book WHERE approved = 1 ORDER BY created DESC LIMIT 30');
            out(['book' => $q->fetchAll()]);

        case 'post':
            if (!empty($in['website'])) out(['ok' => true, 'pending' => true]); // piège à robots
            $call = cleanCall($in['callsign'] ?? '');
            $msg = clean($in['msg'] ?? '', 500);
            if (u_strlen($call) < 2) out(['error' => 'Indique ton indicatif ou ton prénom.'], 400);
            if (u_strlen($msg) < 3) out(['error' => 'Message trop court.'], 400);
            if (preg_match_all('#https?://#i', $msg) > 1) out(['error' => 'Un seul lien par message.'], 400);
            $pdo = db();
            $h = iphash();
            $q = $pdo->prepare('SELECT COUNT(*) FROM book WHERE iphash = ? AND created > ?');
            $q->execute([$h, $now - 120]);
            if ((int)$q->fetchColumn() > 0) out(['error' => 'Attends deux minutes avant un nouveau message.'], 429);
            $pdo->prepare('INSERT INTO book (callsign, msg, created, approved, iphash) VALUES (?,?,?,?,?)')
                ->execute([$call, $msg, $now, BOOK_AUTO_APPROVE ? 1 : 0, $h]);
            out(['ok' => true, 'pending' => !BOOK_AUTO_APPROVE]);

        case 'status':
            $cache = sys_get_temp_dir() . '/hb3yqq_sdr_status.json';
            if (is_file($cache) && filemtime($cache) > $now - 15) { echo file_get_contents($cache); exit; }
            $res = [];
            foreach (SOURCES as $s) {
                if (($s['type'] ?? '') !== 'kiwi' || empty($s['status'])) continue;
                $ctx = stream_context_create(['http' => ['timeout' => 3]]);
                $txt = @file_get_contents($s['status'], false, $ctx);
                if ($txt === false) continue;
                $kv = [];
                foreach (explode("\n", $txt) as $line) {
                    $p = strpos($line, '=');
                    if ($p !== false) $kv[substr($line, 0, $p)] = substr($line, $p + 1);
                }
                $res[$s['id']] = [
                    'users' => (int)($kv['users'] ?? 0), 'users_max' => (int)($kv['users_max'] ?? 0),
                    'snr' => $kv['snr'] ?? '', 'offline' => ($kv['offline'] ?? 'no') === 'yes',
                ];
            }
            $json = json_encode($res);
            @file_put_contents($cache, $json);
            echo $json;
            exit;

        case 'tdoa_hosts':
            $j = tdoa_cached('hosts.json', 'tdoa/files/kiwi.gps.json', 600);
            if ($j === null) out(['ok' => false, 'error' => 'Le service TDoA (' . tdoa_base() . ') ne répond pas.']);
            out(['ok' => true, 'hosts' => $j]);

        case 'tdoa_refs':
            $j = tdoa_cached('refs.json', 'tdoa/refs.cjson', 86400, true);
            out(['ok' => $j !== null, 'refs' => $j ?? []]);

        case 'tdoa_submit':
            $q = (string)($in['q'] ?? '');
            if ($q !== '' && $q[0] !== '?') $q = '?' . $q;
            if (strlen($q) > 3000 || !preg_match('/&key=\d{5}(&|$)/', $q) || !preg_match('/&h=[^&]+/', $q) || preg_match('/[\r\n#]/', $q))
                out(['ok' => false, 'error' => 'Demande TDoA invalide.']);
            // one measurement at a time per visitor
            $rl = dirname(DB_PATH) . '/tdoa-rate.json';
            $rate = is_file($rl) ? (json_decode((string)file_get_contents($rl), true) ?: []) : [];
            $h = iphash();
            foreach ($rate as $k => $t) if ($t < $now - 3600) unset($rate[$k]);
            if (isset($rate[$h]) && $rate[$h] > $now - 45) out(['ok' => false, 'error' => 'Attends un peu avant de relancer une mesure.']);
            $rate[$h] = $now;
            @file_put_contents($rl, json_encode($rate));
            // the job runs for minutes: keep the request to the TDoA server open even if the browser goes away
            ignore_user_abort(true);
            @set_time_limit(0);
            $body = http_get(tdoa_base() . '/php/tdoa.php' . tdoa_query($q), 900, $code);
            if ($body === null || $code === 0) out(['ok' => false, 'error' => 'Le service TDoA (' . tdoa_base() . ') ne répond pas.']);
            out(['ok' => $code === 200, 'http' => $code]);

        case 'tdoa_file':
            $key = (string)($_GET['key'] ?? '');
            $f = (string)($_GET['f'] ?? '');
            if (!preg_match('/^\d{5}$/', $key) || !preg_match('/^[A-Za-z0-9 _.\-]{1,100}\.(json|png)$/', $f) || strpos($f, '..') !== false)
                out(['ok' => false, 'error' => 'fichier refusé']);
            $body = http_get(tdoa_base() . '/tdoa/files/' . $key . '/' . rawurlencode($f), 30, $code);
            if ($body === null || $code === 0) out(['ok' => false, 'code' => 'down', 'error' => 'Le service TDoA ne répond pas.']);
            if ($code !== 200) out(['ok' => false, 'code' => 'notfound', 'http' => $code]);
            if (substr($f, -4) === '.png') {
                header('Content-Type: image/png');
                header('Cache-Control: max-age=3600');
            }
            echo $body;   // JSON as it is: progress.json can be cut short while the job runs
            exit;

        case 'prop':
            $r = web_cached('prop', 'https://www.hamqsl.com/solarxml.php', 3600, 'prop_parse');
            if ($r === null) out(['ok' => false, 'error' => 'Les données de propagation ne répondent pas.', 'why' => $GLOBALS['http_err'] ?? '']);
            out(['ok' => true, 'prop' => $r['d'], 'age' => $r['age'], 'stale' => $r['stale']]);

        case 'spots':
            $r = web_cached('spots', 'https://www.hamqth.com/api/v2/spots?limit=200', 60, 'spots_parse');
            if ($r === null) out(['ok' => false, 'error' => 'Les spots DX ne répondent pas.', 'why' => $GLOBALS['http_err'] ?? '']);
            out(['ok' => true, 'spots' => $r['d'], 'age' => $r['age'], 'stale' => $r['stale']]);

        default:
            out(['error' => 'action inconnue'], 400);
    }
} catch (Throwable $e) {
    error_log('sdr api: ' . $e->getMessage());
    out(['error' => hint($e)], 500);
}
