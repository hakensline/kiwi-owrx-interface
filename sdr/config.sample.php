<?php
// ===== Configuration de l'interface SDR =====
// Le plus simple : ouvre setup.php depuis ton réseau local, il écrit config.php pour toi.
// Sinon, copie ce fichier en config.php (dans le même dossier) et adapte-le.
// config.php contient tes secrets : ne le publie jamais (il est dans .gitignore).

// Récepteurs proposés dans l'interface.
//  - ws     : adresse websocket utilisée quand la page est ouverte en http (réseau local)
//  - wss    : adresse utilisée quand la page est ouverte en https (via un proxy inversé, voir le README)
//  - native : page d'origine du récepteur (décodeurs que l'interface n'a pas)
//  - status : adresse lue par le serveur pour le nombre d'auditeurs (KiwiSDR seulement)
//  - smeter_offset : étalonnage du S-mètre en dB (OpenWebRX+ ne donne qu'un niveau relatif)
const SOURCES = [
    [
        'id'          => 'kiwi',
        'type'        => 'kiwi',
        'name'        => 'KiwiSDR 0–30 MHz',
        'desc'        => 'Ma ville · LOCATOR · antenne',
        'ws'          => 'ws://192.168.1.50:8073',
        'wss'         => 'wss://kiwi.example.org',
        'native'      => 'https://kiwi.example.org',
        'status'      => 'http://192.168.1.50:8073/status',
        'defaultFreq' => 7074,
    ],
    [
        'id'            => 'owrx',
        'type'          => 'owrx',
        'name'          => 'OpenWebRX+',
        'desc'          => 'Ma ville · Raspberry Pi + SDR',
        'ws'            => 'ws://192.168.1.51:8073',
        'wss'           => 'wss://owrx.example.org',
        'native'        => 'https://owrx.example.org',
        'defaultFreq'   => 27005,
        'smeter_offset' => 0,
    ],
];

// Base SQLite (journal, visites, livre d'or). Le dossier data/ doit être accessible en écriture par le serveur web.
// Donne au fichier un nom aléatoire : nginx (Web Station du Synology, par exemple) ignore les .htaccess,
// et une base au nom connu pourrait être téléchargée depuis Internet.
// Pour un nom : php -r "echo bin2hex(random_bytes(12)), PHP_EOL;"
const DB_PATH = __DIR__ . '/data/sdr-REMPLACE-PAR-UN-NOM-ALEATOIRE.sqlite';

// Mot de passe de la page admin.php. Le plus sûr : n'en garder que l'empreinte.
//   php -r "echo password_hash('ton-mot-de-passe', PASSWORD_DEFAULT), PHP_EOL;"
// puis colle le résultat dans ADMIN_PASSWORD_HASH et laisse ADMIN_PASSWORD vide.
const ADMIN_PASSWORD_HASH = '';
const ADMIN_PASSWORD = '';

// Sel secret (anti-spam, empreintes) : une longue chaîne aléatoire.
//   php -r "echo bin2hex(random_bytes(24)), PHP_EOL;"
const SALT = 'REMPLACE-PAR-UNE-CHAINE-ALEATOIRE';

// true = les messages du livre d'or s'affichent directement ; false = après validation dans admin.php
const BOOK_AUTO_APPROVE = false;

// Service TDoA de kiwisdr.com (localisation d'émetteurs) : le serveur relaie les échanges avec lui.
const TDOA_SERVER = 'http://tdoa.kiwisdr.com';

// Durées de conservation
const LOG_DAYS = 14;            // journal des connexions (jours)
// const LOG_KEEP_MIN = 30;     // liste « en direct » : effacée N minutes après le départ
// const VISIT_KEEP_DAYS = 90;  // historique des visites pour la carte de l'admin (jours)
