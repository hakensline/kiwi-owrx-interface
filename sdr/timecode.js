/*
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

// ---------------- wwvb.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

//
// TODO
//    parity checking
//

var wwvb = {
   // ampl
   AMPL_NOISE_THRESHOLD: 3,
   arm: 0,
   data: 0,
   data_last: 0,

   // phase
   PHASE_NOISE_THRESHOLD: 15,
   prev_one_width: 0,
   ph_sync:    [ 0,0,0,1,1,1,0,1,1,0,1,0,0,0 ],    // sync[13..0] starting at :59 (double ampl marker pulses)
   phase_inv: 0,
   sixmin_mode: 0,
   
   cur: 0,
   cnt: 0,
   width: 0,
   dcnt: 0,
   tick: 0,
   min: 0,
   time0: 0,
   time0_copy: 0,
   line: 0,
   
   end: null
};

function wwvb_dmsg(s)
{
   w3_innerHTML('id-tc-wwvb', s);
}

// see: en.wikipedia.org/wiki/WWVB
function wwvb_legend(phase)
{
   if ((wwvb.line++ & 3) == 0) {
      if (phase)
         tc_dmsg('sync           ppppp m d mmmmmmmmm r mmmmmmmmm r mmmmmmm LL N LLL dddddd<br>');
      else
         tc_dmsg('M mmm0mmmm M00 hh0hhhh M00 dd0ddddMdddd 00 +-+ M DDDD 0 yyyyMyyyy 0 YSDD M<br>');
   }
}

function wwvb_ampl_decode(bits)
{
   // bits are what the minute _was_ at the previous minute boundary
   
   // all given in UTC
   var min  = (tc_gap_bcd(bits, 8,  8, -1) + 1) % 60;
   var hour = tc_gap_bcd(bits, 18,  7, -1);
   var doy  = tc_gap_bcd(bits, 33, 12, -1);
   var yr   = tc_gap_bcd(bits, 53,  9, -1) + 2000;

   var d = kiwi_UTCdoyToDate(doy, yr, hour, min, 0);
   var day = d.getUTCDate().fieldWidth(2);
   var mo = tc.mo[d.getUTCMonth()];

   var s = day +' '+ mo +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' UTC';
   tc_dmsg('  ' + 'day #'+ doy +' '+ s +'<br>');
   tc_stat('lime', 'Time: '+ s);
}

function wwvb_clr()
{
   var w = wwvb;
   
   w.data = w.data_last = w.cur = 0;
   w.arm = 0;
   w.cnt = w.dcnt = 0;
   w.prev_one_width = w.one_width = w.zero_width = 0;
   w.line = 0;
}

// called at 100 Hz (10 msec)
function wwvb_ampl(ampl)
{
	var w = wwvb;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	ampl = (ampl > 0.95)? 1:0;
	ampl = ampl ^ tc.force_rev ^ tc.data_ainv;
	
	// de-noise signal
   if (ampl == w.cur) {
   	w.cnt = 0;
   } else {
   	w.cnt++;
   	if (w.cnt > w.AMPL_NOISE_THRESHOLD) {
   		w.cur = ampl;
   		w.cnt = 0;
	      if (!tc.ref) { w.data = ampl; tc.ref = 1; } else { w.data ^= 1; }
   		if (!w.data) {
   		   //tc_dmsg(w.one_width +' ');
   		   //tc_dmsg((w.prev_one_width +'|'+ w.one_width +' ');
   		   //tc_dmsg('S'+ tc.ACQ_SYNC +' ');
   		   if (tc.state == tc.ACQ_SYNC && w.prev_one_width > 0 && w.prev_one_width < 25 && w.one_width < 25) {
   		      //tc_dmsg('[SYNC] ');
               tc_stat('cyan', 'Found sync');
               tc.trig = -20;
               tc.sample_point = 80;
               w.sec = 0;
               w.msec = 0;
               wwvb_legend(0);
               tc.raw = [];
   		      tc.state = tc.MIN_MARK;
   		   }
   		   w.prev_one_width = w.one_width;
   		}
         if (w.data) w.one_width = 0; else w.zero_width = 0;
   	}
   }

   if (w.data) w.one_width++; else w.zero_width++;

	if (tc.state == tc.MIN_MARK || (tc.state == tc.ACQ_DATA && tc.sample_point == tc.trig)) {
	   var b = (tc.state == tc.MIN_MARK || w.one_width <= 60)? 1:0;
      //tc_dmsg(b.toFixed(0) + w.one_width.toFixed(0) +'|');
      tc_dmsg(b);
      tc.raw[w.sec] = b;
      if ([0,8,11,18,21,33,35,38,39,43,44,53,54,58].includes(w.dcnt)) tc_dmsg(' ');

      if (tc.state == tc.MIN_MARK) {
         w.msec = 990;
	      tc.state = tc.ACQ_DATA;
	   }

      w.dcnt++;
      if (w.dcnt == 60) {
         wwvb_ampl_decode(tc.raw);   // for the minute just reached
         wwvb_legend(0);
         tc.raw = [];
         w.sec = -1;
         w.dcnt = 0;
      }
   }

   w.msec += 10;

   if (w.msec == 1000) {
      w.sec++;
      w.msec = 0;
   }

   tc.data = w.data;
}

function wwvb_phase_sync()
{
	var rl = tc.raw.length;
	var sync = 1;
	for (i = 0; i < 14; i++) {
		if (tc.raw[rl-(14-i)] != wwvb.ph_sync[i]) {
			sync = 0;
			break;
		}
	}
	if (!sync) {
			sync = 2;
			for (i = 0; i < 14; i++) {
				if (tc.raw[rl-(14-i)] != (wwvb.ph_sync[i] ^ 1)) {
					sync = 0;
					break;
				}
			}
	}
	
	if (sync != 0)
      console.log('SYNC'+ ((sync == 2)? '-I':'') +' dlen='+ tc.raw.length);
	
	return sync;
}

// called at 100 Hz (10 msec)
function wwvb_phase(ampl_sgn)
{
	var i, sync, data;
	var w = wwvb;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	if (!tc.ref) { w.data = ampl_sgn; tc.ref = 1; }
	
	// de-noise signal
   if (ampl_sgn == w.cur) {
   	w.cnt = 0;
   } else {
   	w.cnt++;
   	if (w.cnt > w.PHASE_NOISE_THRESHOLD) {
   		w.cur = ampl_sgn;
   		w.cnt = 0;
   		w.data ^= 1;
   	}
   }

	if (w.data) {
		w.width++;
	}
	
	// if we need it, measure width on falling edge w.data
	if (tc.sample_point == -1 && w.data_last != w.data) {
		//tc_dmsg(w.data_last.toFixed(0) + w.data.toFixed(0) +':'+ w.width.toFixed(0) +' ');
		if (w.width > 50 && w.width < 110) {
			//tc.sample_point = tc.trig - Math.round(w.width/2);
			tc.sample_point = tc.trig - 1;
			if (tc.sample_point < 0) tc.sample_point += 100;
			//tc_dmsg('T'+ tc.sample_point.toString() +' ');
			tc.start_point = 1;
		}
		w.width = 0;
	   w.data_last = w.data;
	}
	
	//wwvb_dmsg('sp='+ tc.sample_point +' trig='+ tc.trig);

	if (tc.sample_point == tc.trig) {
		if (tc.state == tc.ACQ_SYNC) {
			tc.raw.push(w.data);
			tc_dmsg(w.data.toString());
			
			if (tc.raw.length >= 14) {
				sync = wwvb_phase_sync();
				w.phase_inv = 0;
				if (sync == 2) w.phase_inv = 1;
				if (sync) {
					tc_stat('cyan', 'Found sync');
					tc_dmsg(' SYNC'+ (w.phase_inv? '-inv<br>':'<br>'));
					wwvb_legend(1);
					tc_dmsg('00011101101000 ');
					w.dcnt = 13;
					tc.state = tc.ACQ_DATA;
					tc.raw = [];
					w.min = 0;
				}
			}

			w.tick++;
			if (w.tick > (60 + w.ph_sync.length + 5)) {
				tc_dmsg(' RESTART<br>');
				tc.sample_point = -1;
				w.width = 0;
				w.tick = 0;
            tc.raw = [];
            w.min = 0;
			}
		} else
		
		if (tc.state == tc.ACQ_DATA) {
			tc.raw.push(w.data);
			data = w.data ^ w.phase_inv;
			//tc_dmsg(w.phase_inv? (data? 'i':'o') : data.toString());
			tc_dmsg(data.toString());
         if ([12,17,18,19,28,29,38,39,46,48,49,52].includes(w.dcnt)) tc_dmsg(' ');
			
			if (w.dcnt == 18 || (w.dcnt >= 20 && w.dcnt <= 46 && w.dcnt != 29 && w.dcnt != 39)) {
				w.min = (w.min << 1) + data;
				//console.log(w.dcnt +': '+ data +' '+ w.min);
			}

			if (w.dcnt == 19) w.time0_copy = data;
			if (w.dcnt == 46) w.time0 = data;
			
			//tc_info('dlen='+ tc.raw.length +' dcnt='+ w.dcnt);
			if (tc.raw.length >= 14 && w.dcnt == 12) {
				sync = wwvb_phase_sync();
				if (!sync) {
					tc_dmsg(' RESYNC<br>');
					tc.state = tc.ACQ_SYNC;
					tc.sample_point = -1;
					w.width = 0;
					w.tick = 0;
				} else
				if ((sync == 1 && w.phase_inv) || (sync == 2 && !w.phase_inv)) {
					tc_dmsg(' PHASE INVERSION<br>00011101101000 ');
					w.phase_inv ^= 1;
				}
			}
			
			// NB: This only works for the 21st century.
			if (w.dcnt == 58) {
				if (w.min && w.time0_copy != w.time0) {
					tc_dmsg(' TIME BIT-0 MISMATCH');
				} else
				if (w.min) {

// minute of century:
// example 6578970(min)/1440(min/day) = 4568.730, 6578970-(1440*4568) = 1050(min)
// for 2012: 365*12 (2000..2011) + 3(LY: 2000, 2004, 2008) = 4383, 4568-4383=185(days)
// 2012: 1/31 + 2/29(LY) + 3/31 + 4/30 + 5/31 + 6/30 = 182 days (#181 base-0), so day #185 = July 4 2012
// 1050(min) = 60*17(hrs) + 30(min), so timecode is between 17:30..17:31 UTC

					//console.log('start '+ w.min);
					var m = w.min - (tc.MpY + tc.MpD);	// 2000 is LY
					m++;		// minute increments just as we print decode
					//console.log('2000: '+ m);
					var yr = 2001;
					var LY;
					while (true) {
						LY = ((yr & 3) == 0);
						var MpY = tc.MpY + (LY? tc.MpD : 0);
						if (m > MpY) {
							m -= MpY;
							//console.log(yr +': '+ MpY +' '+ m);
							yr++;
						} else {
							break;
						}
					}
					//console.log('yr done: '+ m);
					
					var mo = 0;
					while (true) {
						var days = tc.dim[mo];
						if (mo == 1 && LY) days++;
						var MpM = tc.MpD * days;
						//console.log(tc.mo[mo] +': LY='+ LY +' '+ days);
						if (m > MpM) {
							m -= MpM;
							//console.log(tc.mo[mo] +': '+ MpM +' '+ m);
							mo++;
						} else {
							break;
						}
					}
					//console.log('mo done: '+ m +' '+ (m/24));
					var day = Math.floor(m / tc.MpD);
					m -= day * tc.MpD;
					var hour = Math.floor(m / 60);
					m -= hour * 60;
					tc_dmsg(' '+ (day+1) +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ m.leadingZeros(2) +' UTC');
					tc_stat('lime', 'Time: '+ (day+1) +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ m.leadingZeros(2) +' UTC');
					
					if (m == 10 || m == 40) w.sixmin_mode = 1;
				}
				
				tc_dmsg('<br>');
				wwvb_legend(1);
				tc.raw = [];
				w.min = 0;
			}
			
			w.dcnt++;
			if (w.dcnt == 60) w.dcnt = 0;

			if (w.dcnt == 0 && w.sixmin_mode) {
				w.sixmin_mode = 0;
				tc.state = tc.ACQ_DATA2;
			}
		} else

      // six-minute sequence
		if (tc.state == tc.ACQ_DATA2) {
			if (w.dcnt == 0) tc_dmsg('127b: ');
			if (w.dcnt == 127) tc_dmsg('<br>106b: ');
			if (w.dcnt == 233) tc_dmsg('<br>127b: ');

			data = w.data ^ w.phase_inv;
			tc_dmsg(data.toString());

			w.dcnt++;
			if (w.dcnt == 359) {
				tc_dmsg('<br>');
				w.dcnt = 0;
				tc.state = tc.ACQ_DATA;
				tc.raw = [];
				w.min = 0;
			}
		}
	}
	
	return w.data;
}

function wwvb_focus()
{
}


function wwvb_blur()
{
   var el;
	el = w3_el('id-tc-bits');
	if (el) el.innerHTML = '';
	el = w3_el('id-tc-wwvb');
	if (el) el.innerHTML = '';
}


function wwvb_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-bits') + w3_div('id-tc-wwvb');
}

// ---------------- jjy.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

//
// TODO
//    parity checking
//

var jjy = {
   // ampl
   AMPL_NOISE_THRESHOLD: 3,
   arm: 0,
   prev_zero_width: 0,
   
   cur: 0,
   cnt: 0,
   width: 0,
   dcnt: 0,
   tick: 0,
   min: 0,
   time0: 0,
   time0_copy: 0,
   line: 0,
   
   end: null
};

function jjy_dmsg(s)
{
   w3_innerHTML('id-tc-jjy', s);
}

// see: en.wikipedia.org/wiki/JJY
function jjy_legend()
{
   if ((jjy.line++ & 3) == 0) {
      tc_dmsg('M mmm0mmmm M00 hh0hhhh M00 dd0ddddMdddd 00 ppU MU yyyyyyyy M www LS 0000 M<br>');
   }
}

function jjy_ampl_decode(bits)
{
   // bits are what the minute _was_ at the previous minute boundary
   
   // all given in JST (UTC + 9)
   var min  = (tc_gap_bcd(bits, 8,  8, -1) + 1) % 60;
   var hour = tc_gap_bcd(bits, 18,  7, -1);
   var doy  = tc_gap_bcd(bits, 33, 12, -1);
   var yr   = tc_bcd(bits, 48,  8, -1) + 2000;
   
   // find correct day and month from JST day-of-year
   var d = kiwi_UTCdoyToDate(doy, yr, hour, min, 0);
   d = new Date(d.getTime() - 9*60*60*1000);  // convert JST to UTC (-9 hours)
   var st = d.toLocaleString("en-US", {timeZone:"Japan"});
   st = st.split('/');
   var mo = tc.mo[+st[0]-1];
   var day = st[1].fieldWidth(2);

   var s = day +' '+ mo +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' JST';
   tc_dmsg('  ' + 'day #'+ doy +' '+ s +'<br>');
   tc_stat('lime', 'Time: '+ s);
}

function jjy_clr()
{
   var w = jjy;
   
   w.data = w.cur = 0;
   w.arm = 0;
   w.cnt = w.dcnt = 0;
   w.prev_zero_width = w.one_width = w.zero_width = 0;
   w.line = 0;
}

// called at 100 Hz (10 msec)
function jjy_ampl(ampl)
{
	var w = jjy;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	ampl = (ampl > 0.95)? 1:0;
	ampl = ampl ^ tc.force_rev ^ tc.data_ainv;
	
	// de-noise signal
   if (ampl == w.cur) {
   	w.cnt = 0;
   } else {
   	w.cnt++;
   	if (w.cnt > w.AMPL_NOISE_THRESHOLD) {
   		w.cur = ampl;
   		w.cnt = 0;
	      if (!tc.ref) { w.data = ampl; tc.ref = 1; } else { w.data ^= 1; }
   		if (w.data) {
   		   //if (tc.state == tc.ACQ_SYNC) tc_dmsg(w.zero_width +' ');
   		   if (tc.state == tc.ACQ_SYNC && w.prev_zero_width > 0 && w.prev_zero_width > 75 && w.zero_width > 55) {
   		      //tc_dmsg('[SYNC]<br>');
               tc_stat('cyan', 'Found sync');
               tc.trig = -20;
               tc.sample_point = 80;
               w.sec = 0;
               w.msec = 0;
               jjy_legend();
               tc.raw = [];
   		      tc.state = tc.MIN_MARK;
   		   }
   		   w.prev_zero_width = w.zero_width;
   		}
   		if (w.data) w.one_width = 0; else w.zero_width = 0;
   	}
   }

   if (w.data) w.one_width++; else w.zero_width++;

	if (tc.state == tc.MIN_MARK || (tc.state == tc.ACQ_DATA && tc.sample_point == tc.trig)) {
	   var b = (tc.state == tc.MIN_MARK || w.one_width <= 60)? 1:0;
      //tc_dmsg(b.toFixed(0) + w.one_width.toFixed(0) +'|');
      tc_dmsg(b);
      tc.raw[w.sec] = b;    // raw, not inversion-corrected data
      if ([0,8,11,18,21,33,35,38,40,48,49,52,54,58].includes(w.dcnt)) tc_dmsg(' ');

      if (tc.state == tc.MIN_MARK) {
         w.msec = 990;
	      tc.state = tc.ACQ_DATA;
	   }

      w.dcnt++;
      if (w.dcnt == 60) {
         jjy_ampl_decode(tc.raw);   // for the minute just reached
         jjy_legend();
         tc.raw = [];
         w.sec = -1;
         w.dcnt = 0;
      }
   }

   w.msec += 10;

   if (w.msec == 1000) {
      w.sec++;
      w.msec = 0;
   }

   tc.data = w.data;
}

function jjy_focus()
{
}


function jjy_blur()
{
   var el;
	el = w3_el('id-tc-bits');
	if (el) el.innerHTML = '';
	el = w3_el('id-tc-jjy');
	if (el) el.innerHTML = '';
}


function jjy_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-bits') + w3_div('id-tc-jjy');
}

// ---------------- msf.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

//
// TODO
//    parity checking
//

var msf = {
   AMPL_NOISE_THRESHOLD: 3,
   arm: 0,
   data: 0,

   cur: 0,
   sec: 0,
   msec: 0,
   dcnt: 0,
   line: 0,
   phase: 0,
   
   end: null
};

function msf_dmsg(s)
{
   w3_innerHTML('id-tc-msf', s);
}

// see: en.wikipedia.org/wiki/Time_from_NPL_(MSF)
function msf_legend()
{
   if ((msf.line++ & 3) == 0)
      tc_dmsg('1 uuuuuuuuuuuuuuuu yyyyyyyy mmmmm dddddd www hhhhhh mmmmmmm 01111110<br>');
}

function msf_decode(bits)
{
   // bits are what the minute _will be_ at the approaching minute boundary
   
   var min  = tc_bcd(bits, 51, 7, -1);
   var hour = tc_bcd(bits, 44, 6, -1);
   var day  = tc_bcd(bits, 35, 6, -1);
   var wday = tc_bcd(bits, 38, 3, -1);
   var mo   = tc_bcd(bits, 29, 5, -1) - 1;
   var yr   = tc_bcd(bits, 24, 8, -1) + 2000;

   var s = day +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' UTC';
   tc_dmsg('  '+ s +'<br>');
   tc_stat('lime', 'Time: '+ s);
}

function msf_clr()
{
   var m = msf;
   
   m.cur = m.cnt = m.one_width = m.zero_width = 0;
   m.phase ^= 1;
   m.arm = m.no_modulation = m.dcnt = m.modct = m.line = m.sec = m.msec = 0;
}

// called at 100 Hz (10 msec)
function msf_ampl(ampl)
{
	var i;
	var m = msf;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	ampl = (ampl > 0.5)? 1:0;
	ampl = ampl ^ tc.force_rev ^ tc.data_ainv;
	
	// de-noise signal
   if (ampl == m.cur) {
   	m.cnt = 0;
   } else {
   	m.cnt++;
   	if (m.cnt > m.AMPL_NOISE_THRESHOLD) {
   		m.cur = ampl;
   		m.cnt = 0;
   		//if (tc.state == tc.ACQ_SYNC)
   		//   tc_dmsg((m.data? '1':'0') +':'+ (m.data? m.one_width : m.zero_width) +' ');
   		//if (tc.state == tc.ACQ_SYNC && !m.data)
   		//   tc_dmsg(m.zero_width +' ');
	      if (!tc.ref) { m.data = ampl; tc.ref = 1; } else { m.data ^= 1; }
   		if (m.data) m.one_width = 0; else m.zero_width = 0;
   	}
   }

   if (m.data) m.one_width++; else m.zero_width++;
	
	if (tc.state == tc.ACQ_SYNC && m.arm == 0 && m.zero_width >= 40) { m.arm = 1; m.zero_width = 0; }
	if (m.arm == 1 && m.one_width >= 40 && m.data) { m.arm = 2; m.one_width = 0; }
	
	if (m.arm == 2 && m.data == 0) {
	   tc.trig = 0;
      tc.sample_point = 25;
      m.sec = 0;
      m.msec = 0;
      if (tc.state == tc.ACQ_SYNC) {
         tc_stat('cyan', 'Found sync');
         //tc_dmsg('SYNC<br>');
      }
      msf_legend();
      tc.raw = [];
      tc.state = tc.MIN_MARK;
	   m.arm = 0;
	}
	
	if (tc.state == tc.MIN_MARK || (tc.state == tc.ACQ_DATA && tc.sample_point == tc.trig)) {
	   var b = (tc.state == tc.MIN_MARK || m.zero_width > 15)? 1:0;     // inverted
      tc.raw[m.sec] = b;

      if (tc.state == tc.MIN_MARK) {
         m.msec = 990;
	      tc.state = tc.ACQ_DATA;
	   }

      if (1) {
         //tc_dmsg(m.sec.toFixed(0) + b.toFixed(0) +'|');
         tc_dmsg(b);
         if ([0,16,24,29,35,38,44,51].includes(m.dcnt)) tc_dmsg(' ');
      } else {
         tc_dmsg(m.zero_width +' ');
      }

      m.dcnt++;
      if (m.dcnt == 60) {
         msf_decode(tc.raw);   // for the minute just reached
         msf_legend();
         tc.raw = [];
         m.sec = -1;
         m.dcnt = 0;
      }
   }

   m.msec += 10;

   if (m.msec == 1000) {
      m.sec++;
      m.msec = 0;
   }

   tc.data = m.data;
}

function msf_focus()
{
}


function msf_blur()
{
   var el;
	el = w3_el('id-tc-bits');
	if (el) el.innerHTML = '';
	el = w3_el('id-tc-msf');
	if (el) el.innerHTML = '';
}


function msf_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-bits') + w3_div('id-tc-msf');
}

// ---------------- dcf77.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

//
// TODO
//    phase decoding
//

var dcf77 = {
   // ampl
   AMPL_NOISE_THRESHOLD: 3,
   arm: 0,
   data: 0,
   data_last: 0,

   // phase
   // ...

   cur: 0,
   sec: 0,
   msec: 0,
   dcnt: 0,
   tick: 0,
   line: 0,
   
   end: null
};

function dcf77_dmsg(s)
{
   w3_innerHTML('id-tc-dcf77', s);
}

// see: en.wikipedia.org/wiki/DCF77
function dcf77_legend()
{
   if ((dcf77.line++ & 3) == 0)
      tc_dmsg('0 civil/weather  EASNL 1 mmmmmmm p hhhhhh p dddddd www mmmmm yyyyyyyy p 0<br>');
}

function dcf77_decode(bits)
{
   // bits are what the minute _will be_ at the approaching minute boundary
   
   var min  = tc_bcd(bits, 21, 7, 1);
   var hour = tc_bcd(bits, 29, 6, 1);
   var day  = tc_bcd(bits, 36, 6, 1);
   var wday = tc_bcd(bits, 42, 3, 1);
   var mo   = tc_bcd(bits, 45, 5, 1) - 1;
   var yr   = tc_bcd(bits, 50, 8, 1) + 2000;
   var tz   = bits[17]? 'CEST' : (bits[18]? 'CET' : 'TZ?');

   var s = day +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' '+ tz;
   tc_dmsg('  '+ s +'<br>');
   tc_stat('lime', 'Time: '+ s);
}

function dcf77_clr()
{
   var d = dcf77;
   
   d.data = d.data_last = d.cur = 0;
   d.cnt = d.cur = d.one_width = d.zero_width = 0;
   d.arm = d.no_modulation = d.dcnt = d.modct = d.line = d.sec = d.msec = 0;
}

// called at 100 Hz (10 msec)
function dcf77_ampl(ampl)
{
	var i;
	var d = dcf77;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	ampl = (ampl > 0.5)? 1:0;
	ampl = ampl ^ tc.force_rev ^ tc.data_ainv;
	
	// de-noise signal
   if (ampl == d.cur) {
   	d.cnt = 0;
   } else {
   	d.cnt++;
   	if (d.cnt > d.AMPL_NOISE_THRESHOLD) {
   		d.cur = ampl;
   		d.cnt = 0;
   		//if (tc.state == tc.ACQ_SYNC)
   		//   tc_dmsg((d.data? '1':'0') +':'+ (d.data? d.one_width : d.zero_width) +' ');
   		//if (tc.state == tc.ACQ_SYNC && !d.data)
   		//   tc_dmsg(d.zero_width +' ');
	      if (!tc.ref) { d.data = ampl; tc.ref = 1; } else { d.data ^= 1; }
   		if (d.data) d.one_width = 0; else d.zero_width = 0;
   	}
   }

   if (d.data) d.one_width++; else d.zero_width++;
	
	// both sync and end-of-minute detection, hence "!= tc.ACQ_PHASE"
	if (tc.state != tc.ACQ_PHASE && d.one_width == 170) {
	   d.arm = 1;
	}
	
	if (d.arm && d.data == 0) {
	   tc.trig = 0;
      tc.sample_point = 25;
      d.sec = 0;
      d.msec = 0;
      if (tc.state == tc.ACQ_SYNC) {
         tc_stat('cyan', 'Found sync');
      } else {
         dcf77_decode(tc.raw);    // for the minute just reached
      }
      dcf77_legend();
      tc.raw = [];
	   d.arm = 0;
      tc.state = tc.ACQ_DATA;
	}
	
   d.msec += 10;

   if (d.msec == 1000) {
      d.sec++;
      d.msec = 0;
   }

	if (tc.state == tc.ACQ_DATA && tc.sample_point == tc.trig) {
	   var b = (d.zero_width > 15)? 1:0;
      tc_dmsg(b);
      tc.raw[d.sec] = b;
      if ([0,14,19,20,27,28,34,35,41,44,49,57,58].includes(d.dcnt)) tc_dmsg(' ');
      //tc_dmsg(d.zero_width +' ');
      d.dcnt++;
      if (d.dcnt == 60) d.dcnt = 0;
   }

   tc.data = d.data;
}

function dcf77_focus()
{
}


function dcf77_blur()
{
   var el;
	el = w3_el('id-tc-bits');
	if (el) el.innerHTML = '';
	el = w3_el('id-tc-dcf77');
	if (el) el.innerHTML = '';
}


function dcf77_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-bits') + w3_div('id-tc-dcf77');
}

// ---------------- tdf.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

var tdf = {
   arm: 0,
   mod_threshold: 0.3,
   no_modulation: 0,
   slice_period: 150,
   slice_threshold: 5,
   modct: 0,
   sec: 0,
   msec: 0,
   line: 0,
   dcnt: 0,
   
   end: null
};

function tdf_dmsg(s)
{
   w3_innerHTML('id-tc-tdf', s);
}

// see: en.wikipedia.org/wiki/TDF_time_signal
function tdf_legend()
{
   if ((tdf.line++ & 3) == 0)
      tc_dmsg('0 LS hhhh 000000 HH 0 ASN 01 mmmmmmm p hhhhhh p dddddd www mmmmm yyyyyyyy p 0<br>');
}

function tdf_decode(bits)
{
   // bits are what the minute _will be_ at the approaching minute boundary
   
   var min  = tc_bcd(bits, 21, 7, 1);
   var hour = tc_bcd(bits, 29, 6, 1);
   var day  = tc_bcd(bits, 36, 6, 1);
   var wday = tc_bcd(bits, 42, 3, 1);
   var mo   = tc_bcd(bits, 45, 5, 1) - 1;
   var yr   = tc_bcd(bits, 50, 8, 1) + 2000;
   var tz   = bits[17]? 'CEST' : (bits[18]? 'CET' : 'TZ?');

   tc_dmsg('  '+ day +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' '+ tz +'<br>');
   tc_stat('lime', 'Time: '+ day +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' '+ tz);
}

function tdf_clr()
{
   var t = tdf;
   
   t.arm = t.no_modulation = t.dcnt = t.modct = t.line = t.sec = t.msec = 0;
}

// called at 100 Hz (10 msec)
function tdf_phase(ampl)
{
   var t = tdf;
   var abs_ampl = Math.abs(ampl);
   
   if (abs_ampl < t.mod_threshold) {
      // no modulation

      if (tc.no_modulation == 100) {      // 59th second -- period of no phase transitions
         t.arm = 1;
         t.modct = 0;
      }
      tc.no_modulation++;
   } else {
      // modulation
      
      // sync when armed and the first modulation occurs 
      if (t.arm && abs_ampl >= t.mod_threshold) {
         if (t.modct == 0) {
            scope_clr();
            tc.mkr = 1;
            t.sec = 0;
            t.msec = 0;
            if (tc.state == tc.ACQ_SYNC) {
               tc_stat('cyan', 'Found sync');
            } else {
               tdf_decode(tc.raw);   // for the minute just reached
            }
            tdf_legend();
            tc.raw = [];
            t.dcnt = 0;
            tc.state = tc.ACQ_DATA;
         }
         t.arm = 0;
      }

      tc.no_modulation = 0;
      t.modct++;
   }

   t.msec += 10;

   if (t.msec == 1000) {
      t.sec++;
      t.msec = 0;
      t.modct = 0;
   }

   // after slice_period msec the modct versus slice_threshold determines if one or zero received
   if (tc.state == tc.ACQ_DATA && t.msec == t.slice_period) {
      tc.mkr = 2;
      //tc_dmsg(t.modct +' ');
      var b = (t.modct >= t.slice_threshold)? 1:0;
      tc.trig = b+2;
      tc.raw[t.sec] = b;
      tc_dmsg(b);
      if ([0,2,6,12,14,15,18,20,27,28,34,35,41,44,49,57,58].includes(t.dcnt)) tc_dmsg(' ');
      t.dcnt++;
      if (t.dcnt == 60) t.dcnt = 0;
   } else
      tc.trig = 1;
}

function tdf_focus()
{
}

function tdf_blur()
{
   var el;
	el = w3_el('id-tc-tdf');
	if (el) el.innerHTML = '';
}

function tdf_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-tdf');
}

// ---------------- bpc.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

//
// TODO
//    phase decoding
//    The protocol is unpublished, so some of the data bit values are still unknown.
//

var bpc = {
   // ampl
   AMPL_NOISE_THRESHOLD: 3,
   arm: 0,
   data: 0,
   data_last: 0,

   // phase
   // ...

   cur: 0,
   sec: 0,
   msec: 0,
   dcnt: 0,
   line: 0,
   prev: [],
   raw: [],
   chr: 0,
   tod: 0,
   time: 0,
   dibit: [ '00', '01', '10', '11' ],
   
   end: null
};

function bpc_dmsg(s)
{
   w3_innerHTML('id-tc-bpc', s);
}

// see: en.wikipedia.org/wiki/BPC_(time_signal)
function bpc_legend()
{
   if ((bpc.line & 3) == 0) {
      //tc_dmsg('         ');
      tc_dmsg('ss hhhhhh mmmmmm ?????? dddddd mmmm yyyyyy ?? <br>');
   }
}

function bpc_decode(b)
{
   // bits are what time the 20 second frame _was_ at the previous sync boundary
   
   var hour = b[1]*16 + b[2]*4 + b[3];
   if (hour <= 11) {
      var pm = b[9] & 2;
      if (pm) hour += 12;
      hour = hour.leadingZeros(2);
   } else hour = '??';

   var min = b[4]*16 + b[5]*4 + b[6];
   min = (min > 59)? '??' : min.leadingZeros(2);

   var sec = b[0];   // 0..2
   sec = (sec > 2)? '??' : (sec*20).leadingZeros(2);
   
   var day = b[10]*16 + b[11]*4 + b[12];
   day = (day == 0 || day > 31)? '??' : day.fieldWidth(2);

   var mo = b[13]*4 + b[14];  // 1..12
   mo = (mo == 0 || mo > 12)? '???' : tc.mo[mo-1];

   var yr = b[15]*16 + b[16]*4 + b[17] + 2000;
   
   var s = day +' '+ mo +' '+ yr +' '+ hour +':'+ min +':'+ sec +' CST';

/*
   var parity_check = (b[8] & 1) ^ 1;
   var parity_sum = 0;
   for (var i = 0; i < 19; i++) {
      parity_sum += [0,1,1,2][b[i]];
   }
   var parity_error = ((parity_sum & 1) != parity_check)? false : true;

   var p = parity_error? 'PARITY ERROR' : '';
   var p2 = parity_error? '<span style="color:orange">PARITY ERROR</span>' : '';
   tc_dmsg('   '+ s +'  '+ p2 +'<br>');
   tc_stat('lime', 'Time: '+ (parity_error? p : s));
*/

   tc_dmsg('   '+ s +'<br>');
   tc_stat('lime', 'Time: '+ s);
}

