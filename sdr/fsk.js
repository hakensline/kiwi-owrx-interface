// Décodeur FSK (RTTY, NAVTEX, SITOR-B) repris de l'extension FSK du KiwiSDR (github.com/jks-prv/Beagle_SDR_GPS),
// lui-même basé sur JNX de Paul Lutus. Licence : GNU GPL v2 ou ultérieure (voir les en-têtes ci-dessous).
// Fichiers d'origine : BiQuadraticFilter.js, CCIR476.js, FSK_async.js, JNX.js — non modifiés.


// ===== BiQuadraticFilter.js =====
/***************************************************************************
 *   Copyright (C) 2011 by Paul Lutus                                      *
 *   lutusp@arachnoid.com                                                  *
 *                                                                         *
 *   This program is free software; you can redistribute it and/or modify  *
 *   it under the terms of the GNU General Public License as published by  *
 *   the Free Software Foundation; either version 2 of the License, or     *
 *   (at your option) any later version.                                   *
 *                                                                         *
 *   This program is distributed in the hope that it will be useful,       *
 *   but WITHOUT ANY WARRANTY; without even the implied warranty of        *
 *   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the         *
 *   GNU General Public License for more details.                          *
 *                                                                         *
 *   You should have received a copy of the GNU General Public License     *
 *   along with this program; if not, write to the                         *
 *   Free Software Foundation, Inc.,                                       *
 *   59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.             *
 ***************************************************************************/

/**
 *
 * @author lutusp
 */
// http://en.wikipedia.org/wiki/Digital_biquad_filter

function BiQuadraticFilter(type, center_freq, sample_rate, Q, gainDB) {
    var t = this;

    t.Type_e = { BANDPASS:0, LOWPASS:1, HIGHPASS:2, NOTCH:3, PEAK:4, LOWSHELF:5, HIGHSHELF:6 };
    t.type = t.Type_e.BANDPASS;

    t.a0 = t.a1 = t.a2 = t.b0 = t.b1 = t.b2 = 0;
    t.x1 = t.x2 = t.y = t.y1 = t.y2 = 0;
    t.gain_abs = 0;
    t.center_freq = t.sample_rate = t.Q = t.gainDB = 0;

    if (type != undefined)
        t.configure(type, center_freq, sample_rate, Q, gainDB);
}

    BiQuadraticFilter.prototype.reset = function() {
        var t = this;
        t.x1 = t.x2 = t.y1 = t.y2 = 0;
    }

    BiQuadraticFilter.prototype.frequency = function() {
        return this.center_freq;
    }

    BiQuadraticFilter.prototype.configure = function(type, center_freq, sample_rate, Q, gainDB) {
        var t = this;
        t.reset();
        Q = (Q == 0) ? 1e-9 : Q;
        t.type = type;
        t.sample_rate = sample_rate;
        t.Q = Q;
        t.gainDB = (gainDB != undefined)? gainDB:0;
        t.reconfigure(center_freq);
    }

    // allow parameter change while running
    BiQuadraticFilter.prototype.reconfigure = function(cf) {
        var t = this;
        t.center_freq = cf;
        // only used for peaking and shelving filters
        t.gain_abs = Math.pow(10, t.gainDB / 40);
        var omega = 2 * Math.PI * cf / t.sample_rate;
        var sn = Math.sin(omega);
        var cs = Math.cos(omega);
        var alpha = sn / (2 * t.Q);
        var beta = Math.sqrt(t.gain_abs + t.gain_abs);
        switch (t.type) {
            case t.Type_e.BANDPASS:
                t.b0 = alpha;
                t.b1 = 0;
                t.b2 = -alpha;
                t.a0 = 1 + alpha;
                t.a1 = -2 * cs;
                t.a2 = 1 - alpha;
                break;
            case t.Type_e.LOWPASS:
                t.b0 = (1 - cs) / 2;
                t.b1 = 1 - cs;
                t.b2 = (1 - cs) / 2;
                t.a0 = 1 + alpha;
                t.a1 = -2 * cs;
                t.a2 = 1 - alpha;
                break;
            case t.Type_e.HIGHPASS:
                t.b0 = (1 + cs) / 2;
                t.b1 = -(1 + cs);
                t.b2 = (1 + cs) / 2;
                t.a0 = 1 + alpha;
                t.a1 = -2 * cs;
                t.a2 = 1 - alpha;
                break;
            case t.Type_e.NOTCH:
                t.b0 = 1;
                t.b1 = -2 * cs;
                t.b2 = 1;
                t.a0 = 1 + alpha;
                t.a1 = -2 * cs;
                t.a2 = 1 - alpha;
                break;
            case t.Type_e.PEAK:
                t.b0 = 1 + (alpha * t.gain_abs);
                t.b1 = -2 * cs;
                t.b2 = 1 - (alpha * t.gain_abs);
                t.a0 = 1 + (alpha / t.gain_abs);
                t.a1 = -2 * cs;
                t.a2 = 1 - (alpha / t.gain_abs);
                break;
            case t.Type_e.LOWSHELF:
                t.b0 = t.gain_abs * ((t.gain_abs + 1) - (t.gain_abs - 1) * cs + beta * sn);
                t.b1 = 2 * t.gain_abs * ((t.gain_abs - 1) - (t.gain_abs + 1) * cs);
                t.b2 = t.gain_abs * ((t.gain_abs + 1) - (t.gain_abs - 1) * cs - beta * sn);
                t.a0 = (t.gain_abs + 1) + (t.gain_abs - 1) * cs + beta * sn;
                t.a1 = -2 * ((t.gain_abs - 1) + (t.gain_abs + 1) * cs);
                t.a2 = (t.gain_abs + 1) + (t.gain_abs - 1) * cs - beta * sn;
                break;
            case t.Type_e.HIGHSHELF:
                t.b0 = t.gain_abs * ((t.gain_abs + 1) + (t.gain_abs - 1) * cs + beta * sn);
                t.b1 = -2 * t.gain_abs * ((t.gain_abs - 1) + (t.gain_abs + 1) * cs);
                t.b2 = t.gain_abs * ((t.gain_abs + 1) + (t.gain_abs - 1) * cs - beta * sn);
                t.a0 = (t.gain_abs + 1) - (t.gain_abs - 1) * cs + beta * sn;
                t.a1 = 2 * ((t.gain_abs - 1) - (t.gain_abs + 1) * cs);
                t.a2 = (t.gain_abs + 1) - (t.gain_abs - 1) * cs - beta * sn;
                break;
        }
        // prescale filter constants
        t.b0 /= t.a0;
        t.b1 /= t.a0;
        t.b2 /= t.a0;
        t.a1 /= t.a0;
        t.a2 /= t.a0;
    }

    // provide a static amplitude result for testing
    BiQuadraticFilter.prototype.result = function(f) {
        var t = this;
        var phi = Math.pow((Math.sin(2.0 * Math.PI * f / (2.0 * t.sample_rate))), 2.0);
        return (Math.pow(t.b0 + t.b1 + t.b2, 2.0) - 4.0 * (t.b0 * t.b1 + 4.0 * t.b0 * t.b2 + t.b1 * t.b2) * phi + 16.0 * t.b0 * t.b2 * phi * phi) / (Math.pow(1.0 + t.a1 + t.a2, 2.0) - 4.0 * (t.a1 + 4.0 * t.a2 + t.a1 * t.a2) * phi + 16.0 * t.a2 * phi * phi);
    }

    // provide a static decibel result for testing
    BiQuadraticFilter.prototype.log_result = function(f) {
        var r;
        try {
            r = 10 * Math.log10(this.result(f));
        } catch (e) {
            r = -100;
        }
        if(!isFinite(r) || isNaN(r)) {
            r = -100;
        }
        return r;
    }

   // return the constant set for this filter
    BiQuadraticFilter.prototype.constants = function() {
      var t = this;
      return new [ t.b0, t.b1, t.b2, t.a1, t.a2 ];
   }

   // perform one filtering step
    BiQuadraticFilter.prototype.filter = function(x) {
      var t = this;
      var y = t.b0 * x + t.b1 * t.x1 + t.b2 * t.x2 - t.a1 * t.y1 - t.a2 * t.y2;
      t.x2 = t.x1;
      t.x1 = x;
      t.y2 = t.y1;
      t.y1 = y;
      return (y);
   }

