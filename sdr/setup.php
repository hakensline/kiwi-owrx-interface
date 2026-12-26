<?php
// ===== Assistant de première installation =====
// Écrit config.php (récepteurs, station, mot de passe admin, secrets générés) quand il n'existe pas encore.
// - ne fonctionne que tant que config.php n'existe pas : ensuite il est verrouillé ;
// - ne répond qu'aux visiteurs du réseau local (et refuse ce qui arrive par un proxy depuis Internet).
declare(strict_types=1);
header('X-Frame-Options: DENY');
header("Content-Security-Policy: frame-ancestors 'none'");
header('Referrer-Policy: no-referrer');
header('X-Robots-Tag: noindex');
header('Cache-Control: no-store');

const CFG_FILE = __DIR__ . '/config.php';
const CFG_DATA = __DIR__ . '/data/config.php';   // used when the web server may only write in data/ (Synology)
function h(string $s): string { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }

// visitor on the local network? (loopback or private address, and no public address passed on by a proxy)
function is_local(): bool
{
    $priv = fn($ip) => (bool)filter_var($ip, FILTER_VALIDATE_IP) && !filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
    if (!$priv((string)($_SERVER['REMOTE_ADDR'] ?? ''))) return false;
    foreach (['HTTP_X_FORWARDED_FOR', 'HTTP_X_REAL_IP', 'HTTP_FORWARDED', 'HTTP_CF_CONNECTING_IP'] as $k) {
        if (empty($_SERVER[$k])) continue;
        preg_match_all('/[0-9a-f.:]{3,}/i', (string)$_SERVER[$k], $m);
        foreach ($m[0] as $ip) if (filter_var($ip, FILTER_VALIDATE_IP) && !$priv($ip)) return false;
    }
    return true;
}

// "192.168.1.50", "192.168.1.50:8073", "kiwi.local:8073" -> [host, port]
function host_port(string $v, int $def): ?array
{
    $v = trim(preg_replace('#^[a-z]+://#i', '', trim($v)), '/');
    if ($v === '') return null;
    if (!preg_match('/^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i', $v, $m)) return null;
    $port = isset($m[2]) && $m[2] !== '' ? (int)$m[2] : $def;
    return ($port >= 1 && $port <= 65535) ? [$m[1], $port] : null;
}
// "kiwi.example.org" or "wss://kiwi.example.org" -> "wss://kiwi.example.org" ('' if empty)
function wss_addr(string $v): ?string
{
    $v = trim($v);
    if ($v === '') return '';
    $v = preg_replace('#^(wss?|https?)://#i', '', $v);
    $v = rtrim($v, '/');
    return preg_match('/^[a-z0-9.-]+(:\d{1,5})?(\/[a-z0-9._~\/-]*)?$/i', $v) ? 'wss://' . $v : null;
}
// can this server reach the receiver? (Kiwi: /status, OpenWebRX+: /status.json)
function probe(string $type, string $host, int $port): array
{
    $url = 'http://' . $host . ':' . $port . ($type === 'kiwi' ? '/status' : '/status.json');
    $ctx = stream_context_create(['http' => ['timeout' => 4, 'ignore_errors' => true, 'header' => "User-Agent: SDR-interface-setup\r\n"]]);
    $body = @file_get_contents($url, false, $ctx);
    if ($body === false) return [false, 'pas de réponse de ' . $host . ':' . $port];
    if ($type === 'kiwi') {
        if (preg_match('/^users=(\d+)/m', $body, $u) && preg_match('/^users_max=(\d+)/m', $body, $mx)) return [true, 'KiwiSDR trouvé (' . $u[1] . '/' . $mx[1] . ' auditeurs)'];
        return [false, 'quelque chose répond, mais pas un KiwiSDR'];
    }
    $j = json_decode($body, true);
    if (is_array($j) && isset($j['sdrs'])) return [true, 'OpenWebRX+ trouvé (' . count($j['sdrs']) . ' appareil' . (count($j['sdrs']) > 1 ? 's' : '') . ')'];
    return [false, 'quelque chose répond, mais pas un OpenWebRX+'];
}

$state = (is_file(CFG_FILE) || is_file(CFG_DATA)) ? 'done' : (is_local() ? 'form' : 'remote');
session_name('sdrsetup');
session_set_cookie_params(['httponly' => true, 'samesite' => 'Strict', 'secure' => !empty($_SERVER['HTTPS'])]);
if ($state === 'form') { session_start(); if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16)); }