function bpc_clr()
{
   var b = bpc;
   
   b.data = b.data_last = 0;
   b.cur = b.cnt = b.one_width = b.zero_width = 0;
   b.arm = b.no_modulation = b.dcnt = b.modct = b.line = b.sec = b.msec = 0;
   tc.trig = 0;

   if (server_time_local != null && server_time_local != '') {
      b.time = parseInt(server_time_local)*3600 + parseInt(server_time_local.substr(3))*60 + 60;
   }
   
   //b.time = 7*3600 + 59*60;
   b.tod = b.time;
}

// called at 100 Hz (10 msec)
function bpc_ampl(ampl)
{
	var i;
	var b = bpc;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	ampl = (ampl > 0.5)? 1:0;
	ampl = ampl ^ tc.force_rev ^ tc.data_ainv;
	
	// de-noise signal
   if (ampl == b.cur) {
   	b.cnt = 0;
   } else {
   	b.cnt++;
   	if (b.cnt > b.AMPL_NOISE_THRESHOLD) {
   		b.cur = ampl;
   		b.cnt = 0;
   		//if (tc.state == tc.ACQ_SYNC)
   		//   tc_dmsg((b.data? '1':'0') +':'+ (b.data? b.one_width : b.zero_width) +' ');
   		//if (tc.state == tc.ACQ_SYNC && !b.data)
   		//   tc_dmsg(b.zero_width +' ');
	      b.data_last = b.data;
	      if (!tc.ref) { b.data = ampl; tc.ref = 1; } else { b.data ^= 1; }
   		//if (b.data) b.one_width = 0; else b.zero_width = 0;

   		if (b.data) {
   		   // zero-to-one transition
   		   //tc_dmsg('0-'+ b.zero_width +' ');
   		   //b.chr += 5;
   		   if (tc.state != tc.ACQ_PHASE && tc.state != tc.ACQ_SYNC) {
   		   /*
   		      if (b.dcnt == 0) {
   		         var secs = b.tod;
   		         var hh = Math.floor(secs/3600);
   		         secs -= hh * 3600;
   		         var mm = Math.floor(secs/60);
   		         secs -= mm * 60;
   		         tc_dmsg(hh.leadingZeros(2) +':'+ mm.leadingZeros(2) +':'+ secs.leadingZeros(2) +' ');
   		         b.tod += 20;
   		      }
   		   */
   		      
   		      // each pulse is 1, 2, 3 or 4 ten msec periods of no carrier
   		      // representing the dibit values 00, 01, 10 and 11 respectively
   		      var t = Math.round((b.zero_width - 9) / 10);
   		      if (t >= 4) t = 0;
   		      b.raw[b.dcnt] = t;
   		      var s = b.dibit[t];
               if (t != b.prev[b.dcnt] && b.line) {
                  s = '<span style="color:lime">'+ s +'</span>';
               }
               b.prev[b.dcnt] = t;
               tc_dmsg(s);
               if ([0,3,6,9,12,14,17].includes(b.dcnt)) tc_dmsg(' ');
               //b.chr += s.length;
               //if (b.chr > 80) { tc_dmsg('<br>'); b.chr = 0; }
               b.dcnt++;
               
               // each 20 sec frame is sync followed by 19 data dibits
               if (b.dcnt >= 19) {
                  bpc_decode(b.raw);
                  b.dcnt = 0; b.line++;
                  bpc_legend();
               }
            }
   		   b.one_width = 0;
   		} else {
   		   // one-to-zero transition
   		   //tc_dmsg('1-'+ b.one_width +' ');
   		   //b.chr += 5;
   		   //if (b.chr > 80) { tc_dmsg('<br>'); b.chr = 0; }
   		   b.zero_width = 0;
   		}
   	}
   }

   if (b.data) b.one_width++; else b.zero_width++;
	
	// sync is 1900 ms (2 sec - 10 ms) of carrier every 20 sec
	if (tc.state == tc.ACQ_SYNC && b.arm == 0 && b.one_width >= 170) { b.arm = 1; b.one_width = 0; }
	if (b.arm == 1 && b.data_last == 1 && b.data == 0) {
	   b.arm = 2;
	   tc.state = tc.SYNCED;
      tc.trig = 0;
      tc.sample_point = 40;
	   bpc_legend();
      tc_stat('cyan', 'Found sync');

	}

   b.msec += 10;

   if (b.msec == 1000) {
      b.sec++;
      b.msec = 0;
   }

   tc.data = b.data;
}

