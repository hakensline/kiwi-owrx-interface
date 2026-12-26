#!/usr/bin/env python3
"""Prepare the SDR interface for the NAS.

    build.py SRC_DIR OUT_DIR

Writes OUT_DIR/sdr/ (the page used by the listeners) and OUT_DIR/sdr-beta/ (the test copy):
- index.html with the build number in APP_VERSION and on the script addresses (?v=…), so browsers
  take the new files and an open page shows « Nouvelle version — Recharger » by itself;
- version.json with the same number (each folder has its own: the page compares with the one next to it);
- sdr-beta/api.php: a one-line relay to ../sdr/api.php (same journal, same guestbook, same database).
config.php and data/ are never copied: they stay as they are on the NAS.
"""
import datetime, hashlib, json, pathlib, shutil, sys
from zoneinfo import ZoneInfo

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
html = (src / 'index.html').read_text(encoding='utf-8')
assert html.count('__VERSION__') == 3, 'APP_VERSION and the two ?v= must be there'
digest = hashlib.sha1(html.encode() + (src / 'fsk.js').read_bytes() + (src / 'timecode.js').read_bytes() + (src / 'api.php').read_bytes()).hexdigest()[:7]
version = datetime.datetime.now(ZoneInfo('Europe/Zurich')).strftime('%Y%m%d-%H%M') + '-' + digest
page = html.replace('__VERSION__', version)
for folder, files in (('sdr', ['fsk.js', 'timecode.js', 'i18n.js', 'api.php', 'admin.php', 'setup.php', 'config.sample.php']), ('sdr-beta', ['fsk.js', 'timecode.js', 'i18n.js'])):
    d = out / folder
    if d.exists(): shutil.rmtree(d)
    d.mkdir(parents=True)
    (d / 'index.html').write_text(page, encoding='utf-8')
    (d / 'version.json').write_text(json.dumps({'version': version}) + '\n', encoding='utf-8')
    for f in files: shutil.copy2(src / f, d / f)
    # installable page: manifest (its own name for the test copy) and icons
    beta = folder.endswith('-beta')
    man = {'name': 'HB3YQQ / CHOCO69 SDR' + (' (bêta)' if beta else ''), 'short_name': 'SDR' + (' bêta' if beta else ' CHOCO69'),
           'description': "Écoute en direct le KiwiSDR et l'OpenWebRX+ de HB3YQQ / CHOCO69.", 'lang': 'fr', 'start_url': './', 'scope': './',
           'display': 'standalone', 'background_color': '#0A0E13', 'theme_color': '#0A0E13',
           'icons': [{'src': 'icons/icon-192.png', 'sizes': '192x192', 'type': 'image/png'},
                     {'src': 'icons/icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
                     {'src': 'icons/icon-maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]}
    (d / 'manifest.webmanifest').write_text(json.dumps(man, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    shutil.copytree(src / 'icons', d / 'icons')
    if not beta and (src / 'lib').is_dir(): shutil.copytree(src / 'lib', d / 'lib')   # Leaflet for the admin map
(out / 'sdr-beta' / 'api.php').write_text("<?php\n// Test copy: same API, same journal and database as the page in /sdr/.\nrequire __DIR__ . '/../sdr/api.php';\n", encoding='utf-8')
print(version)