// ===== CCIR476.js =====
/***************************************************************************
 *   Copyright (C) 2011 by Paul Lutus                                      *
 *   lutusp@arachnoid.com                                                  *
 *                                                                         *
 *   This program is free software; you can redistribute it and/or modify  *
 *   it under the terms of the GNU General Public License as published by  *
 *   the Free Software Foundation; either version 2 of the License, or     *
 *   (at your option) any later version.                                   *
 *                                                                         *
 *   This program is distributed in the hope that it will be useful,       *
 *   but WITHOUT ANY WARRANTY; without even the implied warranty of        *
 *   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the         *
 *   GNU General Public License for more details.                          *
 *                                                                         *
 *   You should have received a copy of the GNU General Public License     *
 *   along with this program; if not, write to the                         *
 *   Free Software Foundation, Inc.,                                       *
 *   59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.             *
 ***************************************************************************/

/**
 *
 * @author lutusp
 */

function CCIR476() {
   var t = this;
   t.start_bit = 1;

   console.log('FSK encoder: CCIR476');
   t.code_character32 = 0x6a;
   t.LETTERS = 0x5a;
   t.FIGURES = 0x36;
   t.code_alpha = 0x0f;
   t.code_beta = 0x33;
   t.code_char32 = 0x6a;
   t.code_rep = 0x66;
   t.char_bell = 0x07;

   t.valid_codes = [];
   t.code_ltrs = []; t.ltrs_code = [];
   t.code_figs = []; t.figs_code = [];
   t.shift = false;
   t.alpha_phase = false;
   t.strict_mode = false;

   var BEL = '\07';
   var ALF = BET = FGS = LTR = REP = C32 = '_';   // documentation only

   // codes assigned so always 4 mark bits (=1) and 3 space bits (=0) for error detection
   // hence framing name of "4/7"
   t.ltrs = [
    // x0   x1   x2   x3   x4   x5   x6   x7   x8   x9   xa   xb   xc   xd   xe   xf
      '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', ALF,    // 0x
      '_', '_', '_', '_', '_', '_', '_', 'J', '_', '_', '_', 'F', '_', 'C', 'K', '_',    // 1x
      '_', '_', '_', '_', '_', '_', '_', 'W', '_', '_', '_', 'Y', '_', 'P', 'Q', '_',    // 2x
      '_', '_', '_', BET, '_', 'G', FGS, '_', '_', 'M', 'X', '_', 'V', '_', '_', '_',    // 3x
      '_', '_', '_', '_', '_', '_', '_', 'A', '_', '_', '_', 'S', '_', 'I', 'U', '_',    // 4x
      '_', '_', '_', 'D', '_', 'R', 'E', '_', '_', 'N', LTR, '_', ' ', '_', '_', '_',    // 5x
      '_', '_', '_', 'Z', '_', 'L', REP, '_', '_', 'H', C32, '_', '\n', '_', '_', '_',   // 6x
      '_', 'O', 'B', '_', 'T', '_', '_', '_', '\r', '_', '_', '_', '_', '_', '_', '_'    // 7x
   ];

   t.figs = [
    // x0   x1   x2   x3   x4   x5   x6   x7   x8   x9   xa   xb   xc   xd   xe   xf
      '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', '_', ALF,    // 0x
      '_', '_', '_', '_', '_', '_', '_', '\'', '_', '_', '_', '!', '_', ':', '(', '_',   // 1x
      '_', '_', '_', '_', '_', '_', '_', '2', '_', '_', '_', '6', '_', '0', '1', '_',    // 2x
      '_', '_', '_', BET, '_', '&', FGS, '_', '_', '.', '/', '_', ';', '_', '_', '_',    // 3x
      '_', '_', '_', '_', '_', '_', '_', '-', '_', '_', '_', BEL, '_', '8', '7', '_',    // 4x
      '_', '_', '_', '$', '_', '4', '3', '_', '_', ',', LTR, '_', ' ', '_', '_', '_',    // 5x
      '_', '_', '_', '"', '_', ')', REP, '_', '_', '#', C32, '_', '\n', '_', '_', '_',   // 6x
      '_', '9', '?', '_', '5', '_', '_', '_', '\r', '_', '_', '_', '_', '_', '_', '_'    // 7x
   ];

   // tables are small enough we don't bother with a hash map/table
   for (var code = 0; code < 128; code++) {
      if (t.check_bits(code)) {
         t.valid_codes[code] = true;
         var ltrv = t.ltrs[code];
         if (ltrv != '_') {
            t.code_ltrs[code] = ltrv;
            t.ltrs_code[ltrv] = code;
         }
         var figv = t.figs[code];
         if (figv != '_') {
            t.code_figs[code] = figv;
            t.figs_code[figv] = code;
         }
      }
   }  
}

