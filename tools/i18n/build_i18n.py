#!/usr/bin/env python3
"""Rebuild sdr/i18n.js from the translation lists tr1.py, tr2.py, tr3.py (French text -> [en, it, de, pt, es])."""
import importlib.util, json, pathlib
here = pathlib.Path(__file__).resolve().parent
out = here.parent.parent / 'sdr' / 'i18n.js'
D, R = {}, []
for f in sorted(here.glob('tr*.py')):
    spec = importlib.util.spec_from_file_location(f.stem, f); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    for k, v in m.T.items():
        assert len(v) == 5, k
        D[k] = v
    R += getattr(m, 'RULES', [])
src = (out.parent / 'index.html').read_text(encoding='utf-8').replace("\\'", "'")
missing = [k for k in D if k not in src]
if missing: print('Textes absents de index.html (sans effet) :', missing)
out.write_text("/* Traductions de l'interface (FR -> EN, IT, DE, PT, ES). Clé : texte français affiché. Chargé seulement si une autre langue est choisie. */\n"
               "window.I18N_DICT = " + json.dumps(D, ensure_ascii=False, separators=(',', ':')) + ";\n"
               "/* Textes à parties variables : [expression, drapeaux, [en, it, de, pt, es]] */\n"
               "window.I18N_RULES = " + json.dumps(R, ensure_ascii=False, separators=(',', ':')) + ";\n", encoding='utf-8')
print(len(D), 'traductions,', len(R), 'règles ->', out)
