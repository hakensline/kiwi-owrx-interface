<?php
declare(strict_types=1);
$CFG_FILE = is_file(__DIR__ . '/config.php') ? __DIR__ . '/config.php' : (is_file(__DIR__ . '/data/config.php') ? __DIR__ . '/data/config.php' : null);
if (!$CFG_FILE) { header('Location: setup.php'); exit; }   // first launch
require $CFG_FILE;
// page privée : pas d'affichage dans une autre page, pas de cache, pas d'indexation
header('X-Frame-Options: DENY');
header("Content-Security-Policy: frame-ancestors 'none'");
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
// cookie de session : invisible pour JavaScript, envoyé seulement par ce site, en HTTPS quand la page l'est
session_name('sdradmin');
session_set_cookie_params(['lifetime' => 0, 'path' => rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/'), '/') . '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Strict']);
session_start();

function h($s): string { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }
if (!defined('LOG_KEEP_MIN')) define('LOG_KEEP_MIN', 30);   // same rule as api.php: visits deleted N minutes after leaving
if (!defined('VISIT_KEEP_DAYS')) define('VISIT_KEEP_DAYS', 90);   // same rule as api.php: visit history for the map
// "7074|kiwi|ft8,27005|owrx|nfm" (older entries: "7074") -> "7074 FT8 (kiwi) · 27005 NFM (owrx)"
function fq_list(string $s): string
{
    $out = [];
    foreach (array_filter(explode(',', $s)) as $e) {
        $p = explode('|', $e);
        $out[] = $p[0] . (($p[2] ?? '') !== '' ? ' ' . strtoupper($p[2]) : '') . (($p[1] ?? '') !== '' ? ' (' . $p[1] . ')' : '');
    }
    return implode(' · ', $out);
}
// the database used to be data/sdr.sqlite, a name anyone could download: move it to DB_PATH
function sdr_migrate_db(): void
{
    $old = __DIR__ . '/data/sdr.sqlite';
    if (DB_PATH === $old || is_file(DB_PATH) || !is_file($old)) return;
    try { $o = new PDO('sqlite:' . $old); $o->exec('PRAGMA wal_checkpoint(TRUNCATE)'); $o = null; } catch (Throwable $e) { /* rien */ }
    if (@rename($old, DB_PATH)) { @unlink($old . '-wal'); @unlink($old . '-shm'); }
}

if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16));
$err = '';

function admin_configured(): bool
{
    return (defined('ADMIN_PASSWORD_HASH') && ADMIN_PASSWORD_HASH !== '') || (defined('ADMIN_PASSWORD') && ADMIN_PASSWORD !== 'change-moi' && ADMIN_PASSWORD !== '');
}
function admin_check(string $pw): bool
{
    if (defined('ADMIN_PASSWORD_HASH') && ADMIN_PASSWORD_HASH !== '') return password_verify($pw, ADMIN_PASSWORD_HASH);
    return admin_configured() && hash_equals((string)ADMIN_PASSWORD, $pw);
}
// mots de passe faux : 5 essais par adresse, puis 15 minutes d'attente (compteur dans la base)
const LOGIN_MAX = 5;
const LOGIN_WINDOW = 900;
function login_fails_db(): ?PDO
{
    try {
        sdr_migrate_db();
        $p = new PDO('sqlite:' . DB_PATH);
        $p->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $p->exec('CREATE TABLE IF NOT EXISTS admin_fails (k TEXT PRIMARY KEY, n INTEGER NOT NULL, first INTEGER NOT NULL)');
        $p->prepare('DELETE FROM admin_fails WHERE first < ?')->execute([time() - LOGIN_WINDOW]);
        return $p;
    } catch (Throwable $e) { return null; }
}
if (isset($_POST['password'])) {
    $fdb = login_fails_db();
    $fkey = hash('sha256', (defined('SALT') ? SALT : '') . '|admin|' . ($_SERVER['REMOTE_ADDR'] ?? ''));
    $fails = 0;
    if ($fdb) { $q = $fdb->prepare('SELECT n FROM admin_fails WHERE k = ?'); $q->execute([$fkey]); $fails = (int)$q->fetchColumn(); }
    if ($fails >= LOGIN_MAX) {
        sleep(1);
        $err = 'Trop d\'essais. Réessaie dans 15 minutes.';
    } elseif (admin_configured() && admin_check((string)$_POST['password'])) {
        session_regenerate_id(true);
        $_SESSION['admin'] = true;
        if ($fdb) $fdb->prepare('DELETE FROM admin_fails WHERE k = ?')->execute([$fkey]);
    } else {
        sleep(1);
        if ($fdb && admin_configured()) $fdb->prepare('INSERT INTO admin_fails (k, n, first) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1')->execute([$fkey, time()]);
        $err = admin_configured() ? 'Mot de passe incorrect.' : 'Définis d\'abord le mot de passe dans config.php.';
    }
}
if (isset($_GET['logout'])) { session_destroy(); header('Location: admin.php'); exit; }

