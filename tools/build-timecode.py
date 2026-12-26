#!/usr/bin/env python3
"""Build timecode.js: the KiwiSDR time-signal decoders (GPL v3, John Seamons) + a small adaptation layer."""
import sys, pathlib
# usage: build-timecode.py PATH_TO_Beagle_SDR_GPS [OUT]   (KiwiSDR sources: https://github.com/jks-prv/Beagle_SDR_GPS)
SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'Beagle_SDR_GPS') / 'web' / 'extensions' / 'timecode'
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else 'sdr/timecode.js')
decoders = ''.join('\n// ---------------- ' + n + '.js (KiwiSDR, unchanged) ----------------\n' + (SRC / (n + '.js')).read_text(encoding='utf-8')
                   for n in ['wwvb', 'jjy', 'msf', 'dcf77', 'tdf', 'bpc', 'rus'])

HEAD = r'''/*
 * Signaux horaires (DCF77, MSF, TDF, WWVB, JJY, RBU/RTZ, BPC) pour l'interface SDR HB3YQQ.
 *
 * Les décodeurs (wwvb.js, jjy.js, msf.js, dcf77.js, tdf.js, bpc.js, rus.js) et la logique de
 * synchronisation viennent de l'extension « timecode » du KiwiSDR :
 *   Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO — https://github.com/jks-prv/Beagle_SDR_GPS
 *   Licence GNU GPL v3.
 * Le Kiwi accroche la porteuse (PLL) et envoie l'amplitude ; ce fichier fait le décodage dans la page.
 * Adaptation (affichage, traduction, oscilloscope) : interface SDR HB3YQQ, même licence.
 */
(function (global) {

// ---------------- petits utilitaires attendus par les décodeurs du Kiwi ----------------
var isNumber = function (v) { return typeof v === 'number' && !isNaN(v); };
if (!Number.prototype.leadingZeros) Number.prototype.leadingZeros = function (size) { var s = String(this); if (!isNumber(size)) size = 2; while (s.length < size) s = '0' + s; return s; };
if (!String.prototype.leadingZeros) String.prototype.leadingZeros = function (size) { var s = String(this); if (!isNumber(size)) size = 2; while (s.length < size) s = '0' + s; return s; };
if (!Number.prototype.fieldWidth) Number.prototype.fieldWidth = function (size) { var s = String(this); if (!isNumber(size)) return s; while (s.length < size) s = ' ' + s; return s; };
if (!String.prototype.fieldWidth) String.prototype.fieldWidth = function (size) { var s = String(this); if (!isNumber(size)) return s; while (s.length < size) s = ' ' + s; return s; };
function kiwi_UTCdoyToDate(doy, year, hour, min, sec) { return new Date(Date.UTC(year, 0, doy, hour, min, sec)); }
var ROOT = null;
function w3_el(id) { if (!ROOT) return null; return ROOT.querySelector('#' + id) || ROOT.querySelector('.' + id); }
function w3_innerHTML(id, s) { var el = w3_el(id); if (el) el.innerHTML = s; }
function w3_div(psa) {
  var cls = String(psa || '').split('|')[0];
  return '<div class="' + cls + '">' + Array.prototype.slice.call(arguments, 1).join('') + '</div>';
}
// the decoders call each other by name (e.g. "dcf77_clr"): direct eval finds the functions of this file
function w3_call(name) {
  var f = null;
  try { if (/^[a-z0-9_]+$/.test(name)) f = eval(name); } catch (e) { f = null; }
  if (typeof f === 'function') return f.apply(null, Array.prototype.slice.call(arguments, 1));
}
function scope_clr() { Scope.clear(); }

// ---------------- état (repris de timecode.js) ----------------
var tc = {
   state: 0, ACQ_PHASE: 0, ACQ_SYNC: 1, SYNCED: 2, MIN_MARK: 3, ACQ_DATA: 4, ACQ_DATA2: 5,
   dbug: '', test: 0, force_rev: 0,
   sync_ph_done: 0, sync_ph_ct: 0, sync_ph: 0, sync_ph_p: 0, sync_ph_n: 0,
   srate: 12000, pb_cf: 500,
   _100Hz: 0, _10Hz: 0, _1Hz: 0, mkr_per: 0, mkr: 0,
   trig: 0, sample_point: -1, ampl_last: 0, data: 0, data_ainv: 0,
   df: 0, pll_phase: 0, pll_bw: 0, start_point: 0, ref: 0, col: 0,
   config: 10,
   sig:        { Beta:0,   JJY40:1, RTZ:2,   WWVBa:3, WWVBp:4, JJY60:5, MSF:6,   RBU:7,   BPCa:8,  BPCss:9, DCF77a:10,  DCF77ss:11, TDF:12,  WWV:13   },
   freq:       [ 25,       40,      50.1,    60,      60,      60,      60,      66.566,  68.5,    68.5,    77.5,       77.5,       162,     10000.1, ],
   pb:         [ 5,        5,       30,      5,       5,       5,       5,       30,      5,       5,       5,          5,          5,       5        ],
   pll_bw_i:   [ 100,      100,     100,     100,     5,       100,     100,     100,     100,     100,     100,        100,        5,       5        ],
   pll_off_i:  [ 500,      500,     500,     500,     0,       500,     500,     500,     500,     500,     500,        500,        0,       100      ],
   sigid_s:    [ 'beta',   'jjy',   'rus',   'wwvb',  'wwvb',  'jjy',   'msf',   'rus',   'bpc',   'bpc',   'dcf77',    'dcf77',    'tdf',   'wwv'    ],
   sync_phase: [ 2,        1,       1,       1,       2,       1,       1,       1,       1,       2,       1,          2,          2,       1        ],
   prev_sig: -1,
   // [label, enabled, short name]  (1 = decoded here)
   sig_s: [
      [ '25 kHz Beta (Russie)',          0, 'Beta' ],
      [ '40 kHz JJY-40 (Japon)',         1, 'JJY' ],
      [ '50 kHz RTZ (Russie)',           1, 'RTZ' ],
      [ '60 kHz WWVB amplitude (USA)',   1, 'WWVB' ],
      [ '60 kHz WWVB phase (USA)',       1, 'WWVB' ],
      [ '60 kHz JJY-60 (Japon)',         1, 'JJY' ],
      [ '60 kHz MSF (Royaume-Uni)',      1, 'MSF' ],
      [ '66,666 kHz RBU (Russie)',       1, 'RBU' ],
      [ '68,5 kHz BPC (Chine)',          1, 'BPC' ],
      [ '68,5 kHz BPC-ss',               0, 'BPC' ],
      [ '77,5 kHz DCF77 (Allemagne)',    1, 'DCF77' ],
      [ '77,5 kHz DCF77-ss',             0, 'DCF77' ],
      [ '162 kHz TDF (France)',          1, 'TDF' ],
      [ 'WWV/WWVH',                      0, 'WWV/WWVH' ]
   ],
   tct: { bs: [], bp: [], prev: 0, ct: 0 },
   dim: [ 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 ],
   mo:  [ 'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.' ],
   MpD: 24 * 60, MpY: 24 * 60 * 365,
   raw: [], no_modulation: 0,
   end: null
};

// ---------------- affichage ----------------
var FR = [[/Found sync/g, 'Synchronisé, lecture de la minute en cours…'], [/Looking for sync/g, 'Recherche du début de minute…'], [/Measuring phase/g, 'Mesure de la phase…'], [/^Time: /, 'Heure reçue : ']];
var COLORS = { lime: '#3DDC84', cyan: '#7FD4FF', yellow: '#FFB547', orange: '#FF9F43', red: '#FF6B6B', '': '' };
function tc_dmsg(s) {
   if (s == undefined) { tc.dbug = ''; tc.col = 0; }
   else {
      s = s.toString();
      tc.dbug += s;
      if (s.includes('<br>')) tc.col = 0;
      else { if (s[0] != '<') tc.col += s.length; if (tc.col > 100) { tc.dbug += '<br>'; tc.col = 0; } }
      if (tc.dbug.length > 24000) { var cut = tc.dbug.indexOf('<br>', tc.dbug.length - 16000); tc.dbug = cut > 0 ? tc.dbug.slice(cut + 4) : tc.dbug.slice(-16000); }
   }
   var el = w3_el('id-tc-dbug');
   if (el) { el.innerHTML = tc.dbug; el.scrollTop = el.scrollHeight; }
}
function tc_info(s) { w3_innerHTML('id-tc-info', s); }
function tc_stat(color, s) {
   s = String(s == null ? '' : s);
   FR.forEach(function (r) { s = s.replace(r[0], r[1]); });
   var el = w3_el('id-tc-status');
   if (el) { el.style.color = COLORS[color] != null ? COLORS[color] : (color || ''); el.innerHTML = s; }
   if (color === 'lime' && /^Heure/.test(s)) { var t = w3_el('id-tc-last'); if (t) t.textContent = 'reçue à ' + new Date().toLocaleTimeString('fr-CH'); }
}
function tc_stat2(color, s) { var el = w3_el('id-tc-status2'); if (el) el.innerHTML = s; }
function tc_bcd(bits, offset, n_bits, dir) { var val = 0; for (var i = 0; i < n_bits; i++) val += bits[offset + (dir * i)] ? [1, 2, 4, 8, 10, 20, 40, 80, 100, 200][i] : 0; return val; }
function tc_gap_bcd(bits, offset, n_bits, dir) { var val = 0; for (var i = 0; i < n_bits; i++) val += bits[offset + (dir * i)] ? [1, 2, 4, 8, 0, 10, 20, 40, 80, 0, 100, 200][i] : 0; return val; }
function spin(text) { return '<span class="tcspin" aria-hidden="true"></span> ' + text; }

// 100 Hz oscilloscope: amplitude (or phase for TDF) and the decoded level
var Scope = {
   cv: null, cx: null, n: 0, per: 1000,
   init(cv, secs) { this.cv = cv; this.cx = cv ? cv.getContext('2d') : null; this.per = Math.max(100, secs * 100); this.clear(); },
   clear() { this.n = 0; if (this.cx) { this.cx.fillStyle = '#07101F'; this.cx.fillRect(0, 0, this.cv.width, this.cv.height); } },
   tick(v, level, signed, mark) {
      if (!this.cx) return;
      var W = this.cv.width, H = this.cv.height, x = Math.floor((this.n % this.per) / this.per * W), x2 = Math.floor(((this.n % this.per) + 1) / this.per * W) + 3;
      this.cx.fillStyle = '#07101F'; this.cx.fillRect(x, 0, Math.max(1, x2 - x), H);
      var y = signed ? H / 2 - Math.max(-1, Math.min(1, v)) * (H / 2 - 4) : H - 4 - Math.max(0, Math.min(1, v)) * (H - 8);
      this.cx.fillStyle = '#FFB547'; this.cx.fillRect(x, Math.round(y) - 1, 2, 2);
      this.cx.fillStyle = level ? '#7FD4FF' : '#2E4A63'; this.cx.fillRect(x, H - 3, 2, 3);
      if (mark) { this.cx.fillStyle = 'rgba(61,220,132,.9)'; this.cx.fillRect(x, 0, 1, H); }
      this.n++;
   }
};

// ---------------- traitement des échantillons (repris de tc_recv) ----------------
function process(ba) {
   if (!ba || !ba.length || ba[0] !== 0) return;
   for (var i = 1; i < ba.length; i++) {
      var sample = ba[i] - 127;
      var ampl = -sample / 127.0;
      var ampl_abs = Math.abs(ampl);
      var ampl_sgn = (ampl > 0) ? 1 : 0;
      if (tc.config == tc.sig.TDF) ampl *= 4;
      var ampl_t = ampl + (tc.ampl_last * 0.99);
      var ampl_offset_removed = ampl_t - tc.ampl_last;
      tc.ampl_last = ampl_t;
      var decision = undefined;
      tc._100Hz += 100 / tc.srate;
      if (tc._100Hz > 1) {
         var mark = false;
         switch (tc.config) {
            case tc.sig.WWVBa: case tc.sig.WWV: decision = wwvb_ampl(ampl_abs); break;
            case tc.sig.WWVBp: decision = wwvb_phase(ampl_sgn); break;
            case tc.sig.DCF77a: decision = dcf77_ampl(ampl_abs); break;
            case tc.sig.TDF: decision = tdf_phase(ampl_offset_removed); mark = !!tc.mkr; break;
            case tc.sig.MSF: decision = msf_ampl(ampl_abs); break;
            case tc.sig.BPCa: decision = bpc_ampl(ampl_abs); break;
            case tc.sig.JJY40: case tc.sig.JJY60: decision = jjy_ampl(ampl_abs); break;
            case tc.sig.RBU: case tc.sig.RTZ: decision = rus_ampl(ampl_abs); break;
            default: break;
         }
         if (tc.config == tc.sig.TDF) Scope.tick(ampl_offset_removed, tc.data, true, mark);
         else if (tc.config == tc.sig.WWVBp) Scope.tick(ampl, tc.data, true, tc.trig == tc.sample_point);
         else Scope.tick(ampl_abs, tc.data, false, tc.trig == tc.sample_point && tc.state >= tc.ACQ_DATA);
         if (tc._1Hz++ >= 100 && tc.sig_s[tc.config][1] != 2) {
            var s = 'PLL ' + (tc.df >= 0 ? '+' : '') + tc.df.toFixed(2) + ' Hz · φ ' + (tc.pll_phase >= 0 ? '+' : '') + tc.pll_phase.toFixed(2);
            if (tc.sync_phase[tc.config] != 2) {
               tc.sync_ph = tc.sync_ph_p / Math.max(1, (tc.sync_ph_p + tc.sync_ph_n));
               s += ' · porteuse ' + Math.round(tc.sync_ph * 100) + ' %' + (tc.sync_ph_done ? (tc.data_ainv ? ' (inversée)' : '') : ' (mesure ' + Math.round(tc.sync_ph_ct / tc.srate) + ' s)');
            }
            tc_stat2('orange', s);
            tc._1Hz = 0;
         }
         tc._100Hz -= 1;
      }
      // as in the Kiwi: TDF uses trig/mkr as one-sample flags
      if (tc.config == tc.sig.TDF) { tc.trig = 0; tc.mkr = 0; }
      if (tc.state == tc.ACQ_PHASE) {
         if (tc.data) tc.sync_ph_p++; else tc.sync_ph_n++;
         tc.sync_ph_ct++;
         if (tc.sync_ph_ct >= 10 * tc.srate) {     // measure for 10 secs
            tc.sync_ph_done = 1;
            tc.sync_ph = tc.sync_ph_p / Math.max(1, (tc.sync_ph_p + tc.sync_ph_n));
            var phase = (tc.sync_ph >= 0.5) ? 1 : 0;
            if (phase != tc.sync_phase[tc.config]) { tc.data_ainv ^= 1; w3_call(tc.sigid_s[tc.config] + '_clr'); }
            tc.state = tc.ACQ_SYNC;
            tc_stat('yellow', spin('Looking for sync'));
         }
      }
   }
}

function reset(state) {
   tc_dmsg();
   if (state == false) { if (tc.state != tc.ACQ_PHASE) tc.state = tc.ACQ_SYNC; }
   else if (isNumber(state)) { }
   else tc.state = tc.ACQ_SYNC;
   if (tc.state == tc.ACQ_PHASE) { tc.sync_ph_done = tc.sync_ph_ct = tc.sync_ph_p = tc.sync_ph_n = 0; tc.data_ainv = 0; }
   tc.raw = []; tc.sample_point = -1; tc.data = 0; tc.ref = 0; tc.trig = 0;
   w3_call(tc.sigid_s[tc.config] + '_clr');
   Scope.clear();
   tc_stat('yellow', spin(tc.state == tc.ACQ_PHASE ? 'Measuring phase' : 'Looking for sync'));
   var t = w3_el('id-tc-last'); if (t) t.textContent = '';
}
function resync() { var phase_meas = (tc.sync_phase[tc.config] != 2); tc.state = phase_meas ? tc.ACQ_PHASE : tc.ACQ_SYNC; reset(tc.state); }
'''