function bpc_focus()
{
}


function bpc_blur()
{
   var el;
	el = w3_el('id-tc-bits');
	if (el) el.innerHTML = '';
	el = w3_el('id-tc-bpc');
	if (el) el.innerHTML = '';
}


function bpc_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-bits') + w3_div('id-tc-bpc');
}

// ---------------- rus.js (KiwiSDR, unchanged) ----------------
// Copyright (c) 2017-2024 John Seamons, ZL4VO/KF6VO

//
// TODO
//    parity checking
//

var rus = {
   // ampl
   AMPL_NOISE_THRESHOLD: 5,
   arm: 0,
   data: 0,
   prev_zero_width: 0,
   wait: 0,
   
   cur: 0,
   cnt: 0,
   dat0: 0,
   dat1: 0,
   rcnt: 0,
   tick: 0,
   min: 0,
   time0: 0,
   time0_copy: 0,
   line: 0,
   dcnt: 0,
   
   end: null
};

function rus_dmsg(s)
{
   w3_innerHTML('id-tc-rus', s);
}

// see: en.wikipedia.org/wiki/RBU_(radio_station)
// see: en.wikipedia.org/wiki/RTZ_(radio_station)
function rus_legend()
{
   if ((rus.line++ & 3) == 0) {
      tc_dmsg('M 00 UUUUU 000 UUUUU 00 TTTTTT 0 yyyyyyyy mmmmm www dddddd hhhhhh mmmmmmm <br>');
   }
}