CCIR476.prototype.reset = function() {
   this.shift = false;
}

CCIR476.prototype.get_nbits = function() {
   return 7;
}

CCIR476.prototype.get_msb = function() {
   return 0x40;
}

/*
   CCIR476.prototype.char_to_code = function(ch, ex_shift) {
      ch = String.toUpperCase(ch);
      // default: return -ch
      int code = -ch;
      // avoid unnececessary shifts
      if (ex_shift && figs_code.containsKey(ch)) {
         code = figs_code.get(ch);
      } else if (!ex_shift && ltrs_code.containsKey(ch)) {
         code = ltrs_code.get(ch);
      } else {
         if (figs_code.containsKey(ch)) {
            shift = true;
            code = figs_code.get(ch);
         } else if (ltrs_code.containsKey(ch)) {
            shift = false;
            code = ltrs_code.get(ch);
         }
      }
      return code;
   }
*/

CCIR476.prototype.code_to_char = function(code, shift) {
   var t = this;
   var ch = shift? t.code_figs[code] : t.code_ltrs[code];
   if (ch == undefined)
      ch = -code;    // default: return negated code
   //console.log('code=0x'+ code.toString(16) +' sft='+ TF(shift) +' char='+ ch +'(0x'+ ch.toString(16) +')');
   return ch;
}

CCIR476.prototype.check_bits = function(v) {
   var _v = v;
   var bc = 0;
   while (v != 0) {
      bc++;
      v &= v - 1;
   }
   //console.log('check_bits v=0x'+ _v.toString(16) +' bc='+ bc +' '+ (bc == 4));
   return bc == 4;
}

// two phases: alpha and rep
// marked during sync by code_alpha and code_rep
// then for data: rep phase character is sent first,
// then, three chars later, same char is sent in alpha phase
CCIR476.prototype.process_char = function(code, fixed_start, cb) {
   var t = this;
   var success = t.check_bits(code);
   var tally = 0;
   var chr = -1;

   // force phasing with the two phasing characters
   if (code == t.code_rep) {
      t.alpha_phase = false;
   } else if (code == t.code_alpha) {
      t.alpha_phase = true;
   }

   if (!t.alpha_phase) {
      t.c1 = t.c2;
      t.c2 = t.c3;
      t.c3 = code;
   } else { // alpha channel
      if (t.strict_mode) {
         if (success && t.c1 == code) {
            chr = code;
         }
      } else {
         if (success) {
            chr = code;
         } else if (t.check_bits(t.c1)) {
            chr = t.c1;
            //console.log('FEC replacement: 0x'+ code.toString(16) +' -> 0x'+ t.c1.toString(16));
         }
      }
      if (chr == -1) {
         tally = -1;
         //console.log('fail all options: 0x'+ code.toString(16) +' -> 0x'+ t.c1.toString(16));
      } else {
         tally = 1;

         switch (chr) {
            case t.code_rep:
               break;
            case t.code_alpha:
               break;
            case t.code_beta:
               break;
            case t.code_char32:
               break;
            case t.LETTERS:
               t.shift = false;
               break;
            case t.FIGURES:
               t.shift = true;
               break;
            default:
               chr = t.code_to_char(chr, t.shift);
               if (chr < 0) {
                  console.log('missed this code: 0x'+ Math.abs(chr).toString(16));
               } else {
                  cb(chr.toString());
               }
               break;
         } // switch

      }
      //parent.debug_p(String.format("compare: %x = %x, %s", code, t.c1, (code == t.c1) ? "YES" : "NO"));
   } // alpha channel

   // alpha/rep phasing
   t.alpha_phase = !t.alpha_phase;
   return { success:success, tally:tally };
}

// ===== FSK_async.js =====
/***************************************************************************
 *   Copyright (C) 2011 by Paul Lutus                                      *
 *   lutusp@arachnoid.com                                                  *
 *                                                                         *
 *   This program is free software; you can redistribute it and/or modify  *
 *   it under the terms of the GNU General Public License as published by  *
 *   the Free Software Foundation; either version 2 of the License, or     *
 *   (at your option) any later version.                                   *
 *                                                                         *
 *   This program is distributed in the hope that it will be useful,       *
 *   but WITHOUT ANY WARRANTY; without even the implied warranty of        *
 *   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the         *
 *   GNU General Public License for more details.                          *
 *                                                                         *
 *   You should have received a copy of the GNU General Public License     *
 *   along with this program; if not, write to the                         *
 *   Free Software Foundation, Inc.,                                       *
 *   59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.             *
 ***************************************************************************/

/**
 *
 * @author lutusp
 */

