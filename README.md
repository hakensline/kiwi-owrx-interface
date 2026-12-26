# kiwi-owrx-interface

Une interface web unique pour écouter un **KiwiSDR** et un **OpenWebRX+**, pensée pour un serveur personnel
(NAS Synology avec Web Station, ou n'importe quel serveur web avec PHP 8 et SQLite).
Elle tourne en production sur la station **HB3YQQ / CHOCO69** à Vérossaz (JN36lf).

*A single web page to listen to a KiwiSDR and an OpenWebRX+ receiver, with waterfall, S-meter, decoders,
listener log, visit map and guestbook. Plain HTML/JS + PHP/SQLite. Documentation in French.*

![Maquette de la nouvelle interface](maquette/maquette.png)

> L'image ci-dessus est la **maquette** de départ (dossier [`maquette/`](maquette/)). L'interface réelle
> (`sdr/index.html`) a évolué depuis : commandes à droite du waterfall comme sur le KiwiSDR, S-mètre à aiguille, etc.

## Ce que fait l'interface

- **Deux familles de récepteurs** dans la même page : KiwiSDR (0–30 MHz) et OpenWebRX+ avec tous ses appareils
  et profils (SDRplay, RTL-SDR…). On passe de l'un à l'autre sans changer de page.
- **Waterfall et spectre** : zoom, glisser, molette, « Centrer », plan de bandes (IARU Région 1, CB, PMR446…),
  étiquettes de stations (base du Kiwi, EiBi, repères d'OpenWebRX+).
- **S-mètre à aiguille** avec plusieurs cadrans (moderne, années 70, LCD, VFD, CB…) et étalonnage réglable.
- **Modes et filtres** : AM, SAM, LSB, USB, CW, NBFM…, largeurs prédéfinies, réduction de bruit, noise blanker,
  notch automatique et notch manuel calculés dans la page.
- **Décodeurs** affichés dans la page :
  - OpenWebRX+ : tout ce que le serveur annonce (FT8/FT4/WSPR, PSK, RTTY, SSTV, fax, APRS, AIS, DMR, DAB+…) ;
  - KiwiSDR : FT8, FT4, WSPR, CW, fax, SSTV, HFDL, ALE, DRM, FreeDV, balises IBP, TDoA, plus RTTY/NAVTEX/SITOR-B
    (`fsk.js`) et signaux horaires DCF77, MSF, TDF, WWVB, JJY, RBU, BPC (`timecode.js`) décodés dans le navigateur.
- **Recherche de stations** (seek) basée sur le waterfall, **scanner** (canaux CB, vue, mémoires) et squelch.
- **Camping** sur le KiwiSDR quand toutes ses places sont prises (écoute d'un canal existant).
- **Téléphone** : page installable comme une appli, écran gardé allumé pendant l'écoute, reconnexion automatique
  au réveil et bouton « Reprendre l'écoute ».
- **Partage** d'un lien (et QR code) vers ce qu'on écoute, enregistrement WAV.
- **Six langues** pour les auditeurs : français, anglais, italien, allemand, portugais et espagnol. La langue du
  navigateur est choisie au premier passage, puis un sélecteur dans l'en-tête permet d'en changer (choix retenu).
  Seule l'interface est traduite : indicatifs, messages du livre d'or, textes décodés et fréquences restent tels quels.
- **Côté serveur** (`api.php`) : liste des auditeurs « en ce moment », livre d'or modéré, propagation (hamqsl.com),
  spots DX (HamQTH), relais TDoA vers kiwisdr.com.
- **Page admin** (`admin.php`, protégée par mot de passe) :
  - carte des visites façon PSK Reporter (OpenStreetMap + Leaflet), filtres 24 h / 7 j / 30 j, distances, locators ;
  - modération du livre d'or et **réponses** aux messages, affichées sous chaque message sur la page publique ;
  - journal des connexions.

## Installation

1. Copie le dossier `sdr/` sur ton serveur web (sur un Synology : dans le partage `web`, donc `web/sdr/`).
2. PHP 8 avec les extensions **pdo_sqlite** et **sqlite3**. Pour la propagation, les spots DX, le TDoA et la carte
   des visites, PHP doit pouvoir sortir sur Internet en https (**curl** ou **openssl**). `api.php?a=diag` fait le point.
3. Donne au serveur web le droit d'écriture sur `sdr/data/` (sur un Synology : File Station > clic droit sur `data` >
   Propriétés > Permissions, utilisateur **http**).
4. **Depuis ton réseau local**, ouvre `http://adresse-du-serveur/sdr/setup.php` : l'assistant demande le nom, le lieu
   et le locator de la station, l'adresse IP de ton KiwiSDR et de ton OpenWebRX+ (avec un bouton pour **tester**
   qu'ils répondent), leurs adresses publiques éventuelles et le mot de passe admin. Il écrit `config.php` tout seul
   (mot de passe enregistré sous forme d'empreinte, sel et nom de base tirés au hasard), puis se verrouille.
5. Ouvre `https://ton-site/sdr/` pour écouter, et `https://ton-site/sdr/admin.php` pour l'administration.

![Assistant de configuration](docs/setup.png)

- L'assistant ne s'ouvre que **depuis le réseau local**, et seulement **tant que `config.php` n'existe pas** :
  personne sur Internet ne peut configurer ton installation avant toi, ni changer une installation faite.
- Si le serveur web ne peut pas écrire dans le dossier de la page (cas habituel sur un Synology), `config.php` est
  placé dans `data/` : un fichier PHP qui ne contient que des réglages n'affiche rien, même appelé depuis le web.
- Pour changer la configuration plus tard : modifie `config.php` à la main (tout est commenté dans
  `config.sample.php`), ou supprime-le et rouvre l'assistant.
- Sans l'assistant : copie `config.sample.php` en `config.php` et remplis-le.

### https et proxy inversé

Ouverte en https, la page se connecte aux récepteurs en `wss://` (adresses `wss` de `config.php`). Il faut donc
un proxy inversé qui fait passer les WebSockets, par exemple sur un Synology :
Panneau de configuration > Portail de connexion > Avancé > Proxy inversé, une règle par récepteur
(`kiwi.example.org:443` → `http://IP-du-Kiwi:8073`, `owrx.example.org:443` → `http://IP-du-Raspberry:8073`),
avec En-tête personnalisé > Créer > WebSocket, et un certificat qui couvre ces noms.

### Sécurité

- **Ne publie jamais `config.php`** (ni `data/`, tous deux dans `.gitignore`) : il contient l'empreinte du mot de passe et le sel.
- **Nom de base aléatoire** : nginx (dont Web Station) ignore les `.htaccess`, donc une base au nom connu
  pourrait se télécharger. Encore mieux : mettre `DB_PATH` dans un dossier hors du site.
- Tout ce qui est dans le dossier publié est lisible depuis Internet, même les fichiers qui commencent par un point :
  les outils de ce dépôt (`tools/`, `tests/`) ne doivent pas y être copiés.
- Admin : 5 essais de mot de passe ratés depuis une adresse = 15 minutes d'attente ; cookie de session inaccessible
  au JavaScript, protection CSRF, page non indexée.
- Vie privée : aucune adresse IP n'est enregistrée. La carte des visites garde seulement une ville approximative
  (déduite de l'adresse à l'arrivée), 90 jours par défaut. La liste « en direct » est effacée 30 minutes après le départ.

### Adapter à ta station

Le nom, le lieu et le locator de la station se règlent dans l'assistant (`STATION_NAME`, `STATION_PLACE`,
`STATION_LOC` dans `config.php`) : ils remplacent ceux de la station d'origine dans la page, l'admin et la carte.

## Développement

- `tools/build.py SRC OUT` prépare `OUT/sdr/` (la page publique) et `OUT/sdr-beta/` (copie de test qui partage
  la même API et la même base) : il met un numéro de version dans la page et dans `version.json`, ce qui fait
  apparaître « Nouvelle version — Recharger » dans les pages déjà ouvertes. `config.php` et `data/` ne sont jamais copiés.

  ```sh
  python3 tools/build.py sdr out
  ```
- `tools/build-timecode.py` reconstruit `sdr/timecode.js` à partir des sources du KiwiSDR
  ([Beagle_SDR_GPS](https://github.com/jks-prv/Beagle_SDR_GPS)).
- `sdr/i18n.js` : les traductions (texte français affiché → EN, IT, DE, PT, ES), chargées seulement quand une autre
  langue que le français est choisie. Il est produit à partir des listes de `tools/i18n/` ; pour corriger une
  traduction, modifie la liste puis régénère le fichier (`python3 tools/i18n/build_i18n.py`). Un texte absent des
  listes reste simplement en français.
- `tests/test.js` : banc de test de la page dans jsdom, avec de faux KiwiSDR et OpenWebRX+ (WebSocket simulés).

  ```sh
  npm install jsdom
  node tests/test.js sdr/index.html
  ```
  `tests/mobile.js`, `side.js` et `faces.js` font des captures avec Playwright.

## Licence et remerciements

Ce projet est sous licence **GNU GPL v3** (voir [`LICENSE`](LICENSE)), parce qu'il reprend du code sous GPL :

- `sdr/fsk.js` : décodeurs FSK de l'extension FSK du KiwiSDR, eux-mêmes basés sur JNX de Paul Lutus (GPL v2 ou ultérieure) ;
- `sdr/timecode.js` : décodeurs de signaux horaires de l'extension « timecode » du KiwiSDR,
  © John Seamons ZL4VO/KF6VO (GPL v3) ;
- [Leaflet](https://leafletjs.com/) (`sdr/lib/`, licence BSD-2, voir `sdr/lib/LICENSE`) ;
- fonds de carte © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright) ;
- merci aux projets [KiwiSDR](https://github.com/jks-prv/Beagle_SDR_GPS) et
  [OpenWebRX+](https://github.com/luarvique/openwebrx), dont l'interface parle les protocoles.

## Contributeurs

- **HB3YQQ / CHOCO69** — idée, station, tests sur le terrain et maintenance.
- **Claude** (assistant IA d'[Anthropic](https://www.anthropic.com/)) — développement de l'interface, de l'API,
  de la page admin, de l'assistant d'installation et des traductions, avec HB3YQQ.

73 de HB3YQQ