function rus_ampl_decode(bits)
{
   // bits are what the minute _will be_ at the approaching minute boundary
   
   var min  = tc_bcd(bits, 59, 7, -1) % 60;
   var hour = tc_bcd(bits, 52, 6, -1);
   var day  = tc_bcd(bits, 46, 6, -1);
   var mo   = tc_bcd(bits, 37, 5, -1) - 1;
   var yr   = tc_bcd(bits, 32, 8, -1) + 2000;

   var s = day +' '+ tc.mo[mo] +' '+ yr +' '+ hour.leadingZeros(2) +':'+ min.leadingZeros(2) +' MSK';
   tc_dmsg('  '+ s +'<br>');
   tc_stat('lime', 'Time: '+ s);
}

function rus_clr()
{
   var r = rus;
   
   r.data = r.cur = 0;
   r.arm = 0;
   r.cnt = r.rcnt = r.dcnt = 0;
   r.prev_zero_width = r.one_width = r.zero_width = 0;
   r.line = 0;
}

// called at 100 Hz (10 msec)
function rus_ampl(ampl)
{
	var r = rus;
	tc.trig++; if (tc.trig >= 100) tc.trig = 0;
	ampl = (ampl > 0.95)? 1:0;
	ampl = ampl ^ tc.force_rev ^ tc.data_ainv;
	r.wait -= 10;
	
	// de-noise signal
   if (ampl == r.cur) {
   	r.cnt = 0;
   } else {
   	r.cnt++;
   	if (r.cnt > r.AMPL_NOISE_THRESHOLD) {
   		r.cur = ampl;
   		r.cnt = 0;
	      if (!tc.ref) { r.data = ampl; tc.ref = 1; } else { r.data ^= 1; }
   		if (r.data)
            r.dat0 = Math.round(r.zero_width/10);
         else
            r.dat1 = Math.round(r.one_width/10);

   		if (r.data) {    // 0 to 1 transition, r.dat0 now valid
   		
   		   if (tc.state == tc.ACQ_SYNC) {
   		   /*
   		      var s = r.dat0 +' ';
   		      tc_dmsg(s);
   		      r.dcnt += s.length;
               if (r.dcnt > 80) { tc_dmsg('<br>'); r.dcnt = 0; }
            */

   		      if (r.dat0 == 5) {
                  //tc_dmsg('[SYNC]<br>');
                  tc_stat('cyan', 'Found sync');
                  tc.trig = 30;
                  tc.sample_point = 30;
                  r.sec = 0;
                  r.msec = 0;
                  rus_legend();
                  tc.raw = [];
                  r.rcnt = 0;
                  tc.state = tc.MIN_MARK;
               }
   		   }
   		   
   		   if (tc.state != tc.ACQ_PHASE && tc.state != tc.ACQ_SYNC) {
   		      if (r.wait <= 0) {
                  //if (r.dat0 > 3) r.dat0 = 1;
                  var b = (r.dat0 >= 2)? 1:0;      // only decodes data bit 1
                  tc.raw[r.rcnt] = b;
                  tc_dmsg(b);
                  if ([0,2,7,10,15,17,23,24,32,37,40,46,52].includes(r.rcnt)) tc_dmsg(' ');
                  r.rcnt++;
                  r.wait = 700;
               }
   		   
   		   }
   		   
   		/*
   		   if (tc.state != tc.ACQ_SYNC && r.dat0 == 5) {
   		      tc_dmsg('<br>'); r.dcnt = 0;
   		   }
   		*/
   		   
   		   r.prev_zero_width = r.zero_width;
   		}

   		if (r.data) r.one_width = 0; else r.zero_width = 0;
   	}
   }

   if (r.data) r.one_width++; else r.zero_width++;

   if (r.rcnt == 60) {
      rus_ampl_decode(tc.raw);   // for the minute just reached
      rus_legend();
      tc.raw = [];
      r.rcnt = 0;
      r.sec = -1;
   }

   r.msec += 10;

   if (r.msec == 1000) {
      r.sec++;
      r.msec = 0;
   }

   tc.data = r.data;
}

function rus_focus()
{
}


function rus_blur()
{
   var el;
	el = w3_el('id-tc-bits');
	if (el) el.innerHTML = '';
	el = w3_el('id-tc-rus');
	if (el) el.innerHTML = '';
}


function rus_init()
{
   w3_el('id-tc-addon').innerHTML += w3_div('id-tc-bits') + w3_div('id-tc-rus');
}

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