function FSK_async(framing, encoding) {
   var t = this;
   t.framing = framing;
   t.start_bit = 1;     // there is always one start bit in asymc comm
   t.data_bits = +framing.substr(0,1);
   t.stop_variable = 0;
   t.raw = 0;

   // processing for 4/7(CCIR476) and 7/3(DSC) doesn't appear here because they don't call FSK_async()
   
   if (framing.endsWith('0V')) {
      t.stop_bits = 0;
      t.stop_variable = 1;
   } else
   if (framing.endsWith('1V')) {
      t.stop_bits = 1;
      t.stop_variable = 1;
   } else
   if (framing.endsWith('1.5')) {
      t.stop_bits = 1.5;
   } else
   if (framing.endsWith('2')) {
      t.stop_bits = 2;
   } else {
      t.stop_bits = 1;
   }

   if (framing.includes('E')) {
      t.parity_bits = 1;
      t.parity_even = 1;
   } else
   if (framing.includes('O')) {
      t.parity_bits = 1;
      t.parity_odd = 1;
   } else
   if (framing.includes('P')) {
      t.parity_bits = 1;
      t.parity_ignore = 1;
   } else {
      t.parity_bits = 0;
   }
   
   if (framing.includes('EFR')) {
      t.EFR = 1;
      if (framing == 'EFR2') t.EFR2 = 1;     // EFR2 prints only "uncommon" telegrams
      if (t.EFR2)
         fsk_output_char('EFR2 mode displays only uncommon telegrams\n');
      t.ERF2_test = 0;
      t.EFR_hdr_found = 0;
      t.EFR_ch = [];
      t.data_bits = 8;
      t.parity_bits = 1;
      t.parity_ignore = 1;
      t.stop_bits = 1;
      t.stop_variable = 1;    // to handle idle mark carrier
   } else {
      t.EFR = 0;
      t.EFR2 = 0;
   }

   if (framing == 'CHU') {
      t.CHU = 1;
      t.CHU_ch = [];
      t.CHU_cn = [];
      t.data_bits = 8;
      t.parity_bits = 0;
      t.stop_bits = 2;
      t.raw = 1;
   }
   
   t.nbits = t.start_bit + t.data_bits + t.parity_bits + t.stop_bits;
   if (t.stop_bits == 1.5) t.nbits *= 2;
   t.msb = 1 << (t.nbits - 1);
   t.data_msb = 1 << (t.data_bits - 1);
   console.log('FSK encoder: FSK_async start_bit='+ t.start_bit +' data_bits='+ t.data_bits +' parity_bits='+ t.parity_bits +' stop_bits='+ t.stop_bits +' nbits='+ t.nbits +' data_msb=0x'+ t.data_msb.toString(16) +' msb=0x'+ t.msb.toString(16) +' enc='+ encoding);
   t.ITA2 = t.ASCII = 0;
   
   switch (encoding) {
   
   case 'ITA2':
   default:
      t.ITA2 = 1;
      t.LETTERS = 0x1f;
      t.FIGURES = 0x1b;
      break;

   case 'ASCII':
      t.ASCII = 1;
      t.LETTERS = -1;
      t.FIGURES = -1;
      break;
   }

   t.last_code = 0;
   t.code_ltrs = []; t.ltrs_code = [];
   t.code_figs = []; t.figs_code = [];
   t.shift = false;

   var NUL = '\00';
   var QUO = '\'';
   var LF = '\n';
   var CR = '\r';
   var BEL = '\07';
   var FGS = LTR = '_';   // documentation only

   // see:
   // https://en.wikipedia.org/wiki/Baudot_code
   // http://www.quadibloc.com/crypto/tele03.htm
   // this is the US-TTY version: BEL $ # ' " and ; differ from standard ITA2
   t.ltrs = [
    // x0   x1   x2   x3   x4   x5   x6   x7   x8   x9   xa   xb   xc   xd   xe   xf
      NUL, 'E',  LF, 'A', ' ', 'S', 'I', 'U',  CR, 'D', 'R', 'J', 'N', 'F', 'C', 'K',   // 0x
      'T', 'Z', 'L', 'W', 'H', 'Y', 'P', 'Q', 'O', 'B', 'G', FGS, 'M', 'X', 'V', LTR    // 1x
   ];
   
   t.figs = [
    // x0   x1   x2   x3   x4   x5   x6   x7   x8   x9   xa   xb   xc   xd   xe   xf
      NUL, '3',  LF, '-', ' ', BEL, '8', '7',  CR, '$', '4', QUO, ',', '!', ':', '(',   // 0x
      '5', '"', ')', '2', '#', '6', '0', '1', '9', '?', '&', FGS, '.', '/', ';', LTR    // 1x
   ];

   // tables are small enough we don't bother with a hash map/table
   for (var code = 0; code < 32; code++) {
      var ltrv = t.ltrs[code];
      if (ltrv != '_') {
         t.code_ltrs[code] = ltrv;
         t.ltrs_code[ltrv] = code;
      }
      var figv = t.figs[code];
      if (figv != '_') {
         t.code_figs[code] = figv;
         t.figs_code[figv] = code;
      }
   }
}

FSK_async.prototype.reset = function() {
   this.shift = false;
}

FSK_async.prototype.get_nbits = function() {
   return this.nbits;
}

FSK_async.prototype.get_msb = function() {
   return this.msb;
}