$ok = !empty($_SESSION['admin']);
$pdo = null;
if ($ok) {
    sdr_migrate_db();
    $pdo = new PDO('sqlite:' . DB_PATH);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('CREATE TABLE IF NOT EXISTS book (id INTEGER PRIMARY KEY AUTOINCREMENT, callsign TEXT NOT NULL, msg TEXT NOT NULL, created INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0, iphash TEXT)');
    $cols = array_column($pdo->query('PRAGMA table_info(book)')->fetchAll(), 'name');
    if (!in_array('reply', $cols, true)) { $pdo->exec('ALTER TABLE book ADD COLUMN reply TEXT'); $pdo->exec('ALTER TABLE book ADD COLUMN reply_at INTEGER'); }
    $pdo->exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, callsign TEXT NOT NULL, started INTEGER NOT NULL, last INTEGER NOT NULL, freq REAL, mode TEXT, src TEXT, freqs TEXT DEFAULT "")');
    if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['act']) && hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) {
        $id = (int)($_POST['id'] ?? 0);
        if ($_POST['act'] === 'approve') $pdo->prepare('UPDATE book SET approved = 1 WHERE id = ?')->execute([$id]);
        if ($_POST['act'] === 'hide') $pdo->prepare('UPDATE book SET approved = 0 WHERE id = ?')->execute([$id]);
        if ($_POST['act'] === 'delete') $pdo->prepare('DELETE FROM book WHERE id = ?')->execute([$id]);
        if ($_POST['act'] === 'reply') {   // empty text = reply removed
            $r = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string)($_POST['reply'] ?? '')));
            $r = mb_substr($r, 0, 1000);
            $pdo->prepare('UPDATE book SET reply = ?, reply_at = ? WHERE id = ?')->execute([$r === '' ? null : $r, $r === '' ? null : time(), $id]);
        }
        header('Location: admin.php'); exit;
    }
}
?><!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin <?= h(defined('STATION_NAME') ? STATION_NAME : 'HB3YQQ / CHOCO69') ?> SDR</title>
<link rel="stylesheet" href="lib/leaflet.css">
<style>
body{margin:0;background:#0A0E13;color:#E6EDF3;font:14px Inter,system-ui,sans-serif;padding:24px}
.c{max-width:1500px;margin:0 auto}
.top{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:20px;align-items:start}
.bookcol{max-height:720px;overflow:auto;padding-right:4px}.bookcol h2{margin-top:28px}h3{font-size:15px;margin:14px 0 6px}
@media (max-width:1000px){.top{grid-template-columns:1fr}.bookcol{max-height:none}}
#map{height:520px;border-radius:12px;border:1px solid #1E2733;background:#0D131B;margin:10px 0}
.leaflet-container{font:13px Inter,system-ui,sans-serif}
.leaflet-popup-content-wrapper,.leaflet-popup-tip{background:#111821;color:#E6EDF3;border:1px solid #2A3644}
.leaflet-popup-content{margin:10px 12px;max-height:260px;overflow:auto}
.leaflet-control-attribution{background:rgba(255,255,255,.8)!important;color:#333}.leaflet-control-attribution a{color:#0050A0}
.per{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.per button.on{border-color:#FFB547;color:#FFB547}
.stats{display:flex;gap:10px;flex-wrap:wrap;margin:8px 0}.stats div{background:#111821;border:1px solid #1E2733;border-radius:10px;padding:8px 12px}.stats b{font-size:18px;display:block}
.legend{display:flex;gap:14px;flex-wrap:wrap;color:#8B98A8;font-size:12px}.legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px}
.tw{overflow-x:auto;margin-top:14px}
h1{font-size:22px}h2{font-size:17px;margin-top:28px}
.m{background:#111821;border:1px solid #1E2733;border-radius:12px;padding:12px;margin:8px 0}
.m small{color:#8B98A8}
.m p{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}
.rep{border-left:3px solid #FFB547;padding:4px 0 4px 10px;margin:10px 0 4px}.rep p{margin:4px 0}
.rf{margin-top:8px}.rf summary{cursor:pointer;color:#FFB547;font-size:13px}.rf textarea{width:100%;box-sizing:border-box;margin:8px 0;background:#0D131B;color:#E6EDF3;border:1px solid #2A3644;border-radius:8px;padding:8px;font:inherit}
button,input{font:inherit;border-radius:8px;border:1px solid #2A3644;background:#0D131B;color:#E6EDF3;padding:8px 12px;min-height:40px}
button{cursor:pointer}
.ok{border-color:#6EE7A0;color:#6EE7A0}.no{border-color:#FCA5A5;color:#FCA5A5}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:6px;border-top:1px solid #1E2733}th{color:#8B98A8;font-weight:500}
a{color:#FFB547}
</style></head><body><div class="c">
<?php if (!$ok): ?>
<h1>Admin SDR</h1>
<form method="post"><label for="pw">Mot de passe</label><br><input id="pw" type="password" name="password" autofocus> <button>Entrer</button></form>
<p style="color:#FCA5A5"><?= h($err) ?></p>
<?php else:
$pending = $pdo->query('SELECT * FROM book WHERE approved = 0 ORDER BY created DESC')->fetchAll();
$approved = $pdo->query('SELECT * FROM book WHERE approved = 1 ORDER BY created DESC LIMIT 100')->fetchAll();
$pdo->prepare('DELETE FROM sessions WHERE last < ?')->execute([time() - LOG_KEEP_MIN * 60]);
$log = $pdo->query('SELECT callsign, started, last, freqs, src FROM sessions ORDER BY started DESC LIMIT 200')->fetchAll();
$pdo->exec('CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, callsign TEXT NOT NULL, started INTEGER NOT NULL, last INTEGER NOT NULL, freqs TEXT DEFAULT "", cc TEXT, country TEXT, city TEXT, lat REAL, lon REAL, local INTEGER DEFAULT 0)');
$pdo->prepare('DELETE FROM visits WHERE started < ?')->execute([time() - VISIT_KEEP_DAYS * 86400]);
$visits = $pdo->query('SELECT callsign, started, last, freqs, cc, country, city, lat, lon, local FROM visits ORDER BY started DESC LIMIT 5000')->fetchAll();
// reply to a message: shown under it on the public page (once the message is published)
$replyForm = function (array $m) {
    $has = trim((string)($m['reply'] ?? '')) !== '';
    return ($has ? '<div class="rep"><small>Ta réponse · ' . date('d.m.Y H:i', (int)$m['reply_at']) . '</small><p>' . h($m['reply']) . '</p></div>' : '') .
        '<details class="rf"' . ($has ? '' : '') . '><summary>' . ($has ? 'Modifier la réponse' : 'Répondre') . '</summary>' .
        '<form method="post"><input type="hidden" name="csrf" value="' . h($_SESSION['csrf']) . '"><input type="hidden" name="id" value="' . (int)$m['id'] . '">' .
        '<textarea name="reply" maxlength="1000" rows="3" placeholder="Ta réponse (vide = pas de réponse)">' . h((string)($m['reply'] ?? '')) . '</textarea>' .
        '<button name="act" value="reply" class="ok">' . ($has ? 'Enregistrer' : 'Envoyer la réponse') . '</button></form></details>';
};
$btn = function (array $m, string $act, string $label, string $cls) {
    return '<form method="post" style="display:inline"><input type="hidden" name="csrf" value="' . h($_SESSION['csrf']) . '"><input type="hidden" name="id" value="' . (int)$m['id'] . '"><button name="act" value="' . h($act) . '" class="' . h($cls) . '">' . h($label) . '</button></form> ';
};
?>
<h1>Admin SDR <small style="font-size:13px"><a href="index.html">interface</a> · <a href="?logout=1">déconnexion</a></small></h1>
<div class="top"><div class="mapcol">
<h2>Visites des <?= (int)VISIT_KEEP_DAYS ?> derniers jours</h2>
<div class="per" id="per"><button type="button" data-h="24">24 h</button><button type="button" data-h="168" class="on">7 jours</button><button type="button" data-h="720">30 jours</button><button type="button" data-h="0">Tout</button></div>
<div class="stats" id="stats"></div>
<div id="map"></div>
<div class="legend"><span><i style="background:#FF5A5A"></i>moins d'1 h</span><span><i style="background:#FFB547"></i>moins de 24 h</span><span><i style="background:#FFE066"></i>moins de 7 jours</span><span><i style="background:#5AA9FF"></i>plus ancien</span><span>Position approximative (ville), déduite de l'adresse IP à l'arrivée ; l'adresse n'est pas gardée.</span></div>
</div><div class="bookcol"><h2>Livre d'or</h2>
<h3>À valider (<?= count($pending) ?>)</h3>
<?php foreach ($pending as $m): ?>
<div class="m"><b><?= h($m['callsign']) ?></b> <small><?= date('d.m.Y H:i', (int)$m['created']) ?></small><p><?= h($m['msg']) ?></p>
<?= $btn($m, 'approve', 'Publier', 'ok') ?><?= $btn($m, 'delete', 'Supprimer', 'no') ?><?= $replyForm($m) ?></div>
<?php endforeach; if (!$pending) echo '<p><small>Rien en attente.</small></p>'; ?>
<h3>Publiés</h3>
<?php foreach ($approved as $m): ?>
<div class="m"><b><?= h($m['callsign']) ?></b> <small><?= date('d.m.Y H:i', (int)$m['created']) ?></small><p><?= h($m['msg']) ?></p>
<?= $btn($m, 'hide', 'Masquer', '') ?><?= $btn($m, 'delete', 'Supprimer', 'no') ?><?= $replyForm($m) ?></div>
<?php endforeach; ?>
</div></div>
<div class="tw"><table id="vt"><thead><tr><th>Arrivée</th><th>Durée</th><th>Indicatif</th><th>Lieu</th><th>Locator</th><th>Distance</th><th>Fréquences (kHz)</th></tr></thead><tbody></tbody></table></div>
<script src="lib/leaflet.js"></script>
<script>
(function () {
  const V = <?= json_encode($visits, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_UNICODE) ?>;
  const NOW = <?= time() ?>;
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // station: JN36lf (Vérossaz)
  function fromLoc(l) {
    l = l.toUpperCase();
    let lon = (l.charCodeAt(0) - 65) * 20 - 180 + (+l[2]) * 2, lat = (l.charCodeAt(1) - 65) * 10 - 90 + (+l[3]);
    if (l.length >= 6) { lon += (l.charCodeAt(4) - 65) * 5 / 60 + 2.5 / 60; lat += (l.charCodeAt(5) - 65) * 2.5 / 60 + 1.25 / 60; } else { lon += 1; lat += 0.5; }
    return [lat, lon];
  }
  function toLoc(lat, lon) {
    lon += 180; lat += 90;
    const A = (n) => String.fromCharCode(65 + n), a = (n) => String.fromCharCode(97 + n);
    return A(Math.floor(lon / 20)) + A(Math.floor(lat / 10)) + Math.floor(lon % 20 / 2) + Math.floor(lat % 10) + a(Math.floor(lon % 2 * 12)) + a(Math.floor(lat % 1 * 24));
  }
  function km(a, b) {
    const r = Math.PI / 180, d = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
    return Math.round(12742 * Math.asin(Math.sqrt(d)));
  }
  const HOME = fromLoc(<?= json_encode(defined('STATION_LOC') && preg_match('/^[A-R]{2}\d{2}([a-x]{2})?$/i', STATION_LOC) ? STATION_LOC : 'JN36lf') ?>);
  const STATION = <?= json_encode(defined('STATION_NAME') ? STATION_NAME : 'HB3YQQ / CHOCO69', JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?>;
  const PLACE = <?= json_encode(defined('STATION_NAME') ? trim((defined('STATION_PLACE') ? STATION_PLACE : '') . ' · ' . (defined('STATION_LOC') ? STATION_LOC : ''), ' ·') : 'Vérossaz · JN36lf', JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?>;
  const col = (t) => { const h = (NOW - t) / 3600; return h < 1 ? '#FF5A5A' : h < 24 ? '#FFB547' : h < 168 ? '#FFE066' : '#5AA9FF'; };
  const when = (t) => { const d = new Date(t * 1000), p = (n) => String(n).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  const dur = (v) => { const m = Math.max(1, Math.round((v.last - v.started) / 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'); };
  const fq = (s) => String(s || '').split(',').filter(Boolean).map((e) => { const p = e.split('|'); return p[0] + (p[2] ? ' ' + p[2].toUpperCase() : '') + (p[1] ? ' (' + p[1] + ')' : ''); }).join(' · ');
  const place = (v) => v.local == 1 ? 'Réseau local' : v.city || v.country ? [v.city, v.country].filter(Boolean).join(', ') : '–';
  const pos = (v) => v.local == 1 ? HOME : (v.lat != null && v.lon != null ? [+v.lat, +v.lon] : null);

  const map = L.map('map', { worldCopyJump: true }).setView(HOME, 4);
  // OpenStreetMap tiles: no key; their usage policy asks for the attribution and a Referer (the page itself sends none)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 12, referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  L.circleMarker(HOME, { radius: 7, color: '#fff', weight: 2, fillColor: '#6EE7A0', fillOpacity: 1 }).bindPopup('<b>' + esc(STATION) + '</b><br>' + esc(PLACE)).addTo(map);

  function show(hours) {
    const list = V.filter((v) => !hours || v.started >= NOW - hours * 3600);
    layer.clearLayers();
    const groups = new Map();
    list.forEach((v) => { const p = pos(v); if (!p) return; const k = p[0].toFixed(2) + ',' + p[1].toFixed(2); if (!groups.has(k)) groups.set(k, { p, v: [] }); groups.get(k).v.push(v); });
    const pts = [HOME];
    // oldest first, so the newest points are drawn on top
    [...groups.values()].sort((a, b) => Math.max(...a.v.map((x) => x.started)) - Math.max(...b.v.map((x) => x.started))).forEach((g) => {
      const latest = Math.max(...g.v.map((x) => x.started)), c = col(latest), d = km(HOME, g.p);
      if (d > 1) L.polyline([HOME, g.p], { color: c, weight: 1.2, opacity: 0.45 }).addTo(layer);
      const calls = [...new Set(g.v.map((x) => x.callsign))];
      const html = '<b>' + esc(place(g.v[0])) + '</b><br><small>' + esc(toLoc(g.p[0], g.p[1])) + (d > 1 ? ' · ' + d + ' km' : '') + '</small><br>' +
        g.v.slice(0, 30).map((x) => esc(x.callsign) + ' <small>' + when(x.started) + ' · ' + dur(x) + '</small>').join('<br>') + (g.v.length > 30 ? '<br>…' : '');
      L.circleMarker(g.p, { radius: 5 + Math.min(10, 2 * Math.sqrt(g.v.length)), color: '#0A0E13', weight: 1, fillColor: c, fillOpacity: 0.9 })
        .bindTooltip(esc(calls.slice(0, 4).join(', ') + (calls.length > 4 ? '…' : '')), { direction: 'top' }).bindPopup(html).addTo(layer);
      pts.push(g.p);
    });
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 7 });
    // figures
    const calls = new Set(list.map((v) => v.callsign.toUpperCase())), cc = new Set(list.map((v) => v.local == 1 ? 'CH' : v.cc).filter(Boolean));
    let far = null; list.forEach((v) => { const p = pos(v); if (p) { const d = km(HOME, p); if (!far || d > far.d) far = { d, v }; } });
    document.getElementById('stats').innerHTML = '<div><b>' + list.length + '</b>visites</div><div><b>' + calls.size + '</b>indicatifs</div><div><b>' + cc.size + '</b>pays</div>' +
      (far && far.d > 1 ? '<div><b>' + far.d + ' km</b>le plus loin : ' + esc(far.v.callsign) + ' (' + esc(place(far.v)) + ')</div>' : '');
    // table
    document.querySelector('#vt tbody').innerHTML = list.slice(0, 500).map((v) => { const p = pos(v), d = p ? km(HOME, p) : null;
      return '<tr><td>' + when(v.started) + '</td><td>' + dur(v) + '</td><td>' + esc(v.callsign) + '</td><td>' + esc(place(v)) + '</td><td>' + (p ? esc(toLoc(p[0], p[1])) : '–') + '</td><td>' + (d != null && d > 1 ? d + ' km' : '–') + '</td><td>' + esc(fq(v.freqs)) + '</td></tr>'; }).join('') ||
      '<tr><td colspan="7"><small>Aucune visite sur cette période.</small></td></tr>';
  }
  document.querySelectorAll('#per button').forEach((b) => b.onclick = () => { document.querySelectorAll('#per button').forEach((x) => x.classList.toggle('on', x === b)); show(+b.dataset.h); });
  show(168);
})();
</script>
<h2>En direct et dernières <?= (int)LOG_KEEP_MIN ?> min</h2>
<table><tr><th>Début</th><th>Durée</th><th>Indicatif</th><th>Récepteur</th><th>Fréquences (kHz)</th></tr>
<?php foreach ($log as $s): ?>
<tr><td><?= date('d.m H:i', (int)$s['started']) ?></td><td><?= max(1, (int)round(((int)$s['last'] - (int)$s['started']) / 60)) ?> min</td><td><?= h($s['callsign']) ?></td><td><?= h($s['src']) ?></td><td><?= h(fq_list((string)$s['freqs'])) ?></td></tr>
<?php endforeach; ?>
</table>
<?php endif; ?>
</div></body></html>