$v = [
    'st_name' => '', 'st_place' => '', 'st_loc' => '',
    'k_on' => '1', 'k_name' => 'KiwiSDR 0–30 MHz', 'k_lan' => '', 'k_wss' => '', 'k_freq' => '7074',
    'o_on' => '1', 'o_name' => 'OpenWebRX+', 'o_lan' => '', 'o_wss' => '', 'o_freq' => '27005',
    'book_auto' => '',
];
$errors = []; $tests = []; $written = false;

if ($state === 'form' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) { $errors[] = 'Session expirée : recharge la page et recommence.'; }
    foreach ($v as $k => $_) $v[$k] = isset($_POST[$k]) ? trim((string)$_POST[$k]) : ($k === 'k_on' || $k === 'o_on' || $k === 'book_auto' ? '' : $v[$k]);
    $act = (string)($_POST['act'] ?? 'save');

    // station
    $name = mb_substr(preg_replace('/[\x00-\x1F\x7F<>]/u', '', $v['st_name']), 0, 40);
    $place = mb_substr(preg_replace('/[\x00-\x1F\x7F<>]/u', '', $v['st_place']), 0, 60);
    $loc = $v['st_loc'];
    if ($name === '' && $act === 'save') $errors[] = 'Donne un nom à la station (par exemple ton indicatif).';
    if ($loc !== '' && !preg_match('/^[A-R]{2}\d{2}([a-x]{2})?$/i', $loc)) $errors[] = 'Le locator doit ressembler à JN36 ou JN36lf.';
    if ($loc !== '') $loc = strtoupper(substr($loc, 0, 4)) . strtolower(substr($loc, 4));

    // receivers
    $sources = [];
    foreach ([['k', 'kiwi', 'KiwiSDR', 8073, 7074], ['o', 'owrx', 'OpenWebRX+', 8073, 27005]] as [$p, $type, $label, $defPort, $defFreq]) {
        if ($v[$p . '_on'] !== '1') continue;
        $hp = host_port($v[$p . '_lan'], $defPort);
        if (!$hp) { $errors[] = $label . ' : adresse locale invalide (exemple : 192.168.1.50:' . $defPort . ').'; continue; }
        $wss = wss_addr($v[$p . '_wss']);
        if ($wss === null) { $errors[] = $label . ' : adresse publique invalide (exemple : kiwi.example.org).'; continue; }
        $freq = (float)str_replace(',', '.', $v[$p . '_freq']);
        if ($freq <= 0) $freq = $defFreq;
        $tests[$p] = probe($type, $hp[0], $hp[1]);
        $lan = $hp[0] . ':' . $hp[1];
        $src = [
            'id' => $type, 'type' => $type,
            'name' => mb_substr(preg_replace('/[\x00-\x1F\x7F<>]/u', '', $v[$p . '_name']), 0, 60) ?: $label,
            'desc' => trim($place . ($loc !== '' ? ' · ' . $loc : ''), ' ·'),
            'ws' => 'ws://' . $lan, 'wss' => $wss,
            'native' => $wss !== '' ? 'https://' . substr($wss, 6) : 'http://' . $lan,
            'defaultFreq' => $freq,
        ];
        if ($type === 'kiwi') $src['status'] = 'http://' . $lan . '/status';
        else $src['smeter_offset'] = 0;
        $sources[] = $src;
    }
    if (!$sources && !$errors) $errors[] = 'Coche au moins un récepteur.';

    // admin password
    $pw = (string)($_POST['pw'] ?? ''); $pw2 = (string)($_POST['pw2'] ?? '');
    if ($act === 'save') {
        if (mb_strlen($pw) < 8) $errors[] = 'Le mot de passe admin doit faire au moins 8 caractères.';
        elseif ($pw !== $pw2) $errors[] = 'Les deux mots de passe ne sont pas les mêmes.';
    }

    if ($act === 'save' && !$errors) {
        $dataDir = __DIR__ . '/data';
        if (!is_dir($dataDir)) @mkdir($dataDir, 0770, true);
        if (!is_writable($dataDir)) $errors[] = 'Le dossier data/ n\'est pas accessible en écriture par le serveur web : donne-lui ce droit puis recommence.';
    }
    if ($act === 'save' && !$errors) {
        $inData = !is_writable(__DIR__);   // config.php goes next to the page if possible, else in data/
        $target = $inData ? CFG_DATA : CFG_FILE;
        $cfg = "<?php\n// ===== Configuration de l'interface SDR =====\n// Écrite par setup.php le " . date('Y-m-d H:i') . ". Tu peux la modifier à la main (voir config.sample.php).\n// Garde ce fichier pour toi : il contient l'empreinte du mot de passe admin et le sel secret.\n\n"
            . "const STATION_NAME = " . var_export($name, true) . ";\n"
            . "const STATION_PLACE = " . var_export($place, true) . ";\n"
            . "const STATION_LOC = " . var_export($loc, true) . ";\n\n"
            . "const SOURCES = " . var_export($sources, true) . ";\n\n"
            . "// Base SQLite sous un nom aléatoire (nginx ignore les .htaccess : un nom connu se téléchargerait).\n"
            . "const DB_PATH = __DIR__ . " . var_export(($inData ? '/' : '/data/') . 'sdr-' . bin2hex(random_bytes(12)) . '.sqlite', true) . ";\n\n"
            . "const ADMIN_PASSWORD_HASH = " . var_export(password_hash($pw, PASSWORD_DEFAULT), true) . ";\n"
            . "const ADMIN_PASSWORD = '';\n"
            . "const SALT = " . var_export(bin2hex(random_bytes(24)), true) . ";\n\n"
            . "const BOOK_AUTO_APPROVE = " . ($v['book_auto'] === '1' ? 'true' : 'false') . ";\n"
            . "const TDOA_SERVER = 'http://tdoa.kiwisdr.com';\n"
            . "const LOG_DAYS = 14;\n";
        // write it whole or not at all, and never over a config.php that appeared meanwhile
        $tmp = $target . '.tmp-' . bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, $cfg, LOCK_EX) === false) { $errors[] = 'Impossible d\'écrire config.php.'; }
        elseif (is_file(CFG_FILE) || is_file(CFG_DATA)) { @unlink($tmp); $state = 'done'; }
        elseif (!@rename($tmp, $target)) { @unlink($tmp); $errors[] = 'Impossible d\'écrire config.php.'; }
        else { @chmod($target, 0640); $written = $inData ? 'data/config.php' : 'config.php'; $state = 'done'; $_SESSION = []; session_destroy(); }
    }
}
$c = fn($k) => $v[$k] === '1' ? ' checked' : '';
?><!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Installation de l'interface SDR</title>
<style>
body{margin:0;background:#0A0E13;color:#E6EDF3;font:15px/1.5 Inter,system-ui,sans-serif;padding:24px}
.c{max-width:760px;margin:0 auto}h1{font-size:24px;margin:0 0 6px}h2{font-size:17px;margin:0 0 10px}
.card{background:#111821;border:1px solid #1E2733;border-radius:14px;padding:18px;margin:16px 0}
label{display:block;font-size:13px;color:#8B98A8;margin:10px 0 4px}
input[type=text],input[type=password]{width:100%;box-sizing:border-box;height:42px;padding:0 12px;border-radius:10px;border:1px solid #2A3644;background:#0D131B;color:#E6EDF3;font:inherit}
.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:620px){.row{grid-template-columns:1fr}}
.chk{display:flex;gap:8px;align-items:center;color:#E6EDF3;font-size:15px;margin:0}
.hint{font-size:12px;color:#8B98A8;margin-top:4px}
button{height:44px;padding:0 20px;border-radius:12px;border:1px solid #FFB547;background:#FFB547;color:#0A0E13;font-weight:600;font-size:15px;cursor:pointer}
button.sec{background:transparent;color:#FFB547}
.err{background:#3A1418;border:1px solid #7A2A33;color:#FFC9CF;border-radius:10px;padding:10px 14px;margin:12px 0}
.ok{color:#6EE7A0}.ko{color:#FF9AA5}a{color:#FFB547}code{background:#0D131B;padding:1px 6px;border-radius:6px}
</style></head><body><div class="c">
<h1>Installation de l'interface SDR</h1>
<?php if ($state === 'done'): ?>
  <div class="card">
  <?php if ($written): ?>
    <h2 class="ok">✓ C'est configuré</h2>
    <p><code><?= h($written) ?></code> est écrit. Cet assistant est maintenant verrouillé.</p>
    <p><a href="./">Ouvrir l'interface</a> · <a href="admin.php">Ouvrir l'administration</a></p>
    <p class="hint">Pour changer plus tard : modifie <code><?= h($written) ?></code> à la main, ou supprime-le pour relancer cet assistant.
    Garde ce fichier pour toi : il contient l'empreinte du mot de passe et le sel secret.</p>
  <?php else: ?>
    <h2>Déjà configuré</h2>
    <p>Un fichier <code>config.php</code> existe déjà (à côté de la page ou dans <code>data/</code>) : l'assistant ne le modifie pas.</p>
    <p><a href="./">Ouvrir l'interface</a> · <a href="admin.php">Administration</a></p>
    <p class="hint">Pour tout recommencer, supprime <code>config.php</code> sur le serveur, puis rouvre cette page depuis ton réseau local.</p>
  <?php endif; ?>
  </div>
<?php elseif ($state === 'remote'): ?>
  <div class="card"><h2>À faire depuis ton réseau local</h2>
  <p>Par sécurité, l'assistant ne s'ouvre que depuis le réseau où se trouve le serveur (sinon n'importe qui sur Internet
  pourrait configurer ton installation avant toi).</p>
  <p>Ouvre-le par l'adresse locale du serveur, par exemple <code>http://192.168.1.10/sdr/setup.php</code>,
  ou crée <code>config.php</code> à la main à partir de <code>config.sample.php</code>.</p></div>
<?php else: ?>
  <p>Remplis ces quelques champs : l'assistant écrit <code>config.php</code> pour toi (le mot de passe est enregistré sous forme d'empreinte, le sel et le nom de la base sont tirés au hasard).</p>
  <?php foreach ($errors as $e): ?><div class="err"><?= h($e) ?></div><?php endforeach; ?>
  <form method="post" autocomplete="off">
  <input type="hidden" name="csrf" value="<?= h($_SESSION['csrf']) ?>">
  <div class="card"><h2>Station</h2>
    <label for="st_name">Nom affiché (ton indicatif, par exemple)</label><input type="text" id="st_name" name="st_name" maxlength="40" required placeholder="HB9XYZ" value="<?= h($v['st_name']) ?>">
    <div class="row">
      <div><label for="st_place">Lieu</label><input type="text" id="st_place" name="st_place" maxlength="60" placeholder="Lausanne" value="<?= h($v['st_place']) ?>"></div>
      <div><label for="st_loc">Locator</label><input type="text" id="st_loc" name="st_loc" maxlength="6" placeholder="JN36lf" value="<?= h($v['st_loc']) ?>"><div class="hint">Place ta station sur la carte des visites.</div></div>
    </div>
  </div>
  <?php foreach ([['k', 'KiwiSDR', '192.168.1.50:8073', 'kiwi.example.org', 'kHz au démarrage'], ['o', 'OpenWebRX+', '192.168.1.51:8073', 'owrx.example.org', 'kHz au démarrage']] as [$p, $label, $ph, $phw, $fl]): ?>
  <div class="card">
    <label class="chk"><input type="checkbox" name="<?= $p ?>_on" value="1"<?= $c($p . '_on') ?>> <b><?= $label ?></b></label>
    <?php if (isset($tests[$p])): ?><p class="<?= $tests[$p][0] ? 'ok' : 'ko' ?>"><?= $tests[$p][0] ? '✓ ' : '✗ ' ?><?= h($tests[$p][1]) ?></p><?php endif; ?>
    <label for="<?= $p ?>_lan">Adresse sur le réseau local (IP:port)</label><input type="text" id="<?= $p ?>_lan" name="<?= $p ?>_lan" placeholder="<?= $ph ?>" value="<?= h($v[$p . '_lan']) ?>">
    <label for="<?= $p ?>_wss">Adresse publique en https (facultatif, via un proxy inversé)</label><input type="text" id="<?= $p ?>_wss" name="<?= $p ?>_wss" placeholder="<?= $phw ?>" value="<?= h($v[$p . '_wss']) ?>">
    <div class="hint">Sans adresse publique, la page fonctionne seulement en http sur ton réseau local.</div>
    <div class="row">
      <div><label for="<?= $p ?>_name">Nom du bouton</label><input type="text" id="<?= $p ?>_name" name="<?= $p ?>_name" maxlength="60" value="<?= h($v[$p . '_name']) ?>"></div>
      <div><label for="<?= $p ?>_freq">Fréquence au démarrage (kHz)</label><input type="text" id="<?= $p ?>_freq" name="<?= $p ?>_freq" inputmode="decimal" value="<?= h($v[$p . '_freq']) ?>"></div>
    </div>
  </div>
  <?php endforeach; ?>
  <div class="card"><h2>Administration</h2>
    <div class="row">
      <div><label for="pw">Mot de passe admin (8 caractères au moins)</label><input type="password" id="pw" name="pw" autocomplete="new-password"></div>
      <div><label for="pw2">Encore une fois</label><input type="password" id="pw2" name="pw2" autocomplete="new-password"></div>
    </div>
    <p><label class="chk"><input type="checkbox" name="book_auto" value="1"<?= $c('book_auto') ?>> Publier les messages du livre d'or sans les valider</label></p>
  </div>
  <p style="display:flex;gap:10px;flex-wrap:wrap"><button type="submit" name="act" value="test" class="sec" formnovalidate>Tester les récepteurs</button><button type="submit" name="act" value="save">Enregistrer la configuration</button></p>
  </form>
<?php endif; ?>
</div></body></html>