FSK_async.prototype.code_to_char = function(code, shift, fixed_start) {
   var t = this;
   var s;
   
   if (t.ITA2) {
      s = shift? t.code_figs[code] : t.code_ltrs[code];
      if (s == undefined)
         s = -code;   // default: return negated code
      //console.log('ITA2 code=0x'+ code.toString(16) +' shift='+ TF(shift) +' char=['+ s +']');
   } else {
      if (t.EFR) {
         s = '';
         var c;
         if (t.EFR_hdr_found == 0) {
            t.EFR_ch.push(code);
            if (t.EFR_ch.length > 4) t.EFR_ch.shift();
            c = t.EFR_ch;
            if (c[0] == 0x68 && c[1] == c[2] && c[3] == 0x68) t.EFR_hdr_found = 1;
         } else {
            t.EFR_ch.push(code);
            c = t.EFR_ch;
            var ulen = c[1];
            var len = ulen + (4+2);
            if (c.length == len) {
               //console.log('DECISION len='+ len +' eom='+ c[len-1].toHex(2));
               if (c[len-1] == 0x16) {
                  var time_telegram = (ulen == 0xa && (c[4] & 0xf) == 0x7 && c[5] == 0 && c[6] == 0 && (c[13] & 0x7f) != 0x7f);
                  if (time_telegram) {
                     if (!t.EFR2) {
                        var ss = (c[8] >> 2).leadingZeros(2);
                        var mm = (c[9] & 0x3f).leadingZeros(2);
                        var hh = (c[10] & 0x1f).leadingZeros(2);
                        var dst = c[10] & 0x80;
                        var dd = c[11] & 0x1f;
                        var dy = c[11] >> 5;       // monday = 1, sunday = 7
                        var mo = c[12] & 0x0f;     // january = 1
                        var yy = c[13] & 0x7f;
                        s = hh +':'+ mm +':'+ ss + (dst? ' DST ':' ST ') + ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'] [dy-1] +' '+
                           dd +' '+ ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] [mo-1] +' 20'+ yy;
                        if (0) {
                           s += ' | ';
                           for (var i = 4; i < c.length-2; i++) {
                              s += c[i].toHex(-2) +' ';
                           }
                        }
                        s += '\n';
                     }
                  } else {
                     var common_telegram = (ulen == 0x13 && (c[4] & 0xf) == 0 && c[5] == 0x20);
                     if (!t.EFR2 || (!common_telegram || t.ERF2_test)) {
                        if (t.EFR2) {
                           var d = new Date();
                           s = d.toUTCString().substr(5,20) +' ';
                           t.ERF2_test = 0;
                        }
                        if (0) {
                           for (var i = 0; i < 4; i++) {
                              s += c[i].toHex(-2) +' ';
                           }
                        } else {
                           s += 'len='+ ulen.toHex(-2) +' ';
                        }
                        s += 'C='+ c[4].toHex(-2) +' ';
                        s += 'A='+ c[5].toHex(-2) +' ';
                        s += 'CI='+ c[6].toHex(-2) +' [';
                        for (var i = 7; i < c.length-2; i++) {
                           s += c[i].toHex(-2) + ((i == c.length-3)? '] ':' ');
                        }
                        s += 'ck='+ c[c.length-2].toHex(-2) +' ';
                        //s += c[c.length-1].toHex(-2) +' ';
                        s += '|';
                        for (var i = 7; i < c.length-2; i++) {
                           s = s + ((c[i] >= 0x20 && c[i] < 0x7f)? String.fromCharCode(c[i]) : '.');
                        }
                        s += '|\n';
                     }
                  }
               }
               t.EFR_ch = [];
               t.EFR_hdr_found = 0;
            }
         }
      } else

      if (t.CHU) {
         s = '';
         if (fixed_start) {
            t.CHU_ch = [];
            t.CHU_cn = [];
         }
         
         code = (((code & 0xf) << 4) & 0xf0) | (((code & 0xf0) >>> 4) & 0xf);    // swap nybbles
         t.CHU_ch.push(code);
         t.CHU_cn.push(code ^ 0xff);
         
         var dump = function(a) {
            var s = [];
            a.forEach(function(el, i) {
               s[i] = el.toHex(-2);
            });
            return s.join('_');
         };

         // see: nrc.canada.ca/en/certifications-evaluations-standards/canadas-official-time/chu-broadcast-codes
         if (t.CHU_ch.length == 10) {     // 5 data bytes, repeated twice
            //console.log('CHU '+ dump(t.CHU_ch));
            var c = t.CHU_ch;
            var f1 = c[0] & 0xf0, f2 = c[5] & 0xf0, s1 = c[4] & 0xf0, s2 = c[9] & 0xf0;

            // format "A", seconds 32-39: 6d dd hh mm ss  (first s in ss will always be 3)
            if (f1 == 0x60 && s1 == 0x30 && f2 == 0x60 && s2 == 0x30 &&
               c[0] == c[5] && c[1] == c[6] && c[2] == c[7] && c[3] == c[8] && c[4] == c[9]) {
               var d = new Date();
               s = 'CHU '+ c[2].toHex(-2) +':'+ c[3].toHex(-2) +':'+ c[4].toHex(-2) +' UTC (browser '+ d.toUTCString().substr(17,8) +')\n';
            } else {
               // format "B", second 31: xz yy yy tt aa (second repeat bytes all inverted)
               var cn = t.CHU_cn;
               if (c[0] == cn[5] && c[1] == cn[6] && c[2] == cn[7] && c[3] == cn[8] && c[4] == cn[9]) {
                  var yyyy = c[1].toHex(-2) + c[2].toHex(-2);
                  var tai_utc = c[3].toHex(-1);
                  var dst = c[4].toHex(-1);
                  s = 'CHU year='+ yyyy +' DST='+ dst +' TAI-UTC='+ tai_utc +'\n';
               }
            }
         }
      } else {

         // ASCII
         if (
            (code >= 0x00 && code <= 0x09) ||
            (code >= 0x0b && code <= 0x0c) ||
            (code >= 0x0e && code <= 0x1f) ||
            (code >= 0x7f)) {
               s = -1;     // ASCII non-printing
         } else {
            s = String.fromCharCode(code);
         }
      }

      //console.log('ASCII code=0x'+ code.toString(16) +' char=['+ s +']');
   }

   return s;
}

FSK_async.prototype.get_code = function() {
   return this.last_code;
}

FSK_async.prototype.check_bits = function(v) {
   var t = this;
   
   switch (t.stop_bits) {
   
   // N1.5 
   // ttt d4 d3 d2 d1 d0 ss (1.5 stop bits, 15 bits total, 0x7fff)
   case 1.5:
      //console.log('FSK_async nstop=1.5 check_bits=0x'+ v.toString(16));
      if ((v & 3) != 0) return false;  // 1 start bit = 00
      v >>= 2;
      t.last_code = 0;
      for (var i = 0; i < t.data_bits; i++) {
         var d = v & 3;
         if (d != 0 && d != 3) return false;    // data half-bits not the same
         t.last_code = (t.last_code >> 1) | (d? t.data_msb : 0);
         v >>= 2;
      }
      if ((v & 7) != 7) return false;  // 1.5 stop bits = 111
      v >>= 3;
      if (v != 0) return false;  // too many bits given
      break;
   
   // N0, N1, N2
   default:
      //console.log('FSK_async nstop='+ t.stop_bits +' check_bits=0x'+ v.toString(16));
      if (!t.raw && (v & 1) != 0) return false;  // 1 start bit = 0
      v >>= 1;
      t.last_code = 0;
      for (var i = 0; i < t.data_bits; i++) {
         t.last_code = (t.last_code >> 1) | ((v & 1)? t.data_msb : 0);
         v >>= 1;
      }
      if (t.parity_bits == 1) {
         v >>= 1;
      }
      if (t.stop_bits == 2) {
         if (!t.raw && (v & 3) != 3) return false;  // 2 stop bits = 11
         v >>= 2;
      } else
      if (t.stop_bits == 1) {
         if (!t.raw && (v & 1) != 1) return false;  // 1 stop bit = 1
         v >>= 1;
      }
      if (!t.raw && v != 0) return false;  // too many bits given
      break;
   }
   
   return true;
}

FSK_async.prototype.process_char = function(code, fixed_start, cb) {
   var t = this;
   var success = t.check_bits(code);
   var tally = 0;

   if (!success) {
      tally = -1;
      //console.log('fail all options: 0x'+ code.toString(16) +' -> 0x'+ t.c1.toString(16));
   } else {
      tally = 1;

      if (t.ITA2) {
         switch (t.last_code) {
            case t.LETTERS:
               t.shift = false;
               break;
               
            case t.FIGURES:
               t.shift = true;
               break;
               
            default:
               var chr = t.code_to_char(t.last_code, t.shift);
               //console.log('FSK_async code=0x'+ t.last_code.toString(16) +' sft='+ t.shift +' chr=0x'+ Math.abs(chr).toString(16) +' ['+ chr +']');
               if (chr < 0) {
                  console.log('FSK_async missed this code: 0x'+ Math.abs(chr).toString(16));
               } else {
                  cb(chr);
               }
               break;
         }
      } else {
         cb(t.code_to_char(t.last_code, false, fixed_start));
      }
   }

   return { success:success, tally:tally };
}