TAIL = r'''
// ---------------- interface avec la page ----------------
var SWEEP = { 12: 3, 8: 20 };   // TDF: 3 s, BPC: 20 s, others 10 s
var pending = [];
function tuning(sig) {
   var cwo = tc.pll_off_i[sig], w = tc.pb[sig], phase = cwo === 0;
   return { sig: sig, f: tc.freq[sig], cwo: cwo, pb: { lo: cwo - w / 2, hi: cwo + w / 2 }, phase: phase, label: tc.sig_s[sig][0], name: tc.sig_s[sig][2],
            cmds: ['SET pll_bandwidth=' + tc.pll_bw_i[sig], 'SET pll_offset=' + cwo, 'SET pll_mode=1 arg=' + (phase ? 2 : 1)] };
}
global.TimeCode = {
   stations: function () { var out = []; tc.sig_s.forEach(function (s, i) { if (s[1] === 1) out.push({ sig: i, f: tc.freq[i], label: s[0] }); }); return out; },
   sigFor: function (f) { var best = null; this.stations().forEach(function (s) { if (Math.abs(s.f - f) < 0.6 && best == null) best = s.sig; }); return best; },
   cur: function () { return tuning(tc.config); },
   setup: function (root, sendExt) {
      ROOT = root;
      root.innerHTML =
         '<div class="tchead"><div id="id-tc-status" class="tcstat"></div><span id="id-tc-last" class="small"></span></div>' +
         '<div id="id-tc-status2" class="small mono"></div>' +
         '<div id="id-tc-note" class="small" hidden>Pas d\'audio pour cette station : le Kiwi la reçoit en fréquence intermédiaire nulle.</div>' +
         '<canvas id="id-tc-scope" class="tcscope" width="1024" height="120" aria-label="Oscilloscope du signal horaire"></canvas>' +
         '<div class="row" style="margin:8px 0"><button type="button" class="pill" id="id-tc-resync">Resynchroniser</button><button type="button" class="pill" id="id-tc-pll">Réinitialiser la PLL</button><span id="id-tc-info" class="small"></span></div>' +
         '<div id="id-tc-addon" class="mono small"></div>' +
         '<pre id="id-tc-dbug" class="tcbits"></pre>';
      var seen = {};
      tc.sigid_s.forEach(function (id) { if (!seen[id]) { seen[id] = 1; w3_call(id + '_init'); } });
      root.querySelector('#id-tc-resync').onclick = function () { resync(); };
      root.querySelector('#id-tc-pll').onclick = function () { if (sendExt) sendExt('SET clear'); resync(); };
      Scope.init(root.querySelector('#id-tc-scope'), SWEEP[tc.config] || 10);
   },
   select: function (sig) {
      if (sig == null || !tc.sig_s[sig] || tc.sig_s[sig][1] !== 1) sig = tc.sig.DCF77a;
      if (tc.prev_sig >= 0 && tc.prev_sig !== sig) w3_call(tc.sigid_s[tc.prev_sig] + '_blur');
      tc.config = sig; tc.prev_sig = sig;
      var t = tuning(sig);
      tc.pll_bw = tc.pll_bw_i[sig]; tc.pb_cf = t.cwo;
      w3_call(tc.sigid_s[sig] + '_focus');
      var note = w3_el('id-tc-note'); if (note) note.hidden = !t.phase;
      Scope.init(w3_el('id-tc-scope'), SWEEP[sig] || 10);
      resync();
      pending = t.cmds.slice();
      return t;
   },
   startCmds: function () { pending = []; return ['SET draw=0', 'SET display_mode=0', 'SET gain=0'].concat(tuning(tc.config).cmds, ['SET run=1']); },
   takeCmds: function () { var c = pending; pending = []; return c; },
   setRate: function (r) { if (r > 1000) tc.srate = r; },
   data: process,
   msg: function (k, v) { if (k === 'df') tc.df = parseFloat(v) || 0; else if (k === 'phase') tc.pll_phase = parseFloat(v) || 0; },
   resync: resync,
   clearLog: function () { tc_dmsg(); },
   state: function () { return { state: tc.state, data: tc.data, inv: tc.data_ainv, config: tc.config, srate: tc.srate }; },
   stop: function () { ROOT = null; return ['SET run=0']; }
};
})(window);
'''

OUT.write_text(HEAD + decoders + TAIL, encoding='utf-8')
print('written', OUT, len(HEAD + decoders + TAIL), 'bytes')