// ===== JNX.js =====
/***************************************************************************
 *   Copyright (C) 2011 by Paul Lutus                                      *
 *   lutusp@arachnoid.com                                                  *
 *                                                                         *
 *   This program is free software; you can redistribute it and/or modify  *
 *   it under the terms of the GNU General Public License as published by  *
 *   the Free Software Foundation; either version 2 of the License, or     *
 *   (at your option) any later version.                                   *
 *                                                                         *
 *   This program is distributed in the hope that it will be useful,       *
 *   but WITHOUT ANY WARRANTY; without even the implied warranty of        *
 *   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the         *
 *   GNU General Public License for more details.                          *
 *                                                                         *
 *   You should have received a copy of the GNU General Public License     *
 *   along with this program; if not, write to the                         *
 *   Free Software Foundation, Inc.,                                       *
 *   59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.             *
 ***************************************************************************/

/**
 *
 * @author lutusp
 */

function JNX()
{
   var t = this;
   t.init = true;
   
   t.State_e = { NOSIGNAL:0, SYNC1:1, SYNC2:2, READ_DATA:3, FIXED_LENGTH:4 };
   t.states = [ 'NOSIGNAL', 'SYNC1', 'SYNC2', 'READ_DATA', 'FIXED_LENGTH' ];
   t.state = t.State_e.NOSIGNAL;
   
   // "front porch" mode -- look for run of "mark" bits followed by the start bit
   // used by CHU
   t.fp_OFF = 0;
   t.fp_WAIT = 1;
   t.fp_WAIT2 = 2;
   t.fp_START = 3;
   t.fp_PASS = 4;
   t.fp_SYNC = 5;
   t.fp_SYNC_START = 6;
   
   // constants
   t.invsqr2 = 1.0 / Math.sqrt(2);
   
   // persistent
   t.audio_average = 0;
   t.signal_accumulator = 0;
   t.bit_duration = 0;
   t.succeed_tally = t.fail_tally = 0;
   
   // no init
   t.bit_count = t.code_bits = t.code_word = t.idle_word = 0;
   t.error_count = t.valid_count = 0;
   
   // init
   t.inverted = 0;
   
   // objects
   t.biquad_mark = new BiQuadraticFilter();
   t.biquad_space = new BiQuadraticFilter();
   t.biquad_lowpass = new BiQuadraticFilter();
}

JNX.prototype.setup_values = function(sample_rate, center_frequency_f, shift_Hz, baud_rate, framing, inverted, encoding, show_raw, show_errs) {
   var t = this;
   t.sample_rate = sample_rate;
   t.center_frequency_f = (center_frequency_f == undefined)? 500.0 : center_frequency_f;

   t.baud_rate = (baud_rate == undefined)? 100 : baud_rate;
   t.shift_Hz = (shift_Hz == undefined)? 850 : shift_Hz;
   t.deviation_f = t.shift_Hz / 2.0;

   t.lowpass_filter_f = 140.0;

   t.audio_average_tc = 1000.0 / sample_rate;
   t.audio_minimum = 256;

   // this value must never be zero
   t.baud_rate = (t.baud_rate < 10) ? 10 : t.baud_rate;
   t.bit_duration_seconds = 1.0 / t.baud_rate;
   t.bit_sample_count = Math.floor(t.sample_rate * t.bit_duration_seconds + 0.5);
   if (t.trace) console.log('JNX bit_sample_count='+ t.bit_sample_count +' sr+bds='+ (t.sample_rate * t.bit_duration_seconds));
   t.half_bit_sample_count = t.bit_sample_count / 2;
   
   t.framing = framing;
   t.stop_variable = (framing.endsWith('V') || framing.includes('EFR'))? 1:0;
   
   if (framing == 'CHU') {
      t.fp = t.fp_WAIT;
      t.fp_mark_bits = 32;
      t.fp_pass_bits = 11 * 10;
   } else
   if (encoding == 'DSC' || encoding == 'Selcall') {
      t.fp = t.fp_SYNC;
   } else
      t.fp = t.fp_OFF;
   
   if (0 && dbgUs && framing == 'CHU') {
      //t.trace = 1;
      //t.dbg = 1;
      t.chu_dbg = 1;
   }
   
   if (0 && dbgUs && framing == 'DSC') {
      t.trace = 1;
      t.dbg = 1;
   }
   
   t.inverted = inverted;
   t.show_raw = show_raw;
   t.show_errs = show_errs;

   switch(encoding) {
   
      case 'ITA2':
      case 'ASCII':
      default:
         t.encoding = new FSK_async(framing, encoding);
         break;
   
      case 'CCIR476':
         t.encoding = new CCIR476();
         break;
   
      case 'DSC':
         t.encoding = new DSC(t.init, t.output_char_cb);
         t.init = false;
         break;
   
      case 'Selcall':
         t.encoding = new Selcall(t.init, t.output_char_cb);
         t.init = false;
         break;
   
   }

   t.msb = t.encoding.get_msb();
   t.nbits = t.encoding.get_nbits();

   t.pulse_edge_event = false;
   t.error_count = 0;
   t.valid_count = 0;
   t.bbuffer = [];
   t.out_buffer = [];
   t.sbuffer = [];
   t.sample_count = 0;
   t.next_event_count = 0;
   t.averaged_mark_state = 0;

   t.zero_crossing_samples = 16;
   t.zero_crossings_divisor = 4;
   t.zero_crossing_count = 0;
   t.zero_crossings = [];

   t.sync_delta = 0;
   t.update_filters();
   t.state = t.State_e.NOSIGNAL;
}
   
JNX.prototype.set_baud_error_cb = function(func) {
   this.baud_error_cb = func;
}

JNX.prototype.set_scope_cb = function(func) {
   this.scope_cb = func;
}

JNX.prototype.set_output_char_cb = function(func) {
   this.output_char_cb = func;
}

JNX.prototype.set_output_bit_cb = function(func) {
   this.output_bit_cb = func;
}

JNX.prototype.get_encoding_obj = function(func) {
   return this.encoding;
}

JNX.prototype.update_filters = function() {
   this.set_filter_values();
   this.configure_filters();
}

JNX.prototype.set_filter_values = function() {
   var t = this;
   // carefully manage the parameters WRT the center frequency

   // Q must change with frequency
   t.mark_space_filter_q = 6 * t.center_frequency_f / 1000.0;

   // try to maintain a zero mixer output
   // at the carrier frequency
   var _qv = t.center_frequency_f + (4.0 * 1000 / t.center_frequency_f);
   t.mark_f = _qv + t.deviation_f;
   t.space_f = _qv - t.deviation_f;
}

JNX.prototype.configure_filters = function() {
   var t = this;
   t.biquad_mark.configure(t.biquad_mark.Type_e.BANDPASS, t.mark_f, t.sample_rate, t.mark_space_filter_q);
   t.biquad_space.configure(t.biquad_space.Type_e.BANDPASS, t.space_f, t.sample_rate, t.mark_space_filter_q);
   t.biquad_lowpass.configure(t.biquad_lowpass.Type_e.LOWPASS, t.lowpass_filter_f, t.sample_rate, t.invsqr2);
}

JNX.prototype.set_state = function(s) {
   var t = this;
   if (s != t.state) {
      t.state = s;
      if (t.trace) console.log("New state: " + t.states[t.state]);
   }
}

JNX.prototype.process_data = function(samps, nsamps) {
   var t = this;
   var _mark_level, _space_level, _mark_abs, _space_abs;
   
   for (var i = 0; i < nsamps; i++) {
      var dv = samps[i];

      // separate mark and space by narrow filtering
      _mark_level = t.biquad_mark.filter(dv);
      _space_level = t.biquad_space.filter(dv);
      
      _mark_abs = Math.abs(_mark_level);
      _space_abs = Math.abs(_space_level);
      
      t.audio_average += (Math.max(_mark_abs, _space_abs) - t.audio_average) * t.audio_average_tc;
      
      t.audio_average = Math.max(.1, t.audio_average);
      
      // produce difference of absolutes of mark and space
      var _diffabs = (_mark_abs - _space_abs);
      
      _diffabs /= t.audio_average;
      
      dv /= t.audio_average;
      
      _mark_level /= t.audio_average;
      _space_level /= t.audio_average;
      
      // now low-pass the resulting difference
      var _logic_level = t.biquad_lowpass.filter(_diffabs);

      ////////
      
      var _mark_state = (_logic_level > 0);
      t.signal_accumulator += (_mark_state) ? 1 : -1;
      t.bit_duration++;

      // adjust signal synchronization over time
      // by detecting zero crossings

      if (t.zero_crossings != null) {
         if (_mark_state != t.old_mark_state) {
            // a valid bit duration must be longer than bit duration / 2
            if ((t.bit_duration % t.bit_sample_count) > t.half_bit_sample_count) {
               // create a relative index for this zero crossing
               var _index = Math.floor((t.sample_count - t.next_event_count + t.bit_sample_count * 8) % t.bit_sample_count);
               t.zero_crossings[_index / t.zero_crossings_divisor]++;
            }
            t.bit_duration = 0;
         }
         t.old_mark_state = _mark_state;
          
         if (t.sample_count % t.bit_sample_count == 0) {
            t.zero_crossing_count++;
            if (t.zero_crossing_count >= t.zero_crossing_samples) {
               var _best = 0;
               var _index = 0;
               var _q;
               // locate max zero crossing
               for (var j = 0; j < t.zero_crossings.length; j++) {
                  _q = t.zero_crossings[j];
                  t.zero_crossings[j] = 0;
                  if (_q > _best) {
                     _best = _q;
                     _index = j;
                  }
               }
               if (_best > 0) { // if there is a basis for choosing
                      // create a signed correction value
                      _index *= t.zero_crossings_divisor;
                      _index = ((_index + t.half_bit_sample_count) % t.bit_sample_count) - t.half_bit_sample_count;
                      //parent.p("error index: " + _index);
                      // limit loop gain
                      _index /= 8.0;
                      // sync_delta is a temporary value that is
                      // used once, then reset to zero
                      t.sync_delta = _index;
                      //t.sync_delta = 0;
                      // baud_error is persistent -- used by baud error label
                      t.baud_error = _index;
                      t.baud_error_cb(t.baud_error);
               }
               t.zero_crossing_count = 0;
            }
         }
      }

      // flag the center of signal pulses
      t.pulse_edge_event = (t.sample_count >= t.next_event_count);
      if (t.pulse_edge_event) {
         t.averaged_mark_state = (t.signal_accumulator > 0) ^ t.inverted;
         //console.log('sa='+ t.signal_accumulator +' ams='+ t.averaged_mark_state);
         t.signal_accumulator = 0;
         // set new timeout value, include zero crossing correction
         t.next_event_count = t.sample_count + t.bit_sample_count + Math.floor(t.sync_delta + 0.5);
         t.sync_delta = 0;
      }
      
      if (t.scope_cb) t.scope_cb(_logic_level, t.pulse_edge_event? 1:0, t.averaged_mark_state? 1:0);

      if (t.output_bit_cb && t.pulse_edge_event)
         t.output_bit_cb(t.averaged_mark_state? 1:0);

      if (t.audio_average < t.audio_minimum && t.state != t.State_e.NOSIGNAL) {
         t.set_state(t.State_e.NOSIGNAL);
      } else
      if (t.state == t.State_e.NOSIGNAL) {
         t.sync_setup = 1;
      }
      
      if (!t.pulse_edge_event) {
         t.sample_count++;
         continue;
      }

      var bit = t.averaged_mark_state? 1:0;

      if (t.fp == t.fp_START || t.fp == t.fp_PASS) {
         if (t.fp == t.fp_START) {
            t.fp = t.fp_PASS;
         }
         t.fp_count++;
         if (t.fp_count > t.fp_pass_bits) {
            t.fp = t.fp_WAIT;
         }
      }

      if (t.fp == t.fp_WAIT || t.fp == t.fp_WAIT2) {
         if (t.fp == t.fp_WAIT) {
            t.fp_count = 0;
            t.fp = t.fp_WAIT2;
            if (t.trace) console.log('fp_WAIT');
         }
         if (t.fp_count >= t.fp_mark_bits && bit == 0) {
            t.fp_count = 0;
            t.sync_setup = 1;
            t.fp = t.fp_START;      // one-time event for others to observe
            if (t.trace) console.log('fp_START');
         } else {
            if (bit == 1) t.fp_count++; else t.fp_count = 0;
            t.sample_count++; continue;   // don't forward any bits while waiting
         }
      }
   
      if (t.chu_dbg) {
         if (t.fp == t.fp_START) {
            t.chu_bn = 0;
            t.chu_cc = 0;
            t.chu_s1 = '';
         }
         
         if (t.chu_bn == 0) {
            t.chu_s = bit +' ';
            t.chu_v = 0;
         }
         if (t.chu_bn >= 1 && t.chu_bn <= 8) { t.chu_s += bit; t.chu_v >>= 1; t.chu_v |= bit? 0x80:0; }
         if (t.chu_bn == 8) t.chu_s += ' ';
         if (t.chu_bn >= 9 && t.chu_bn <= 10) { t.chu_s += bit; t.chu_s1 += bit; }     // stop bits
         if (t.chu_bn == 10) {
            var hv = t.chu_v;
            hv = (((hv & 0xf) << 4) & 0xf0) | (((hv & 0xf0) >>> 4) & 0xf);    // swap nybble
            t.chu_s = t.chu_cc.leadingZeros(2) +': '+ t.chu_s +' '+ hv.toHex(-2) +' ^'+ (hv ^ 0xff).toHex(-2) +' ';
            //console.log(t.chu_s);
            t.chu_s1 += '_'+ hv.toHex(-2) +' ';
            t.chu_bn = 0;

            t.chu_cc++;
            if (t.chu_cc == 5) t.chu_s1 += ' |  ';
            if (t.chu_cc == 10) {
                  t.chu_bn = 11;    // idle the loop until next fp_START
                  t.chu_cc = 0;
                  console.log(t.chu_s1);
                  //console.log('CHU DONE');
            }
         } else
            t.chu_bn++;

         //t.sample_count++; continue;
      }

      if (t.fp == t.fp_SYNC) {
         if (t.encoding.search_sync(bit)) {
            t.sync_setup = 1;
            t.fp = t.fp_SYNC_START;
            t.sample_count++;
            continue;      // wait for next bit
         }
      }
      
      if (t.sync_setup) {
         t.bit_count = 0;
         t.code_bits = 0;
         t.error_count = 0;
         t.valid_count = 0;
         t.encoding.reset();
         t.sync_chars = [];
         
         // If we've already waited for the start bit via front porch search
         // use a fixed-length transfer scheme.
         if (t.fp == t.fp_START || t.fp == t.fp_SYNC_START)
            t.set_state(t.State_e.FIXED_LENGTH);
         else
            t.set_state(t.State_e.SYNC1);

         t.sync_setup = 0;
      }
            
      switch (t.state) {
         case t.State_e.NOSIGNAL:
            break;
         
         // scan indefinitely for valid bit pattern
         case t.State_e.SYNC1:
            t.code_bits = (t.code_bits >> 1) | (bit? t.msb : 0);
            if (t.dbg) console.log('SYNC1 '+ (bit? 1:0) +' 0x'+ t.code_bits.toString(16));
            if (t.encoding.check_bits(t.code_bits)) {
               t.sync_chars.push(t.code_bits);
               t.valid_count++;
               if (t.dbg) console.log('SYNC1 OK: first valid sync_chars. len='+ t.sync_chars.length);
               t.bit_count = 0;
               t.code_bits = 0;
               t.set_state(t.State_e.SYNC2);
               t.waiting = true;
            }
            break;

         // sample and validate bits in groups of t.nbits
         case t.State_e.SYNC2:
            // find any bit alignment that produces a valid character
            // then test that synchronization in subsequent groups of t.nbits bits
            // wait for start bit if there are a variable number of stop bits
            if (t.stop_variable && t.waiting && bit == 1) {
               if (t.dbg) console.log('SYNC2 waiting');
               break;
            }
            t.waiting = false;

            t.code_bits = (t.code_bits >> 1) | (bit? t.msb : 0);
            if (t.dbg) console.log('SYNC2-'+ t.bit_count +' '+ (bit? 1:0) +' 0x'+ t.code_bits.toString(16));
            t.bit_count++;
            if (t.bit_count == t.nbits) {
               if (t.dbg) console.log("SYNC2 0x"+ t.code_bits.toString(16));
               if (t.encoding.check_bits(t.code_bits)) {
                  t.sync_chars.push(t.code_bits);
                  t.code_bits = 0;
                  t.bit_count = 0;
                  t.valid_count++;
                  if (t.dbg) console.log("SYNC2 OK: valid_count="+ t.valid_count +' sync_chars.len='+ t.sync_chars.length);

                  // successfully read 4 characters?
                  if (t.valid_count == 4) {
                     for (var k=0; k < t.sync_chars.length; k++) {
                        var rv = t.encoding.process_char(t.sync_chars[k], 0, t.output_char_cb);
                        if (rv.tally == 1) t.succeed_tally++; else if (rv.tally == -1) t.fail_tally++;
                     }
                     t.set_state(t.State_e.READ_DATA);
                     if (t.dbg) console.log('READ_DATA sync_chars.len='+ t.sync_chars.length);
                  }
               } else { // failed subsequent bit test
                  t.code_bits = 0;
                  t.bit_count = 0;
                  if (t.dbg) console.log("SYNC2 BAD: restarting sync");
                  t.sync_setup = 1;
               }
               t.waiting = true;
            }
            break;

         case t.State_e.READ_DATA:
            // wait for start bit if there are a variable number of stop bits
            if (t.stop_variable && t.waiting && bit == 1) {
               if (t.dbg) console.log('READ_DATA waiting');
               break;
            }
            t.waiting = false;

            t.code_bits = (t.code_bits >> 1) | (bit? t.msb : 0);
            t.bit_count++;
            if (t.bit_count == t.nbits) {
               if (t.error_count > 0) {
                  if (t.dbg) console.log("READ_DATA: error count=" + t.error_count);
               }
               var rv = t.encoding.process_char(t.code_bits, 0, t.output_char_cb);
               if (rv.tally == 1) t.succeed_tally++; else if (rv.tally == -1) t.fail_tally++;
               if (rv.success) {
                  if (t.error_count > 0) {
                     t.error_count--;
                  }
               } else {
                  t.error_count++;
                  if (t.error_count > 2) {
                     if (t.dbg) console.log("READ_DATA: returning to sync");
                     t.sync_setup = 1;
                  }
               }
               t.bit_count = 0;
               t.code_bits = 0;
               t.waiting = true;
            }
            break;

         case t.State_e.FIXED_LENGTH:
            if (t.fp == t.fp_START || t.fp == t.fp_SYNC_START) t.fixed_start = 1;
            t.code_bits = (t.code_bits >> 1) | (bit? t.msb : 0);
            t.bit_count++;
            if (t.bit_count == t.nbits) {
               var rv = t.encoding.process_char(t.code_bits, t.fixed_start, t.output_char_cb, t.show_raw, t.show_errs);
               if (rv.resync) {
                  t.fp = t.fp_SYNC;
                  t.set_state(t.State_e.NOSIGNAL);
               }
               t.bit_count = 0;
               t.code_bits = 0;
               t.fixed_start = 0;
            }
            break;
      }

      t.sample_count++;
   }
}
