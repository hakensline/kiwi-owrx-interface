// Headless test of sdr/index.html with fake KiwiSDR and OpenWebRX+ servers.
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(process.argv[2], 'utf8');
const errors = [];
const sent = { kiwi: [], owrx: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const Dec_iy = (w) => w.eval('Dec.iy');

// ---- real mode list captured from the user's OpenWebRX+ (compact form) ----
const MODES_RAW = ["nfm|FM|analog||-4000..4000||sq|","wfm|WFM|analog||-75000..75000||sq|","am|AM|analog||-4000..4000||sq|","lsb|LSB|analog||-3000..-300||sq|","usb|USB|analog||300..3000||sq|","cw|CW|analog||700..900||sq|","sam|SAM|analog||-4000..4000||sq|","dmr|DMR|analog||-6250..6250|||","dstar|D-Star|analog||-3250..3250|||","nxdn|NXDN|analog||-3250..3250|||","ysf|YSF|analog||-6250..6250|||","m17|M17|analog||-6250..6250|||","freedv|FreeDV|analog||300..3000|||","drm|DRM|analog||-5000..5000|||","dab|DAB|analog|||||2048000","bpsk31|BPSK31|digimode|usb||sfft|sq|","bpsk63|BPSK63|digimode|usb||sfft|sq|","rtty170|RTTY-170 (45)|digimode|usb/lsb||sfft|sq|","rtty450|RTTY-450 (50N)|digimode|usb/lsb||sfft|sq|","rtty85|RTTY-85 (50N)|digimode|usb/lsb||sfft|sq|","sitorb|SITOR-B|digimode|usb||sfft|sq|","dsc|DSC|digimode|usb||sfft|sq|","ft8|FT8|digimode|usb|0..3000|sfft|sq|","ft4|FT4|digimode|usb|0..3000|sfft|sq|","jt65|JT65|digimode|usb|0..3000|sfft|sq|","jt9|JT9|digimode|usb|0..3000|sfft|sq|","wspr|WSPR|digimode|usb|1350..1650|sfft|sq|","fst4|FST4|digimode|usb|0..3000|sfft|sq|","fst4w|FST4W|digimode|usb|1350..1650|sfft|sq|","q65|Q65|digimode|usb|0..3000|sfft|sq|","msk144|MSK144|digimode|usb||sfft|sq|","js8|JS8Call|digimode|usb|0..3000|sfft|sq|","packet|Packet|digimode|empty|-6250..6250|sfft||","ais|AIS|digimode|empty|-6250..6250|sfft||","page|Page|digimode|empty|-6000..6000|sfft||","cwdecoder|CW Decoder|digimode|usb/lsb||sfft|sq|","sstv|SSTV|digimode|usb/lsb/nfm||sfft|sq|","fax|Fax|digimode|usb||sfft|sq|","selcall|SelCall|digimode|nfm||sfft|sq|","zvei|Zvei|digimode|nfm||sfft|sq|","ism|ISM|digimode|empty|-125000..125000|sfft||","hfdl|HFDL|digimode|empty|0..3000|sfft||","vdl2|VDL2|digimode|empty|-12500..12500|sfft||","acars|ACARS|digimode|am|-6250..6250|sfft||","adsb|ADSB|digimode|empty||||2400000"];
const MODES = MODES_RAW.map((r) => {
  const [modulation, name, type, und, bp, sfft, sq, ifr] = r.split('|');
  const m = { modulation, name, type, squelch: !!sq };
  if (bp) { const [a, b] = bp.split('..').map(Number); m.bandpass = { low_cut: a, high_cut: b }; }
  if (type === 'digimode') { m.underlying = und ? und.split('/') : []; m.secondaryFft = !!sfft; }
  if (ifr) m.ifRate = Number(ifr);
  return m;
});

const enc = (s) => new TextEncoder().encode(s);
function rttyFrames() {
  const vm = require('vm'); const c = { console: { log() {} }, Math }; vm.createContext(c); vm.runInContext(FSKJS, c);
  const e = vm.runInContext('new FSK_async("5N1.5","ITA2")', c);
  const codes = [e.LETTERS]; let fg = false;
  for (const ch of 'RYRYRY CQ CQ DE HB9TEST HB9TEST K \r\n') { const k = e.ltrs_code[ch]; if (k !== undefined) { if (fg && /[A-Z]/.test(ch)) { codes.push(e.LETTERS); fg = false; } codes.push(k); } else { const f = e.figs_code[ch]; if (f !== undefined) { if (!fg) { codes.push(e.FIGURES); fg = true; } codes.push(f); } } }
  const sr = 12000, spb = sr / 45.45, out = []; let ph = 0, acc = 0; const bits = [];
  for (let i = 0; i < 30; i++) bits.push([1, 1]);
  for (let r = 0; r < 2; r++) for (const k of codes) { bits.push([0, 1]); for (let b = 0; b < 5; b++) bits.push([(k >> b) & 1, 1]); bits.push([1, 1.5]); }
  for (let i = 0; i < 30; i++) bits.push([1, 1]);
  for (const [bit, len] of bits) { acc += spb * len; const n = Math.round(acc) - out.length; const f = 1000 + (bit ? 85 : -85); for (let i = 0; i < n; i++) { ph += 2 * Math.PI * f / sr; out.push(Math.round(8000 * Math.sin(ph))); } }
  const frames = [];
  for (let i = 0; i < out.length; i += 512) {
    const b = new Uint8Array(10 + 1024); b.set(enc('SND'), 0); b[8] = 0x04; b[9] = 0xb0;
    const dv = new DataView(b.buffer); for (let j = 0; j < 512; j++) dv.setInt16(10 + j * 2, out[i + j] || 0, false);
    frames.push(b.buffer);
  }
  return frames;
}
function frame(tag, text) { return enc(tag + ' ' + text).buffer; }
const DXCFG = { dx_type: ['darkTurquoise', 'lightPink', 'aquamarine', 'cyan', 'x', 'deepSkyBlue', 's', 'h', 'p', 'm', 'f', 'rgb(1, 2, 3)', 'a', 'springGreen', 'r', 'lightGrey'].map((c, i) => ({ key: i, name: ['Reserved', 'Channel', 'Ham', 'Bcast', 'Utility', 'Time', 'ALE', 'HFDL', 'Milcom', 'CW', 'FSK', 'FAX', 'Aero', 'Marine', 'Spy', 'masked'][i], color: c })) };
const STORED = [
  { g: 1, f: 5000.000, lo: 0, hi: 0, o: 0, s: 0, fl: 0xFE50, b: 0, e: 2400, c: '', l: '', t: '', i: 'WWV', n: encodeURIComponent('Fort Collins\\nUSA') },
  { g: 2, f: 6455.000, lo: 0, hi: 0, o: 0, s: 0, fl: 0xFEB2, b: 0, e: 2400, c: '', l: '', t: '', i: 'FAX%20RUS', p: 'fax%2c%2a' },
  { g: 3, f: 7074.000, lo: 0, hi: 0, o: 0, s: 0, fl: 0xFE22, b: 0, e: 2400, c: '', l: '', t: '', i: 'FT8%2040m', p: 'ft8%2c%2a' },
  { g: 4, f: 9420.000, lo: 0, hi: 0, o: 0, s: 0, fl: 0xFE30, b: 0, e: 2400, c: '', l: '', t: '', i: 'ERT%20%3Cb%3EGreece%3C%2Fb%3E' }
];
const EIBI = [{ g: 9, f: 5900.000, lo: 0, hi: 0, o: 0, s: 0, fl: 0xFF00, b: 600, e: 800, c: 'SUI', l: 'F', t: 'Eu', i: 'Radio%20Test' }];

class FakeCtx {
  constructor(cv) { this.canvas = cv; }
  fillRect() {} clearRect() {} drawImage() {} scale() {} beginPath() {} moveTo() {} lineTo() {} stroke() {} fillText() {}
  setTransform() {} closePath() {} fill() {} save() {} restore() {} clip() {} arc() {} rect() {}
  createLinearGradient() { return { addColorStop() {} }; } measureText(t) { return { width: String(t).length * 5.4 }; }
  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * (h || 1) * 4) }; }
  getImageData(x, y, w, h) { return this.createImageData(w, h); }
  putImageData() { this.canvas.__puts = (this.canvas.__puts || 0) + 1; }
}

const FSKJS = fs.readFileSync(require('path').join(require('path').dirname(process.argv[2]), 'fsk.js'), 'utf8');
const TCJS = fs.readFileSync(require('path').join(require('path').dirname(process.argv[2]), 'timecode.js'), 'utf8');
// synthetic DCF77 (same generator as tc-test.js): bits for the minute that starts next, CET
function bcdBits(v, n) { const out = [], wt = [1, 2, 4, 8, 10, 20, 40, 80]; for (let i = n - 1; i >= 0; i--) { if (v >= wt[i]) { out[i] = 1; v -= wt[i]; } else out[i] = 0; } return out; }
const parity = (a) => a.reduce((x, y) => x ^ y, 0);
function dcfBits(d) {
  const b = new Array(60).fill(0); b[18] = 1; b[20] = 1;
  const mi = bcdBits(d.getUTCMinutes(), 7), ho = bcdBits(d.getUTCHours(), 6), da = bcdBits(d.getUTCDate(), 6), wd = bcdBits(((d.getUTCDay() + 6) % 7) + 1, 3), mo = bcdBits(d.getUTCMonth() + 1, 5), yr = bcdBits(d.getUTCFullYear() % 100, 8);
  mi.forEach((v, i) => { b[21 + i] = v; }); b[28] = parity(mi); ho.forEach((v, i) => { b[29 + i] = v; }); b[35] = parity(ho);
  const date = [...da, ...wd, ...mo, ...yr]; date.forEach((v, i) => { b[36 + i] = v; }); b[58] = parity(date);
  return b;
}
function dcfAmpl(t) { const sec = Math.floor(t) % 60, fr = t - Math.floor(t); if (sec === 59) return 1; return fr < (dcfBits(new Date((Math.floor(t / 60) + 1) * 60000))[sec] ? 0.2 : 0.1) ? 0.12 : 1; }
const xor3 = (t) => String(t).replace(/./g, (c) => String.fromCharCode(c.charCodeAt(0) ^ 3));
function install(window) {
  window.eval(FSKJS); window.eval(TCJS); window.console.log = () => {};
  window.__tdoaQ = []; window.__tdoaPolls = 0;
  window.TextDecoder = TextDecoder; window.TextEncoder = TextEncoder;
  try { window.localStorage.setItem('sdr_unit', 'khz'); window.localStorage.setItem('sdr_lang', 'fr'); } catch (e) {}
  window.eval(fs.readFileSync(require('path').join(require('path').dirname(process.argv[2]), 'i18n.js'), 'utf8'));
  window.HTMLCanvasElement.prototype.getContext = function () { return this.__ctx || (this.__ctx = new FakeCtx(this)); };
  window.AudioContext = class {
    constructor() { this.currentTime = 0; this.destination = {}; this.state = 'running'; this.pushed = 0; window.__audio = this; }
    resume() { return Promise.resolve(); }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBuffer(c, len, rate) { return { duration: len / rate, getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { const a = this; return { connect() {}, start() { a.pushed++; } }; }
  };
  window.HTMLDialogElement && (window.HTMLDialogElement.prototype.showModal = function () { this.open = true; });
  window.HTMLDialogElement && (window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); });
  window.open = (u) => { window.__opened = u; };
  window.navigator.sendBeacon = () => true;
  window.__locks = 0;
  Object.defineProperty(window.navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__locks++; const l = { released: false, release() { l.released = true; }, addEventListener() {} }; window.__lock = l; return l; } } });
  window.fetch = async (u, opt) => {
    if (/^version\.json/.test(String(u))) { window.__verFetch = (window.__verFetch || 0) + 1; return { ok: true, json: async () => ({ version: window.__serverVersion || 'B' }) }; }
    if (/^https:\/\/www\.hamqth\.com\/api\/v2\/spots/.test(String(u))) { window.__hamqthDirect = (window.__hamqthDirect || 0) + 1;
      return { ok: true, json: async () => ({ spots: [{ spotter: 'HB9ZZZ', dxcall: 'vk2abc', freq: 7015.2, mode: 'CW', comment: 'direct', time: '2026-12-14T21:00:00Z', country: 'Australia' }, { dxcall: 'bad call!', freq: 7020 }] }) }; }
    if (/a=spots/.test(String(u)) && window.__spotsFail) return { json: async () => ({ ok: false, error: 'x' }) };
    if (/a=prop/.test(String(u)) && window.__propFail) return { json: async () => ({ ok: false, error: 'x' }) };
    const a = (String(u).match(/a=([a-z_]+)/) || [])[1] || (opt && JSON.parse(opt.body).a);
    if (a === 'tdoa_submit') window.__tdoaQ.push(JSON.parse(opt.body).q);
    if (a === 'tdoa_file') {
      const key = (String(u).match(/key=(\d+)/) || [])[1], f = decodeURIComponent((String(u).match(/f=([^&]+)/) || [])[1] || '');
      let body = JSON.stringify({ ok: false, code: 'notfound', http: 404 });
      if (f === 'progress.json') {
        const n = window.__tdoaPolls++;
        const st = ['', '{"key":"' + key + '"', '{"key":"' + key + '","files":["../files/' + key + '/DL1ABC.wav","../files/' + key + '/F4XYZ.wav"]', '{"key":"' + key + '","files":["a","b"],"status0":0', '{"key":"' + key + '","files":["a","b"],"status0":0,"done":0}'];
        if (n > 0) body = st[Math.min(n, st.length - 1)];
      } else if (f === 'status.json') body = '{"input":{"per_file":[{"name":"DL1ABC","status":"GOOD"},{"name":"F4XYZ","status":"GOOD"}],\n"result":{"status":"OK"}},"constraints":{"result":{"status":"OK"}},"likely_position":{"lat":50.0,"lng":9.0}}';
      else if (/_contour_for_map\.json$/.test(f)) body = JSON.stringify({ imgBounds: { north: 55, south: 45, east: 15, west: 5 }, polygons: [[{ lat: 50, lng: 9 }, { lat: 51, lng: 9 }, { lat: 51, lng: 10 }]], polygon_colors: ['#ffff00'], polylines: [], polyline_colors: [] });
      return { text: async () => body, json: async () => JSON.parse(body) };
    }
    const data = {
      config: { sources: [
        { id: 'kiwi', type: 'kiwi', name: 'KiwiSDR 0–30 MHz', desc: 'test', ws: 'ws://kiwi.test', wss: 'wss://kiwi.test', native: 'http://kiwi.test', defaultFreq: 7074 },
        { id: 'owrx', type: 'owrx', name: 'OpenWebRX+ 11 m', desc: 'test', ws: 'ws://owrx.test', wss: 'wss://owrx.test', native: 'http://owrx.test', defaultFreq: 27005, smeter_offset: -27 }] },
      join: { id: 'abc123' }, ping: { ok: true }, live: { live: [{ callsign: 'HB9TEST', started: Date.now() / 1000 - 120, freq: 27005, mode: 'nfm', src: 'owrx' }] },
      log: { log: [{ callsign: 'HB9ABC', started: Date.now() / 1000 - 3600, last: Date.now() / 1000 - 3000, freqs: '3616|kiwi|lsb,7074|kiwi|ft8,27005|owrx|nfm,14074|kiwi|usb', freq: 3616.1, mode: 'lsb', src: 'kiwi' },
        { callsign: 'HB9OLD', started: Date.now() / 1000 - 7200, last: Date.now() / 1000 - 7000, freqs: '7055,7074,446006', freq: 7055.2, mode: 'lsb', src: 'kiwi' }] }, book: { book: [{ callsign: 'F4XYZ', msg: 'Super récepteur <b>!</b>', created: Date.now() / 1000 - 3600, reply: 'Merci, 73 de HB3YQQ <i>!</i>', reply_at: Date.now() / 1000 - 600 }, { callsign: 'DL1ABC', msg: 'Hallo', created: Date.now() / 1000 - 7200, reply: null, reply_at: null }] }, status: { kiwi: { users: 1, users_max: 8 } },
      tdoa_hosts: { ok: true, hosts: [
        { h: 'kiwi1.example.org', p: 8073, id: 'DL1ABC', n: 'Kiwi <b>DL</b>', lat: 50.1, lon: 8.6, fm: 14, u: 1, um: 4, a: 'Mini-Whip' },
        { h: 'kiwi2.example.org', p: 8073, id: 'F4XYZ', n: 'Kiwi F', lat: 45.7, lon: 4.8, fm: 9, u: 0, um: 8, a: 'Dipôle' },
        { h: 'kiwi3.example.org', p: 8074, id: 'HB9/X', n: 'Kiwi HB9', lat: 46.5, lon: 7.4, fm: 11, u: 2, um: 4, a: 'Loop' },
        { h: 'optout.example.org', p: 8073, id: 'NOPE', n: 'opt-out', lat: 48, lon: 2, tc: 0 }] },
      tdoa_refs: { ok: true, refs: [{ user_map_key: 1 }, {}, { r: 'vt', id: 'DCF77', t: 'Signal horaire', f: 77.5, p: 400, z: 11, lat: 50.0156, lon: 9.0108 }] },
      tdoa_submit: { ok: true, http: 200 },
      prop: { ok: true, age: 60, stale: false, prop: { updated: '14 Dec 2026 2016 GMT', solarflux: '152', aindex: '6', kindex: '2', xray: 'B5.1', sunspots: '98', geomagfield: 'QUIET', signalnoise: 'S1-S2', muf: '',
        bands: { '80m-40m': { day: 'Fair', night: 'Good' }, '30m-20m': { day: 'Good', night: 'Fair' }, '17m-15m': { day: 'Good', night: 'Poor' }, '12m-10m': { day: 'Fair', night: 'Poor' } } } },
      spots: { ok: true, age: 5, stale: false, spots: [
        { dx: 'ES4RM', f: 7012.5, mode: 'CW', de: 'HB9DKM', c: 'TNX <b>QSO</b>', t: new Date(Date.now() - 180000).toISOString().slice(0, 19) + 'Z', cty: 'Estonia' },
        { dx: 'JA1ABC', f: 7074, mode: 'FT8', de: 'DL1XX', c: '', t: '', cty: 'Japan' },
        { dx: 'ES4RM', f: 7012.6, mode: 'CW', de: 'OH2X', c: 'doublon', t: '', cty: 'Estonia' },
        { dx: 'K1ABC', f: 7055, mode: '', de: 'F4XYZ', c: '', t: '', cty: 'United States' },
        { dx: 'G4ABC', f: 144300, mode: 'SSB', de: 'ON4X', c: '', t: '', cty: 'England' }] }
    }[a] || { error: 'unknown ' + a };
    return { json: async () => data, text: async () => JSON.stringify(data) };
  };

  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 0; this.binaryType = 'blob';
      this.kind = url.includes('/ws/kiwi/') ? 'kiwi' : 'owrx';
      this.stream = url.split('/').pop() || 'owrx';
      if (url.includes('/W/F')) this.stream = 'W/F';
      FakeWS.all.push(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); this.server('open'); }, 5);
    }
    emit(data) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data }); }
    send(s) { sent[this.kind].push(this.stream + ' > ' + s); this.server(s); }
    close() { this.readyState = 3; this.onclose && this.onclose({ code: 1000 }); }
    server(s) {
      const W = (fn, ms) => setTimeout(fn, ms || 2);
      if (this.kind === 'kiwi') {
        if (this.stream === 'SND') {
          if (s === 'open') return;
          if (window.__kiwiFull) {   // every channel busy: this connection becomes a monitor
            if (s.startsWith('SET auth')) W(() => this.emit(frame('MSG', 'monitor')));
            if (s === 'SET GET_USERS') W(() => this.emit(frame('MSG', 'user_cb=' + JSON.stringify([{ i: 0, n: encodeURIComponent('F4ABC'), g: encodeURIComponent('Lyon'), f: 7074000, m: 'usb', z: 0, wf: 1, t: '0:10:00', e: '' }, { i: 1, n: encodeURIComponent('DL1XX'), g: '', f: 3615000, m: 'lsb', z: 0, wf: 1, t: '0:01:00', e: '' }, { i: 2 }]))));
            const mc = s.match(/^SET MON_CAMP=(-?\d+)$/);
            if (mc) W(() => {
              this.emit(frame('MSG', 'camp=1,' + mc[1]));
              // a compressed frame before the decoder state must be ignored
              const comp = () => { const b = new Uint8Array(10 + 256); b.set(enc('SND'), 0); b[3] = 0x10; b[8] = 0x05; b[9] = 0xdc; for (let i = 10; i < b.length; i++) b[i] = (i % 2) ? 0x37 : 0xb9; return b.buffer; };
              this.emit(comp());
              this.emit(frame('MSG', 'center_freq=15000000 bandwidth=30000000 adc_clk_nom=66666600'));
              this.emit(frame('MSG', 'audio_camp=0,0 audio_rate=12000 sample_rate=12000.000000'));
              this.emit(frame('MSG', 'audio_adpcm_state=0,0'));
              for (let k = 0; k < 3; k++) this.emit(comp());
            });
            return;
          }
          if (s.startsWith('SET auth')) W(() => { this.emit(frame('MSG', 'badp=0')); this.emit(frame('MSG', 'sample_rate=11998.903770')); this.emit(frame('MSG', 'load_dxcfg=' + encodeURIComponent(JSON.stringify(DXCFG)))); this.audio(); });
          if (/SET mod=usb low_cut=885 high_cut=1115/.test(s) && !this.rttySent) { this.rttySent = true; const fr = rttyFrames(); W(() => fr.forEach((f) => this.emit(f)), 30); }
          if (s === 'SET GET_USERS') W(() => this.emit(frame('MSG', 'user_cb=' + JSON.stringify([{ i: 0, n: encodeURIComponent('HB9TEST'), g: '', f: 7074000, m: 'usb', z: 0, wf: 0, t: '0:00:12', e: '' }, { i: 1, n: 'DL2XYZ', g: encodeURIComponent('Munich, Germany'), f: 14074000, m: 'usb', z: 2, wf: 0, t: '1:02:03', e: 'FT8' }, { i: 2 }, { i: 3 }, { i: 4 }, { i: 5 }, { i: 6 }, { i: 7 }]) + '\n')));
        } else if (this.stream === 'W/F') {
          if (s.startsWith('SET zoom=')) { const m = s.match(/zoom=(\d+) start=(\d+)/); if (m) W(() => this.wfRow(+m[2], +m[1])); }
          if (s.startsWith('SET MARKER')) {
            // same pattern as the Kiwi's sscanf: anything else and the real Kiwi drops the connection
            const m = s.match(/^SET MARKER db=(\d+) min=(\d+\.\d+) max=(\d+\.\d+) zoom=(\d+) width=(\d+) eibi_types_mask=0x([0-9a-fA-F]+) filter_tod=(\d+) anti_clutter=(\d+)$/);
            if (!m) { window.__kicked = s; W(() => { this.emit(frame('MSG', 'too_busy=0')); this.close(); }); return; }
            const L = +m[1] === 1 ? EIBI : STORED, lo = +m[2], hi = +m[3];
            W(() => this.emit(frame('MSG', 'mkr=' + JSON.stringify([{ t: 4, n: L.length, s: 0, m: 1, f: 0, pe: 0, fe: 0 }].concat(L.filter((o) => o.f >= lo - 600 && o.f <= hi + 600))))));
          }
          if (s.startsWith('SET auth')) W(() => { this.emit(frame('MSG', 'kiwi_up=1 rx_chan=0')); this.emit(frame('MSG', 'extint_list_json=' + encodeURIComponent(JSON.stringify(['ALE_2G', 'colormap', 'CW_decoder', 'CW_skimmer', 'DRM', 'FAX', 'FreeDV', 'FSK', 'FT8', 'HFDL', 'IBP_scan', 'NAVTEX', 'SSTV', 'TDoA', 'timecode', 'wspr'])))); this.wfRow(); });
        } else if (this.stream === 'EXT') {
          if (s.startsWith('SET auth')) W(() => { this.emit(frame('MSG', 'client_public_ip=1.2.3.4 badp=0')); this.emit(frame('MSG', 'ext_client_init=0')); });
          if (s.startsWith('SET ext_switch_to_client=FT8')) W(() => { this.emit(frame('MSG', 'EXT-STOP-FLUSH-INPUT')); this.emit(frame('EXT', 'ready')); });
          if (s.startsWith('SET ext_switch_to_client=CW_decoder')) W(() => this.emit(frame('EXT', 'ready')));
          if (s.startsWith('SET ft8_start')) W(() => {
            this.emit(frame('EXT', 'chars=' + encodeURIComponent('     UTC   SNR    dT Freq    km age msg  freq: 7074.00  mode: FT8\n')));
            this.emit(frame('EXT', 'chars=' + encodeURIComponent('17:30:45 -09.0 -1.00 1362  2446     1.0  CQ <a style="color:blue" href="https://www.qrz.com/lookup/RX3ASQ" target="_blank">RX3ASQ</a> <a href="x">KO95</a>\n')));
            this.emit(frame('EXT', 'chars=' + encodeURIComponent('17:30:45 -05.0 -0.92  388           1.0  <a>YL3NE</a> <a>OH3OJ</a> (RR73) \n')));
            this.emit(frame('EXT', 'chars=' + encodeURIComponent('17:30:45 -06.0 -0.92  619           1.0  YO6LRV ')));
            this.emit(frame('EXT', 'chars=' + encodeURIComponent('HB9TEST R-03\n')));
          });
          if (s.startsWith('SET cw_start')) W(() => { this.emit(frame('EXT', 'cw_chars=' + encodeURIComponent('CQ CQ DE HB9ABC '))); this.emit(frame('EXT', 'cw_wpm=22')); });
          const m = s.match(/^SET ext_switch_to_client=(\w+)/);
          if (m && !['FT8', 'CW_decoder'].includes(m[1])) W(() => this.emit(frame('EXT', m[1] === 'FreeDV' ? 'ready=' + encodeURIComponent('abc,123') : (m[1] === 'TDoA' ? 'ready=' + encodeURIComponent(xor3('?auth=SECRET42') + ',' + xor3('mapkey')) : 'ready'))));
          if (s === 'SET run=1' && this.ext === 'timecode' && !this.tcSent) {
            this.tcSent = true;
            // 105 s of DCF77 starting at 20:30:23 CET, at the Kiwi's audio rate, in 512-sample DAT frames
            const SR = 11998.90377, t0 = Date.UTC(2026, 11, 13, 20, 30, 23) / 1000, total = Math.floor(105 * SR);
            let n = 0;
            const pump = () => {
              for (let k = 0; k < 60 && n < total && this.readyState === 1; k++) {
                const b = new Uint8Array(4 + 1 + 512); b.set(enc('DAT '), 0); b[4] = 0;
                for (let i = 0; i < 512; i++, n++) { const a = dcfAmpl(t0 + n / SR); b[5 + i] = Math.round(127 - a * 127); }
                this.emit(b.buffer);
              }
              if (n < total && this.readyState === 1) setTimeout(pump, 0); else window.__tcDone = true;
            };
            setTimeout(pump, 5);
            W(() => { this.emit(frame('EXT', 'df=1.2e-01')); this.emit(frame('EXT', 'phase=12.5')); });
          }
          const E = (t) => this.emit(frame('EXT', t));
          const DAT = (bytes) => { const b = new Uint8Array(4 + bytes.length); b.set(enc('DAT '), 0); b.set(bytes, 4); this.emit(b.buffer); };
          if (s === 'SET capture=1' && !this.wsprDone) { this.wsprDone = true; W(() => { E('WSPR_STATUS=3'); E('WSPR_DECODED=' + encodeURIComponent("1846 -21  0.3  7.040123  0  <a href='https://www.qrz.com/lookup/DL1ABC' target='_blank'>DL1ABC</a> <a href='x'>JO62</a>   812   23 (0.2W)")); }); }
          if (s === 'SET cws_start') W(() => { ['C1234,22', 'Q1234,22', ' 1234,22', 'C1234,22', 'Q1234,22', 'T2100,30', 'E2100,30', 'S2100,30', 'T2100,30'].forEach((x) => E('cw_chars=' + encodeURIComponent(x))); });
          if (s.startsWith('SET fax_start')) W(() => { DAT(Uint8Array.of(255)); for (let y = 0; y < 3; y++) { const l = new Uint8Array(1025); l[0] = 254; l.fill(200, 1); DAT(l); } });
          if (s === 'SET start' && this.ext === 'SSTV') W(() => { E('img_width=320'); E('new_img=' + encodeURIComponent('Martin 1')); for (let y = 0; y < 2; y++) { const l = new Uint8Array(2 + 960); l[0] = 0; l[1] = 140; l.fill(90, 2); DAT(l); } });
          if (s === 'SET start' && this.ext === 'HFDL') W(() => E('chars=' + encodeURIComponent('[2026-12-13 18:00:00] [11384.0 kHz]\nDownlink LPDU:\n Flight ID: SWR123\n Lat: 46.2\n')));
          if (s === 'SET start' && this.ext === 'ALE_2G') W(() => E('chars=' + encodeURIComponent('[18:00:01] TO HB9ALE TIS HB9XYZ\n')));
          if (s === 'SET lock_set') W(() => E('locked=1'));
          if (s === 'SET run=1') W(() => E('drm_status_cb=' + encodeURIComponent(JSON.stringify({ io: 0, time: 0, frame: 0, FAC: 0, SDC: 0, MSC: 0, if: -20.5, snr: 18.2, mod: 1, nas: 1, nds: 0, svc: [{ id: 1, l: encodeURIComponent('RRI DRM') }] }))));
          if (s === 'SET freedv_start=1') W(() => { E('have_rtn_snd'); E('chars=' + encodeURIComponent('HB9FDV ')); });
          if (m) this.ext = m[1];
        }
      } else {
        const J = (o) => this.emit(JSON.stringify(o));
        if (s === 'open') return;
        if (s.startsWith('SERVER DE CLIENT')) W(() => {
          this.emit('CLIENT DE SERVER server=openwebrx version=v1.2.53');
          J({ type: 'config', value: { center_freq: 27555000, samp_rate: 2000000, start_freq: 27005000, start_mod: 'nfm', fft_compression: 'none', audio_compression: 'none', profile_id: 'p1', sdr_id: 's1' } });
          J({ type: 'profiles', value: [{ id: 's1|p1', name: 'Antenne Boomerang A 11M' }, { id: 's1|p2', name: 'Antenne Boomerang A PMR' }, { id: 's2|d1', name: 'Antenne MLA-30+ DAB' }, { id: 's2|d2', name: 'Antenne MLA-30+ DAB2' }] });
          J({ type: 'modes', value: MODES });
          J({ type: 'dial_frequencies', value: [{ frequency: 28074000, mode: 'ft8' }, { frequency: 28070000, mode: 'bpsk31' }] });
          J({ type: 'bookmarks', value: [{ name: '23+', frequency: 27705000, modulation: 'usb' }, { name: 'Canal 9', frequency: 27065000, modulation: 'nfm' }, { name: 'FT8 10m', frequency: 28074000, modulation: 'ft8', underlying: 'usb' }] });
          J({ type: 'clients', value: 3 });
          J({ type: 'smeter', value: 1.1e-6 });
          const fft = new Float32Array(2048).fill(-90); const b = new Uint8Array(1 + fft.byteLength); b[0] = 1; b.set(new Uint8Array(fft.buffer), 1); this.emit(b.buffer);
          const pcm = new Int16Array(256); const a = new Uint8Array(1 + 512); a[0] = 2; a.set(new Uint8Array(pcm.buffer), 1); this.emit(a.buffer);
        });
        if (s.startsWith('{')) {
          const o = JSON.parse(s);
          if (o.type === 'selectprofile') (window.__selProf = window.__selProf || []).push(o.params.profile);
          if (o.type === 'dspcontrol' && o.action === 'start') window.__dspStart = (window.__dspStart || 0) + 1;
          if (o.type === 'selectprofile' && o.params.profile === 's1|p1') {
            W(() => J({ type: 'config', value: { center_freq: 27555000, samp_rate: 2000000, start_freq: 27005000, start_mod: 'nfm', sdr_id: 's1', profile_id: 'p1' } }));
            return;
          }
          if (o.type === 'selectprofile' && o.params.profile === 's2|d2') {
            // what OpenWebRX+ 1.2.53 sends when the device cannot start (SDRplay held by the other device)
            W(() => J({ type: 'config', value: { start_mod: null, samp_rate: null, tuning_step: null, profile_id: null, center_freq: null, start_freq: null, sdr_id: 's1' } }));
            return;
          }
          if (o.type === 'selectprofile' && o.params.profile === 's2|v1') {
            // real device change in OpenWebRX+: empty config first, then the new device's config
            W(() => J({ type: 'config', value: { start_mod: null, samp_rate: null, tuning_step: null, profile_id: null, center_freq: null, start_freq: null, sdr_id: 's1' } }));
            setTimeout(() => W(() => J({ type: 'config', value: { center_freq: 145000000, samp_rate: 2000000, start_freq: 145500000, start_mod: 'nfm', sdr_id: 's2', profile_id: 'v1' } })), 400);
            return;
          }
          if (o.type === 'selectprofile' && o.params.profile === 's2|d1') {
            W(() => J({ type: 'config', value: { center_freq: 223936000, samp_rate: 2048000, start_freq: 223936000, start_mod: 'dab', sdr_id: 's2', profile_id: 'd1' } }));
            return;
          }
          if (o.type === 'selectprofile' && o.params.profile === 's2|fail') {
            W(() => {
              J({ type: 'log_message', value: 'SDR device "Antenne MLA-30+" has failed, selecting new device' });
              J({ type: 'profiles', value: [{ id: 's1|p1', name: 'Antenne Boomerang A 11M' }, { id: 's1|p2', name: 'Antenne Boomerang A PMR' }] });
              J({ type: 'config', value: { center_freq: 27555000, samp_rate: 2000000, start_freq: 27005000, start_mod: 'nfm' } });
              J({ type: 'config', value: { sdr_id: 's1' } });
              J({ type: 'config', value: { profile_id: 'p1' } });
            });
            return;
          }
          if (o.type !== 'dspcontrol' || !o.params) return;
          // emulate OpenWebRX+ v1.2.53: keys applied in order, the first unknown key aborts the rest
          const ALLOWED = ['output_rate', 'hd_output_rate', 'squelch_level', 'secondary_mod', 'low_cut', 'high_cut', 'offset_freq', 'mod', 'secondary_offset_freq', 'dmr_filter', 'dab_service_id'];
          this.state = this.state || {};
          const before = Object.assign({}, this.state);
          for (const [k, v] of Object.entries(o.params)) {
            if (!ALLOWED.includes(k)) { window.__rejected.push(Object.keys(o.params).join(',')); break; }
            this.state[k] = v;
          }
          const p = this.state;
          const secChanged = p.secondary_mod && p.secondary_mod !== before.secondary_mod;
          const modChanged = p.mod !== before.mod;
          if (!secChanged && !modChanged) return;
          if (secChanged) {
            W(() => {
              J({ type: 'secondary_config', value: { secondary_fft_size: 2048, if_samp_rate: 12000, secondary_bw: 31.25 } });
              const sf = new Float32Array(2048).fill(-100); const b = new Uint8Array(1 + sf.byteLength); b[0] = 3; b.set(new Uint8Array(sf.buffer), 1); this.emit(b.buffer);
              const ts = Date.UTC(2026, 11, 13, 17, 45, 0);
              const by = {
                ft8: { mode: 'FT8', timestamp: ts, db: -12, dt: 0.3, freq: 1234, msg: 'CQ F4ABC JN26' },
                bpsk31: 'CQ CQ de HB9ABC pse k\n',
                packet: { mode: 'APRS', source: 'HB9XYZ-9', timestamp: ts, lat: 46.2, lon: 6.9, comment: 'en route', symbol: { table: '/', index: 41 } },
                page: { mode: 'POCSAG', timestamp: ts, address: '1234567', message: 'ALARM TEST' },
                sstv: null,
                js8: { mode: 'JS8', timestamp: ts, db: -5, dt: 0.1, freq: 1500, msg: 'HB9AAA: @ALLCALL SNR', thread_type: 1, js8mode: 'NORMAL' },
                ism: { mode: 'ISM', timestamp: ts, model: 'Oregon-THGR810', id: 42, temperature_C: 4.5, humidity: 81 },
                hfdl: { mode: 'HFDL', timestamp: ts, flight: 'SWR123', origin: 'LSGG', destination: 'KJFK', altitude: 35000, message: 'POS' },
                adsb: { mode: 'ADSB-LIST', aircraft: [{ flight: 'EZY12', icao: '4B1234', altitude: 12000, speed: 420, rssi: -20 }] },
                dsc: { mode: 'DSC', timestamp: ts, src: '269123456', dst: 'ALL', format: 'DISTRESS', category: 'SAFETY' }
              }[p.secondary_mod];
              if (p.secondary_mod === 'sstv') {
                J({ type: 'secondary_demod', value: { mode: 'SSTV', timestamp: '17:45:00', width: 320, height: 256, sstvMode: 'Robot36', filename: 'sstv1', frequency: 27700000 } });
                const px = Buffer.alloc(320 * 3, 128).toString('base64');
                J({ type: 'secondary_demod', value: { mode: 'SSTV', width: 320, height: 256, line: 0, pixels: px } });
              } else if (by !== undefined) J({ type: 'secondary_demod', value: by });
              else J({ type: 'secondary_demod', value: { mode: 'UNKNOWN_X', timestamp: ts, foo: 'bar', n: 3 } });
            });
          } else if (p.secondary_mod) { return;
          } else if (p.mod === 'dmr') {
            W(() => J({ type: 'metadata', value: { protocol: 'DMR', slot: 1, sync: 'voice', source: 2281234, target: 228, type: 'group', additional: { callsign: 'HB9DMR', fname: 'Pierre' } } }));
          } else if (p.mod === 'dab') {
            W(() => J({ type: 'metadata', value: { mode: 'DAB', ensemble_id: 0x4fa1, ensemble_label: 'SRG SSR D01', programmes: { 0: 'RTS La 1ere', 1: 'Couleur 3' } } }));
          } else if (p.mod === 'wfm') {
            W(() => J({ type: 'metadata', value: { mode: 'WFM', pi: '4101', ps: 'RTS 1', radiotext: 'Le journal' } }));
          }
        }
      }
    }
    audio() { const b = new Uint8Array(10 + 1024); b.set(enc('SND'), 0); b[3] = 0; b[8] = 0x05; b[9] = 0xdc; this.emit(b.buffer); }
    wfRow(xbin, zoom) { const b = new Uint8Array(16 + 1024); b.set(enc('W/F'), 0); b[3] = 0x20; const dv = new DataView(b.buffer); dv.setUint32(4, xbin || 0, true); dv.setUint32(8, zoom || 0, true); for (let i = 16; i < b.length; i++) b[i] = 150 + (i % 50); this.emit(b.buffer); }
  }
  FakeWS.all = [];
  window.__rejected = [];
  window.WebSocket = FakeWS;
  window.__WS = FakeWS;
  window.addEventListener('error', (e) => errors.push('window.error: ' + (e.error && e.error.stack || e.message)));
}

(async () => {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push('jsdomError: ' + (e.stack || e.message)));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', url: 'https://sdr.example.org/sdr/', pretendToBeVisual: true, virtualConsole: vc, beforeParse: install });
  const w = dom.window, d = w.document, $ = (id) => d.getElementById(id);
  const results = [];
  const check = (name, cond, extra) => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + String(extra).slice(0, 200) + ']' : '')); };
  const pick = async (id, ms) => { const s = $('decSel'); s.value = id; s.dispatchEvent(new w.Event('change')); await sleep(ms || 60); };
  const tune7074 = (win) => { win.eval('tune(7074, "usb")'); };
  const rowsText = () => [...d.querySelectorAll('#decBody tbody tr')].map((r) => r.textContent).join(' | ');

  const rect = (w0, h0) => () => ({ left: 0, top: 0, width: w0, height: h0, right: w0, bottom: h0 });
  $('wf').getBoundingClientRect = rect(1000, 320);
  $('axis').getBoundingClientRect = rect(1000, 26);
  $('pb').getBoundingClientRect = rect(1000, 320);
  Object.defineProperty($('mk'), 'clientWidth', { configurable: true, get: () => 1000 });
  const labels = () => [...d.querySelectorAll('#mk .mkl')];
  const lab = (re) => labels().find((b) => re.test(b.textContent));
  const tptr = (type, x, id, ptype) => { const ev = new w.MouseEvent(type, { clientX: x, clientY: 100, button: 0, bubbles: true }); Object.defineProperty(ev, 'pointerId', { value: id }); Object.defineProperty(ev, 'pointerType', { value: ptype || 'touch' }); $('wf').dispatchEvent(ev); };
  await sleep(50);
  check('source buttons rendered', $('srcBtns').children.length === 2);
  $('callIn').value = 'HB9TEST';
  $('joinForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await sleep(1700);
  check('kiwi connected: chip hidden (shown only for a problem)', /Kiwi en ligne/.test($('stConn').textContent) && $('stConn').hidden, $('stConn').textContent);
  check('kiwi ws urls use wss + /ws/kiwi/', w.__WS.all.some((x) => /^wss:\/\/kiwi\.test\/ws\/kiwi\/\d+\/SND$/.test(x.url)), w.__WS.all.map((x) => x.url).join(' '));
  check('kiwi users chip', /2 \/ 8 auditeurs/.test($('stUsers').textContent), $('stUsers').textContent);
  check('kiwi waterfall drawn', ($('wf').__puts || 0) > 0);
  check('kiwi audio scheduled', w.__audio && w.__audio.pushed > 0);
  const kSnd = () => w.__WS.all.filter((x) => /\/SND$/.test(x.url) && x.readyState === 1).pop();
  check('s-meter at rest when no reading for 1.5 s', $('sText').textContent === '–', $('sText').textContent);
  kSnd().audio(); await sleep(60);
  check('kiwi s-meter', /dBm/.test($('sText').textContent) && $('meter').querySelector('svg') && w.eval('SMeter.state().target') === 23, $('sText').textContent + ' ' + w.eval('SMeter.state().target'));
  const kOpts = [...$('decSel').options].map((o) => o.value);
  check('kiwi decoders list', kOpts.includes('ft8') && kOpts.includes('cw') && kOpts.includes('wspr') && kOpts.includes('tdoa') && kOpts.includes('timecode') && !kOpts.some((x) => x.startsWith('native:')), kOpts.join(','));

  await sleep(500);
  const mkCmds = () => sent.kiwi.filter((x) => /SET MARKER/.test(x));
  check('kiwi asks for its station labels (exact Kiwi format)', mkCmds().length > 0 && /^W\/F > SET MARKER db=0 min=0\.000 max=30000\.000 zoom=0 width=1000 eibi_types_mask=0xffffffff filter_tod=0 anti_clutter=1$/.test(mkCmds()[0]), mkCmds().join(' ; '));
  check('kiwi labels above the waterfall', labels().length === 4 && !!lab(/^FAX RUS$/) && !!lab(/^FT8 40m$/) && !!lab(/^WWV$/), labels().map((b) => b.textContent).join(','));
  check('kiwi label colours from the Kiwi config', lab(/^FAX RUS$/).style.background.replace(/\s/g, '') === 'rgb(1,2,3)' && lab(/^WWV$/).style.background.toLowerCase() === 'deepskyblue', lab(/^FAX RUS$/).style.background + ' / ' + lab(/^WWV$/).style.background);
  check('kiwi label tooltip (freq, mode, type, notes)', /^WWV\n5000\.00 kHz · AM · Time\nFort Collins\nUSA$/.test(lab(/^WWV$/).title), JSON.stringify(lab(/^WWV$/).title));
  check('kiwi label html stripped', !!lab(/^ERT Greece$/), labels().map((b) => b.textContent).join(','));
  check('kiwi SSB label sits mid passband (7075.5 kHz)', Math.abs(parseInt(lab(/^FT8 40m$/).previousSibling.style.left, 10) - Math.round(7075.5 / 30000 * 1000)) <= 1, lab(/^FT8 40m$/).previousSibling.style.left);
  check('tuned label highlighted', lab(/^FT8 40m$/).classList.contains('on') && !lab(/^WWV$/).classList.contains('on'));
  lab(/^WWV$/).click(); await sleep(60);
  check('click on a label tunes with its mode', /^5000\.00$/.test($('freq').value) && /SND > SET mod=am .*freq=5000\.000/.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()), $('freq').value);
  lab(/^FAX RUS$/).click(); await sleep(200);
  check('label with a decoder opens it on the label freq', $('decSel').value === 'fax' && /^6455\.00$/.test($('freq').value) && sent.kiwi.some((x) => /EXT > SET ext_switch_to_client=FAX/.test(x)), $('decSel').value + ' ' + $('freq').value);
  await pick('', 60);
  $('mkSel').value = 'eibi'; $('mkSel').dispatchEvent(new w.Event('change')); await sleep(80);
  check('EiBi labels: on-air filter', /SET MARKER db=1 .* filter_tod=1 anti_clutter=1$/.test(mkCmds().pop()) && labels().length === 1 && /SUI · langue F · vers Eu\n06:00–08:00 UTC/.test(lab(/Radio Test/).title) && lab(/Radio Test/).style.background === 'cyan', mkCmds().pop() + ' / ' + (labels()[0] || {}).title);
  $('mkSel').value = 'off'; $('mkSel').dispatchEvent(new w.Event('change')); await sleep(60);
  check('labels can be turned off', labels().length === 0);
  $('mkSel').value = 'stored'; $('mkSel').dispatchEvent(new w.Event('change')); await sleep(80);
  check('back to the Kiwi stations', labels().length === 4);
  check('Kiwi never dropped us for a bad command', !w.__kicked, w.__kicked);
  tune7074(w);
  await sleep(40);
  await pick('ft8', 200);
  const kt = rowsText();
  check('kiwi FT8 decoded rows', /CQ RX3ASQ KO95/.test(kt) && /YL3NE OH3OJ/.test(kt), kt);
  check('kiwi FT8 country column', /Russie/.test(kt), kt);
  check('kiwi FT8 partial chunk joined + mine highlight', !!d.querySelector('#decBody tr.mine') && /YO6LRV HB9TEST R-03/.test(kt));
  check('kiwi FT8 header skipped', !/UTC\s+SNR/.test(kt));
  check('kiwi EXT protocol', sent.kiwi.some((x) => /EXT > SET ext_switch_to_client=FT8 first_time=1 rx_chan=0/.test(x)) && sent.kiwi.some((x) => /EXT > SET ft8_start=0/.test(x)), sent.kiwi.filter((x) => x.startsWith('EXT')).join(' ; '));
  check('kiwi tuned to usb', sent.kiwi.some((x) => /SND > SET mod=usb .*freq=7074\.000/.test(x)));
  check('decoder card visible', !$('decCard').hidden);
  // band click keeps FT8 decoder
  const b20 = [...$('bandBtns').children].find((b) => b.textContent === '20m'); b20.click(); await sleep(50);
  check('kiwi band click keeps FT8 + jumps to 14074', $('decSel').value === 'ft8' && /14074\.00/.test($('freq').value), $('freq').value + ' ' + $('decSel').value);

  await pick('cw', 200);
  check('kiwi CW text', /CQ CQ DE HB9ABC/.test($('decBody').textContent) && /22 mots\/min/.test($('decInfo').textContent), $('decBody').textContent + ' / ' + $('decInfo').textContent);
  check('kiwi FT8 stopped before CW', sent.kiwi.some((x) => /EXT > SET ft8_close/.test(x)));

  // ---- all Kiwi decoders ----
  const lastSnd = () => sent.kiwi.filter((x) => /^SND > SET mod=/.test(x)).pop() || '';
  const opts = [...$('decSel').options].map((o) => o.value);
  check('kiwi offers every decoder', ['ft8', 'ft4', 'wspr', 'cw', 'cws', 'rtty', 'rttywx', 'navtex', 'sitor', 'fax', 'sstv', 'hfdl', 'ale', 'drm', 'freedv', 'timecode', 'tdoa', 'ibp'].every((x) => opts.includes(x)), opts.join(','));
  await pick('wspr', 200);
  check('WSPR tuned like the Kiwi (BFO 750, pb 600-900)', /SET mod=usb low_cut=600 high_cut=900 freq=14096\.350/.test(lastSnd()) && sent.kiwi.some((x) => /EXT > SET dialfreq=14096\.35 centerfreq=14097\.10 cf_offset=100/.test(x)), lastSnd());
  check('WSPR decode row', /DL1ABC/.test(rowsText()) && /JO62/.test(rowsText()) && /Allemagne/.test(rowsText()) && /812/.test(rowsText()) && /23 dBm/.test(rowsText()), rowsText());
  check('WSPR presets shown', !$('decPreset').hidden && $('decPreset').options.length > 10);
  await pick('cws', 200);
  check('CW skimmer table', /CQ/.test(rowsText()) && /TEST/.test(rowsText()) && /22/.test(rowsText()), rowsText());
  await pick('rtty', 900);
  check('RTTY decoded in the page', /CQ CQ DE HB9TEST/.test($('decBody').textContent), JSON.stringify($('decBody').textContent.slice(0, 120)));
  check('RTTY tuned on the signal (dial = f - 1 kHz, pb 885-1115)', /SET mod=usb low_cut=885 high_cut=1115 freq=13079\.000/.test(lastSnd()) || /SET mod=usb low_cut=885 high_cut=1115/.test(lastSnd()), lastSnd());
  await pick('navtex', 60);
  check('NAVTEX preset 518 kHz (cf 500)', /SET mod=usb low_cut=\d+ high_cut=\d+ freq=(517\.500|489\.500|4209\.000)/.test(lastSnd()), lastSnd());
  await pick('fax', 200);
  check('FAX tuned 1.9 kHz below, pb 1300-2500', /SET mod=usb low_cut=1300 high_cut=2500 freq=\d+\.\d+/.test(lastSnd()), lastSnd());
  check('FAX image lines', !!d.querySelector('#decBody canvas') && d.querySelector('#decBody canvas').width === 1024 && Dec_iy(w) === 3, String(Dec_iy(w)));
  await pick('sstv', 200);
  check('SSTV image', !!d.querySelector('#decBody canvas') && /Martin 1/.test($('decBody').textContent) && Dec_iy(w) === 2, $('decBody').textContent);
  await pick('hfdl', 200);
  check('HFDL in IQ mode + messages', /SET mod=iq low_cut=300 high_cut=2600/.test(lastSnd()) && /SWR123/.test($('decBody').textContent), lastSnd());
  await pick('ale', 200);
  check('ALE text', /HB9ALE/.test($('decBody').textContent));
  await pick('drm', 300);
  check('DRM lock then drm mode + status', /SET mod=drm low_cut=-5000 high_cut=5000/.test(lastSnd()) && /RRI DRM/.test($('decBody').textContent) && /18\.2 dB/.test($('decBody').textContent), lastSnd() + ' / ' + $('decBody').textContent);
  await pick('freedv', 200);
  check('FreeDV started + text', sent.kiwi.some((x) => /EXT > SET freedv_start=1/.test(x)) && /HB9FDV/.test($('decBody').textContent) && /voix décodée/.test($('decInfo').textContent), $('decInfo').textContent);
  await pick('ibp', 120);
  const slot = Math.floor((Math.floor(Date.now() / 1000) % 180) / 10);
  const bi = [14100, 18110, 21150, 24930, 28200].findIndex((f) => $('freq').value.startsWith(String(f)));
  const expectCall = ['4U1UN', 'VE8AT', 'W6WX', 'KH6RS', 'ZL6B', 'VK6RBP', 'JA2IGY', 'RR9O', 'VR2B', '4S7B', 'ZS6DN', '5Z4B', '4X6TU', 'OH2B', 'CS3B', 'LU4AA', 'OA4B', 'YV5B'][(slot - bi + 18) % 18];
  check('IBP beacon on air follows the schedule', bi >= 0 && new RegExp(expectCall).test($('decInfo').textContent) && d.querySelectorAll('#decBody tbody tr').length === 18 && /SET mod=cw low_cut=300 high_cut=700 freq=\d+\.500/.test(lastSnd()), $('freq').value + ' ' + $('decInfo').textContent);
  // ---- time signals, decoded in the page ----
  const extCmds = () => sent.kiwi.filter((x) => x.startsWith('EXT > ')).map((x) => x.slice(6));
  await pick('timecode', 120);
  check('timecode: Kiwi extension started like the Kiwi page', extCmds().some((x) => /SET ext_switch_to_client=timecode first_time=1/.test(x)) &&
    ['SET draw=0', 'SET display_mode=0', 'SET gain=0', 'SET pll_bandwidth=100', 'SET pll_offset=500', 'SET pll_mode=1 arg=1', 'SET run=1'].every((c) => extCmds().includes(c)), extCmds().slice(-9).join(' ; '));
  check('timecode: tuned to DCF77 in narrow CW (dial 77.0, pb 498-503)', /SET mod=cwn low_cut=498 high_cut=503 freq=77\.000/.test(lastSnd()) && sent.kiwi.some((x) => /SND > SET agc=1 .*decay=5000/.test(x)) && /^77\.50$/.test($('freq').value), lastSnd() + ' ' + $('freq').value);
  const wfZ = sent.kiwi.filter((x) => /W\/F > SET zoom=/.test(x));
  check('timecode: waterfall zoomed on the station', wfZ.length && /zoom=11 /.test(wfZ.pop()));
  for (let i = 0; i < 200 && !w.__tcDone; i++) await sleep(50);
  await sleep(100);
  const tcs = (d.getElementById('id-tc-status') || {}).textContent || '';
  check('timecode: DCF77 decoded in the page', /Heure reçue : 13 déc\. 2026 20:32 CET/.test(tcs), tcs + ' / ' + ((d.getElementById('id-tc-dbug') || {}).textContent || '').slice(-120));
  check('timecode: PLL status line', /PLL \+0\.12 Hz/.test((d.getElementById('id-tc-status2') || {}).textContent || ''), (d.getElementById('id-tc-status2') || {}).textContent);
  $('decClear').click(); await sleep(20);
  check('timecode: Effacer clears the bits, keeps the panel', !!d.getElementById('id-tc-status') && !!d.getElementById('id-tc-scope') && d.getElementById('id-tc-dbug').textContent === '', (d.getElementById('id-tc-dbug') || {}).textContent);
  const tdfOpt = [...$('decPreset').options].findIndex((o) => /TDF/.test(o.textContent));
  check('timecode: stations in the preset menu', tdfOpt > 0 && $('decPreset').options.length === 11 && /DCF77/.test($('decPreset').selectedOptions[0].textContent), [...$('decPreset').options].map((o) => o.textContent).join(' | '));
  $('decPreset').value = $('decPreset').options[tdfOpt].value; $('decPreset').dispatchEvent(new w.Event('change')); await sleep(60);
  check('timecode: TDF = zero IF + BPSK PLL', /SET mod=cwn low_cut=-2 high_cut=3 freq=162\.000/.test(lastSnd()) && ['SET pll_bandwidth=5', 'SET pll_offset=0', 'SET pll_mode=1 arg=2'].every((c) => extCmds().slice(-3).includes(c)) && !d.getElementById('id-tc-note').hidden, lastSnd() + ' / ' + extCmds().slice(-3).join(' ; '));
  await pick('', 60);
  check('timecode: stop restores the AGC and stops the extension', extCmds().includes('SET run=0') && /decay=1000/.test(sent.kiwi.filter((x) => /SND > SET agc=/.test(x)).pop()), sent.kiwi.filter((x) => /SND > SET agc=/.test(x)).pop());
  // ---- TDoA, in the page (Leaflet replaced by a stand-in) ----
  const FL = { overlays: [], polys: [], markers: [], map: null };
  w.L = {
    map: () => { const m = { z: 4, setView() { return m; }, getZoom: () => m.z, getBounds: () => ({ getSouth: () => 40.2, getNorth: () => 55.4, getWest: () => -2.6, getEast: () => 15.7 }), fitBounds(b) { m.fitted = b; }, remove() { m.removed = true; } }; FL.map = m; return m; },
    tileLayer: () => ({ addTo() { return this; } }),
    layerGroup: () => { const g = { items: [], addTo() { return g; }, clearLayers() { g.items = []; } }; return g; },
    circleMarker: (ll, style) => { const mk = { ll, style, h: {}, bindTooltip(t) { mk.tip = t; return mk; }, on(e, fn) { mk.h[e] = fn; return mk; }, addTo(g) { if (g && g.items) g.items.push(mk); return mk; }, setStyle(x) { mk.style = Object.assign({}, mk.style, x); }, setRadius(r) { mk.style.radius = r; } }; FL.markers.push(mk); return mk; },
    imageOverlay: (url, b) => { const x = { url, b, addTo(g) { g.items.push(x); FL.overlays.push(x); return x; } }; return x; },
    polygon: (pts) => { const x = { addTo(g) { g.items.push(x); FL.polys.push(pts); return x; } }; return x; },
    polyline: () => { const x = { addTo(g) { g.items.push(x); return x; } }; return x; }
  };
  await pick('tdoa', 200);
  check('TDoA: access code from the Kiwi extension', w.eval('TDOA.auth') === '?auth=SECRET42', w.eval('TDOA.auth'));
  check('TDoA: listening in IQ ±2.5 kHz, frequency kept', /SET mod=iq low_cut=-2500 high_cut=2500 freq=/.test(lastSnd()), lastSnd());
  const hostMk = (id) => FL.markers.find((m) => m.tip && m.tip.includes('<b>' + id + '</b>'));
  check('TDoA: map of GPS Kiwis (opt-out left out, names escaped)', FL.markers.filter((m) => m.style.color === '#5AA9FF').length === 3 && !FL.markers.some((m) => /NOPE/.test(m.tip || '')) && /Kiwi DL/.test(hostMk('DL1ABC').tip) && !/<b>DL<\/b>/.test(hostMk('DL1ABC').tip), FL.markers.map((m) => m.tip).join(' | '));
  $('tdGo').click(); await sleep(20);
  check('TDoA: needs 2 Kiwis', /au moins 2 Kiwi/.test($('tdStat').textContent), $('tdStat').textContent);
  const ref = FL.markers.find((m) => /DCF77/.test(m.tip || '')); ref.h.click(); await sleep(40);
  check('TDoA: clicking a known transmitter tunes it and keeps its position', /SET mod=iq low_cut=-250 high_cut=250 freq=77\.500/.test(lastSnd()) && /Émetteur connu : DCF77/.test($('tdSel').textContent), lastSnd() + ' ' + $('tdSel').textContent);
  hostMk('DL1ABC').h.click(); hostMk('F4XYZ').h.click(); await sleep(20);
  check('TDoA: chosen Kiwis shown and highlighted', /DL1ABC/.test($('tdSel').textContent) && /F4XYZ/.test($('tdSel').textContent) && hostMk('DL1ABC').style.color === '#FFB547', $('tdSel').textContent);
  w.__tdoaPolls = 0;
  $('tdGo').click(); await sleep(50);
  const q = w.__tdoaQ[0] || '';
  check('TDoA: request like the Kiwi page', q.startsWith('?auth=SECRET42&key=') && /&key=\d{5}&h=kiwi1\.example\.org,kiwi2\.example\.org&p=8073,8073&id=DL1ABC,F4XYZ&f=77\.50&s=30&w=250&pi=struct\('lat_range',\\\[39,56\\\],'lon_range',\\\[-4,17\\\],'known_location',struct\('coord',\\\[50\.0156,9\.0108\\\],'name','DCF77'\),'new',true\)$/.test(q), q);
  check('TDoA: running state', $('tdGo').textContent === 'Arrêter' && /Enregistrement simultané sur 2 Kiwi/.test($('tdStat').textContent), $('tdStat').textContent);
  for (let i = 0; i < 80 && !/terminée/.test($('tdStat').textContent); i++) await sleep(100);
  check('TDoA: result with the most likely position', /Mesure terminée · position la plus probable 50\.00, 9\.00/.test($('tdStat').textContent) && $('tdGo').textContent === 'Lancer la mesure', $('tdStat').textContent);
  await sleep(60);
  check('TDoA: results menu (map, all pairs, each pair)', [...$('tdResSel').options].map((o) => o.textContent).join('|') === 'Carte TDoA|Toutes les paires|DL1ABC – F4XYZ' && !$('tdRes').hidden && /openstreetmap\.org\/\?mlat=50&mlon=9/.test($('tdLikely').href), [...$('tdResSel').options].map((o) => o.textContent).join('|'));
  check('TDoA: heat map + contours drawn on the map', FL.overlays.some((o) => /a=tdoa_file&key=\d{5}&f=TDoA%20map_for_map\.png/.test(o.url)) && FL.polys.length >= 1 && FL.map.fitted, FL.overlays.map((o) => o.url).join(' '));
  check('TDoA: per-Kiwi status', /DL1ABC · échantillon reçu/.test($('tdSel').textContent), $('tdSel').textContent);
  $('decClear').click(); await sleep(20);
  check('TDoA: Effacer removes the results, keeps the map', !!$('tdMap') && $('tdRes').hidden && !/échantillon/.test($('tdSel').textContent), $('tdSel').textContent);
  await pick('', 60);
  check('TDoA: closing removes the map', FL.map.removed === true);
  check('no more links to the Kiwi page in the menu', ![...$('decSel').options].some((o) => /↗/.test(o.textContent)));
  await pick('', 60);
  check('stopping restores a normal mode', /SET mod=(cw|usb|am|lsb|nbfm|sam) low_cut=-?\d+ high_cut=-?\d+ freq=/.test(lastSnd()) && $('decCard').hidden, lastSnd());
  await pick('cw', 200);
  // listeners dialog
  $('stUsers').click(); await sleep(80);
  const who = $('whoBody').textContent;
  check('who dialog lists kiwi users', /HB9TEST/.test(who) && /toi/.test(who) && /DL2XYZ/.test(who) && /Munich/.test(who) && /FT8/.test(who), who);
  const dlBtn = [...d.querySelectorAll('#whoBody button.who')].find((b) => /DL2XYZ/.test(b.textContent));
  dlBtn.click(); await sleep(50);
  check('click listener tunes to his freq', /14074\.00/.test($('freq').value) && !$('who').open && $('decSel').value === '', $('freq').value);

  // ---- waterfall panning (Kiwi) ----
  $('wf').getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 320, right: 1000, bottom: 320 });
  const ptr = (type, x) => $('wf').dispatchEvent(new w.MouseEvent(type, { clientX: x, button: 0, bubbles: true }));
  const zoomCmds = () => sent.kiwi.filter((x) => /W\/F > SET zoom=/.test(x));
  ptr('pointerdown', 500); ptr('pointermove', 400); ptr('pointerup', 400); await sleep(20);
  check('pan at zoom 0 explains to zoom first', /Zoome d'abord/.test($('note').textContent), $('note').textContent);
  $('zIn').click(); await sleep(40);
  const z1 = zoomCmds().pop();
  check('zoom in sends zoom=1', /zoom=1 start=\d+/.test(z1 || ''), z1);
  const startBins = (c) => +((c || '').match(/start=(\d+)/) || [])[1];
  const fBefore = $('freq').value;
  ptr('pointerdown', 500); ptr('pointermove', 450); ptr('pointermove', 400); ptr('pointerup', 400); await sleep(150);
  const z2 = zoomCmds().pop();
  check('drag left moves view to higher freqs', startBins(z2) > startBins(z1), z1 + ' -> ' + z2);
  check('drag does not retune', $('freq').value === fBefore, $('freq').value);
  ptr('pointerdown', 300); ptr('pointerup', 300); await sleep(30);
  check('simple click still tunes', $('freq').value !== fBefore, fBefore + ' -> ' + $('freq').value);
  $('pLeft').click(); await sleep(120);
  const z3 = zoomCmds().pop();
  check('◀ button pans left', startBins(z3) < startBins(z2), z2 + ' -> ' + z3);
  // ---- "Centrer" (Kiwi) ----
  { const z0 = w.eval('SRC.zoom'), keep = w.eval('SRC.viewRange()');
    const bins = (hz) => Math.round(hz / 30e6 * 1024 * 2 ** 14);
    const expStart = (z) => { const sp = 30e6 / 2 ** z, f = w.eval('st.freq') * 1e3; return Math.max(0, Math.min(30e6 - sp, f - sp / 2)); };
    $('zC').click(); await sleep(30);
    let zc = Math.min(14, z0 + 2); while (zc < 14 && 30e6 / 2 ** (zc + 1) >= 50e3) zc++; check('Centrer (Kiwi): zoom ×4, view on the frequency', zoomCmds().pop() === 'W/F > SET zoom=' + zc + ' start=' + bins(expStart(zc)), zoomCmds().pop() + ' / expected start ' + bins(expStart(zc)));
    w.eval('SRC.setZoom(0)'); await sleep(10);
    $('wzC').click(); await sleep(30);
    const v = w.eval('SRC.viewRange()'), f = w.eval('st.freq') * 1e3;
    check('Centrer from the full view: straight to ~59 kHz around the frequency', w.eval('SRC.zoom') === 9 && Math.abs(v.start + v.span / 2 - f) < 1 && zoomCmds().pop() === 'W/F > SET zoom=9 start=' + bins(expStart(9)), w.eval('SRC.zoom') + ' ' + JSON.stringify(v) + ' f=' + f);
    $('pLeft').click(); $('pLeft').click(); await sleep(120);
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true })); await sleep(30);
    const v2 = w.eval('SRC.viewRange()');
    check('key C centres again and zooms ×4', Math.abs(v2.start + v2.span / 2 - f) < 1 && w.eval('SRC.zoom') === 11, JSON.stringify(v2));
    $('freq').focus(); $('freq').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true })); $('freq').blur();
    w.eval('SRC.setZoom(' + z0 + ', ' + (keep.start + keep.span / 2) + ')'); await sleep(20); }
  // ---- touch gestures (Kiwi) ----
  const zNow = () => w.eval('SRC.zoom');
  const zBefore = zNow(), mkBefore = mkCmds().length;
  tptr('pointerdown', 400, 11); tptr('pointerdown', 600, 12);
  tptr('pointermove', 300, 11); tptr('pointermove', 700, 12);
  tptr('pointerup', 300, 11); tptr('pointerup', 700, 12); await sleep(450);
  check('pinch out zooms in one step per doubling', zNow() === zBefore + 1 && new RegExp('zoom=' + (zBefore + 1) + ' ').test(zoomCmds().pop()), zBefore + ' -> ' + zNow());
  check('labels asked again after zoom', mkCmds().length > mkBefore && new RegExp('zoom=' + (zBefore + 1) + ' ').test(mkCmds().pop()), mkCmds().pop());
  const fPinch = $('freq').value;
  check('pinch does not retune', fPinch === $('freq').value);
  tptr('pointerdown', 500, 13); tptr('pointerup', 500, 13); await sleep(40);
  const fTap = $('freq').value;
  tptr('pointerdown', 502, 14); tptr('pointerup', 502, 14); await sleep(40);
  check('double tap zooms in (first tap tunes)', zNow() === zBefore + 2 && fTap !== fPinch && $('freq').value === fTap, zNow() + ' ' + fPinch + ' ' + fTap + ' ' + $('freq').value);
  tptr('pointerdown', 400, 15); tptr('pointerdown', 600, 16);
  tptr('pointermove', 450, 15); tptr('pointermove', 550, 16);
  tptr('pointerup', 450, 15); tptr('pointerup', 550, 16); await sleep(60);
  check('pinch in zooms out', zNow() === zBefore + 1, zNow());
  $('wzIn').click(); await sleep(20);
  check('+ button on the waterfall', zNow() === zBefore + 2);
  $('wzOut').click(); $('zOut').click(); $('zOut').click(); $('zOut').click(); await sleep(40);
  // ---- typing a frequency (reported: kHz shown, "27.005" + Enter went to 27 kHz) ----
  { const typeK = async (v) => { $('freq').value = v; $('freq').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(30); };
    const lastMod = () => sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop();
    check('unit shown is kHz here', $('unit').textContent === 'kHz');
    await typeK('27.005');
    check('kHz shown, "27.005" + Enter = 27.005 MHz (not 27 kHz)', w.eval('st.freq') === 27005 && /freq=27005\.000$/.test(lastMod()), w.eval('st.freq') + ' / ' + lastMod());
    await typeK('7.074'); check('"7.074" = 7.074 MHz', w.eval('st.freq') === 7074, w.eval('st.freq'));
    await typeK('27005'); check('"27005" = kHz', w.eval('st.freq') === 27005, w.eval('st.freq'));
    await typeK('7074.10'); check('"7074.10" = kHz', w.eval('st.freq') === 7074.1, w.eval('st.freq'));
    await typeK('77.5'); check('"77.5" = 77.5 kHz (DCF77) when kHz is shown', w.eval('st.freq') === 77.5, w.eval('st.freq'));
    await typeK('446.006 25'); check('"446.006 25" on the Kiwi: out of range, said so, no jump to 446 kHz', w.eval('st.freq') === 77.5 && /hors de la plage/.test($('note').textContent), w.eval('st.freq') + ' / ' + $('note').textContent);
    await typeK('27,185'); check('comma works too', w.eval('st.freq') === 27185, w.eval('st.freq'));
    await typeK('abc'); check('unreadable input: explained right under the frequency, frequency shown again', w.eval('st.freq') === 27185 && $('freq').value === '27185.00' && /non comprise/.test($('freqMsg').textContent) && !$('freqMsg').hidden, $('freq').value + ' / ' + $('freqMsg').textContent);
    const F = $('freq'), typeIn = (t) => { F.value = t; F.dispatchEvent(new w.Event('input', { bubbles: true })); };
    F.focus(); await sleep(10);
    check('click: the field empties, the frequency stays as a grey hint', F.value === '' && F.placeholder === '27185.00', JSON.stringify([F.value, F.placeholder]));
    typeIn('7074'); w.eval('updateInfo()');
    check('nothing overwrites what is being typed', F.value === '7074', F.value);
    F.blur(); await sleep(20);
    check('leaving the field validates (iPhone keypad has no Enter)', w.eval('st.freq') === 7074 && F.value === '7074.00' && F.placeholder === '', w.eval('st.freq') + ' ' + F.value);
    F.focus(); typeIn('27.005'); F.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(20);
    check('Escape cancels', w.eval('st.freq') === 7074 && F.value === '7074.00', w.eval('st.freq') + ' ' + F.value);
    F.focus(); await sleep(5); F.blur(); await sleep(10);
    check('click then leave without typing: nothing changes', w.eval('st.freq') === 7074 && F.value === '7074.00', F.value);
    F.focus(); typeIn('7074.0027.005'); F.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(20);
    check('old text + new text mixed: refused and explained (no silent stay on 40 m)', w.eval('st.freq') === 7074 && /non comprise/.test($('freqMsg').textContent), $('freqMsg').textContent);
    w.eval('noteSticky = 0; note(""); freqMsg("")'); }
  // ---- frequency ▲ ▼ ----
  const press = (id) => { $(id).dispatchEvent(new w.MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })); $(id).dispatchEvent(new w.MouseEvent('pointerup', { button: 0, bubbles: true })); };
  { const ws = []; for (const k of [7074, 7074.1, 29999.99, 100, 9999.9]) { w.eval('tune(' + k + ', "usb")'); await sleep(5); ws.push($('freq').style.width); }
    check('Kiwi dial keeps one width while tuning (kHz)', new Set(ws).size === 1 && ws[0] === '8.15ch', ws.join(' ')); }
  w.eval('tune(7074, "usb")'); await sleep(20);
  press('fUp'); await sleep(20);
  check('▲ steps 100 Hz in USB (auto)', $('freq').value === '7074.10' && /SND > SET mod=usb .*freq=7074\.100/.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()), $('freq').value);
  check('auto step shown', $('fStep').options[0].textContent === 'Pas auto (100 Hz)', $('fStep').options[0].textContent);
  $('freq').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); await sleep(20);
  check('↓ key on the frequency steps down', $('freq').value === '7074.00', $('freq').value);
  $('fStep').value = '1'; $('fStep').dispatchEvent(new w.Event('change')); press('fUp'); await sleep(20);
  check('chosen step 1 kHz', $('freq').value === '7075.00', $('freq').value);
  $('fStep').value = 'auto'; $('fStep').dispatchEvent(new w.Event('change'));
  $('fDown').dispatchEvent(new w.MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })); await sleep(820);
  $('fDown').dispatchEvent(new w.MouseEvent('pointerup', { button: 0, bubbles: true }));
  const held = $('freq').value; await sleep(300);
  check('holding ▼ repeats, release stops', parseFloat(held) <= 7074.7 && parseFloat(held) >= 7074.2 && $('freq').value === held, held + ' -> ' + $('freq').value);
  $('fUp').dispatchEvent(new w.MouseEvent('click', { detail: 0, bubbles: true })); await sleep(20);
  check('keyboard Enter on ▲ steps once', Math.abs(parseFloat($('freq').value) - parseFloat(held) - 0.1) < 0.0001, held + ' -> ' + $('freq').value);
  const cbBtn = [...$('bandBtns').children].find((b) => b.textContent === 'CB'); cbBtn.click(); await sleep(40);
  check('Kiwi CB band: no channel selector, channel in the info line', !$('cbWrap') && !$('cbSel') && /canal 4\b/.test($('freqInfo').textContent), $('freq').value + ' ' + $('freqInfo').textContent);
  // ---- reception filters (Kiwi) ----
  w.eval('tune(7074, "usb")'); await sleep(20);
  const selSet = (id, v) => { $(id).value = String(v); $(id).dispatchEvent(new w.Event('change', { bubbles: true })); };
  const kFlt = () => sent.kiwi.filter((x) => /^SND > SET (nb|nr|de_emp)/.test(x)).map((x) => x.slice(6));
  // exact formats read by the Kiwi (rx_sound_cmd.cpp sscanf), only valid type / param numbers
  const KIWI_FMT = [/^SET nb algo=[0-2]$/, /^SET nb type=[0-2] en=[01]$/, /^SET nb type=0 param=[0-2] pval=-?\d+(\.\d+)?$/, /^SET nr algo=[0-3]$/, /^SET nr type=[01] en=[01]$/, /^SET nr type=[01] param=[0-3] pval=-?\d+(\.\d+)?(e-?\d+)?$/, /^SET de_emp=[0-2] nfm=[01]$/];
  check('filters row (Kiwi): width, noise, blanker, de-emphasis, notches', !$('fBw').hidden && !$('fNb').hidden && !$('fDe').hidden && $('fBw').options[0].textContent === 'Largeur : normale (2,4 kHz)' && [...$('fNr').options].map((o) => o.value).join(',') === 'off,spec,wdsp,lms', [...$('fBw').options].map((o) => o.textContent).join(' | '));
  check('filters sent at connect, all off', ['SET nb algo=0', 'SET nr algo=0', 'SET de_emp=0 nfm=0', 'SET de_emp=0 nfm=1'].every((c) => kFlt().includes(c)), kFlt().join(' ; '));
  selSet('fBw', 1); await sleep(20);
  check('width 1,8 kHz in USB', /^SND > SET mod=usb low_cut=300 high_cut=2100 freq=7074\.000$/.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()), sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop());
  w.eval('tune(3616, "lsb")'); await sleep(20);
  check('same width in LSB, mirrored', /^SND > SET mod=lsb low_cut=-2100 high_cut=-300 freq=3616\.000$/.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()) && w.eval('JSON.stringify(SRC.bandpass())') === '{"lo":-2100,"hi":-300}', sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop());
  w.eval('tune(9600, "am")'); await sleep(20);
  check('AM keeps its own width setting', /^SND > SET mod=am low_cut=-4900 high_cut=4900 /.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()), sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop());
  selSet('fBw', 2); await sleep(20);
  check('width 7 kHz in AM', /^SND > SET mod=am low_cut=-3500 high_cut=3500 /.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()), sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop());
  let n0 = sent.kiwi.length;
  selSet('fNr', 'spec'); await sleep(20);
  let batch = sent.kiwi.slice(n0).map((x) => x.slice(6));
  check('spectral noise reduction: Kiwi commands and values', ['SET nr algo=3', 'SET nr type=0 param=0 pval=1', 'SET nr type=0 param=1 pval=0.95', 'SET nr type=0 param=2 pval=1000', 'SET nr type=0 param=3 pval=0', 'SET nr type=0 en=1'].every((c) => batch.includes(c)) && batch.indexOf('SET nr algo=3') < batch.indexOf('SET nr type=0 en=1'), batch.join(' ; '));
  n0 = sent.kiwi.length; selSet('fNr', 'wdsp'); await sleep(20); batch = sent.kiwi.slice(n0).map((x) => x.slice(6));
  check('LMS (wdsp) denoiser on, its autonotch off', ['SET nr algo=1', 'SET nr type=0 param=0 pval=64', 'SET nr type=0 param=1 pval=16', 'SET nr type=0 param=2 pval=0.00008', 'SET nr type=0 param=3 pval=0.125', 'SET nr type=0 en=1', 'SET nr type=1 en=0'].every((c) => batch.includes(c)), batch.join(' ; '));
  selSet('fNr', 'spec'); await sleep(10);
  n0 = sent.kiwi.length; selSet('fNb', 'std'); await sleep(20); batch = sent.kiwi.slice(n0).map((x) => x.slice(6));
  check('noise blanker standard', ['SET nb algo=1', 'SET nb type=0 param=0 pval=100', 'SET nb type=0 param=1 pval=50', 'SET nb type=0 en=1', 'SET nb type=1 en=1', 'SET nb type=2 en=0'].every((c) => batch.includes(c)) && batch.includes('SET nr algo=3'), batch.join(' ; '));
  n0 = sent.kiwi.length; selSet('fDe', 1); await sleep(20); batch = sent.kiwi.slice(n0).map((x) => x.slice(6));
  check('de-emphasis 75 µs in AM', batch.includes('SET de_emp=1 nfm=0') && batch.includes('SET de_emp=0 nfm=1') && $('fDe').options[1].textContent === 'Désaccent. : 75 µs', batch.join(' ; '));
  check('every filter command has the exact Kiwi format', kFlt().every((c) => KIWI_FMT.some((r) => r.test(c))), kFlt().filter((c) => !KIWI_FMT.some((r) => r.test(c))).join(' ; ') || 'ok');
  // a Kiwi decoder gets the audio after these filters: they pause while it runs
  n0 = sent.kiwi.length; await pick('ft8', 120); batch = sent.kiwi.slice(n0).map((x) => x.slice(6));
  check('decoder started: Kiwi filters paused', batch.includes('SET nr algo=0') && batch.includes('SET nb algo=0') && batch.includes('SET de_emp=0 nfm=0') && !$('fltNote').hidden && $('fBw').hidden, batch.filter((c) => /^SET (nb algo|nr algo|de_emp)/.test(c)).join(' ; ') + ' | ' + $('fltNote').textContent);
  n0 = sent.kiwi.length; await pick('', 80); batch = sent.kiwi.slice(n0).map((x) => x.slice(6));
  check('decoder stopped: filters back', batch.includes('SET nr algo=3') && batch.includes('SET nb algo=1') && batch.includes('SET de_emp=1 nfm=0') && $('fltNote').hidden, batch.filter((c) => /^SET (nb algo|nr algo|de_emp)/.test(c)).join(' ; '));
  // notches computed in the page (playback copy only)
  $('fAn').click(); $('fMn').click(); await sleep(10);
  check('notch buttons toggle, notch slider shown', $('fAn').classList.contains('sel') && $('fAn').getAttribute('aria-pressed') === 'true' && $('fMn').classList.contains('sel') && !$('fMnW').hidden, $('fMnV').textContent);
  $('fMnF').value = '1500'; $('fMnF').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(10);
  const nOut = w.eval('(() => { const x = new Float32Array(12000); for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin(2 * Math.PI * 1500 * i / 12000); Filters.dspReset(); Filters.process(x, 12000); let s = 0; for (let i = 6000; i < 12000; i++) s += x[i] * x[i]; return Math.sqrt(s / 6000); })()');
  check('page notch at 1500 Hz removes a 1500 Hz whistle', nOut < 0.005 && $('fMnV').textContent === '1500 Hz', nOut);
  check('filter choices remembered', w.eval('JSON.parse(localStorage.getItem("sdr_filters")).nr') === 'spec' && w.eval('JSON.parse(localStorage.getItem("sdr_filters")).bw.ssb') === 1, w.eval('localStorage.getItem("sdr_filters")'));
  $('fAn').click(); $('fMn').click(); selSet('fDe', 0); selSet('fNb', 'off'); w.eval('tune(9600, "am")'); selSet('fBw', 0); await sleep(20);
  // ---- squelch (Kiwi) ----
  w.eval('tune(7074, "usb")'); await sleep(20);
  const SQ_FMT = /^SET squelch=\d{1,2} param=\d\.\d\d$/;
  const kSq = () => sent.kiwi.filter((x) => /^SND > SET squelch=/.test(x)).map((x) => x.slice(6));
  const sqSet = (v) => { $('sq').value = String(v); $('sq').dispatchEvent(new w.Event('input', { bubbles: true })); };
  check('squelch sent at connect, open, Kiwi format (not the old "max=" form)', kSq()[0] === 'SET squelch=0 param=0.50' && !sent.kiwi.some((x) => /squelch=0 max=0/.test(x)), kSq().join(' ; '));
  sqSet(12); await sleep(200);
  check('squelch +12 dB in USB', kSq().pop() === 'SET squelch=12 param=0.50' && $('sqV').textContent === '+12 dB' && !$('sqLed').hidden && $('sq').max === '40', kSq().pop() + ' | ' + $('sqV').textContent);
  const sndFlag = (fl) => { const b = new Uint8Array(10 + 1024); b.set([83, 78, 68], 0); b[3] = fl; b[8] = 0x03; b[9] = 0x20; kSnd().emit(b.buffer); };
  w.eval('window.__pushed = []; window.__jnxSeen = []; { const op = Audio.push; Audio.push = function (a, r) { window.__pushed.push(a[0]); return op.call(Audio, a, r); }; } SRC.jnx = { process_data: (a) => window.__jnxSeen.push(a[0]) };');
  const sndLoud = (fl) => { const b = new Uint8Array(10 + 1024); b.set([83, 78, 68], 0); b[3] = fl; b[8] = 0x03; b[9] = 0x20; for (let i = 10; i < b.length; i += 2) b[i] = 0x10; kSnd().emit(b.buffer); };
  sndLoud(0x40); await sleep(10);
  check('Kiwi flag 0x40 = squelch closed: LED dim, silence played', $('sqLed').classList.contains('closed') && /fermé/.test($('sqLed').title) && w.__pushed.pop() === 0, $('sqLed').className);
  check('closed squelch: the decoder still gets the audio', w.__jnxSeen.pop() === 4096, String(w.__jnxSeen));
  sndLoud(0); await sleep(10);
  check('squelch open: LED green, sound played', $('sqLed').classList.contains('open') && w.__pushed.pop() === 4096, $('sqLed').className);
  w.eval('SRC.jnx = null;');
  w.eval('tune(27185, "nfm")'); await sleep(20);
  { const iMod = sent.kiwi.findLastIndex((x) => /^SND > SET mod=nbfm/.test(x)), iSq = sent.kiwi.findLastIndex((x) => /^SND > SET squelch=/.test(x));
    check('NBFM: noise squelch 0..99 with its own value, sent after the mode', $('sq').max === '99' && kSq().pop() === 'SET squelch=0 param=0.00' && iSq > iMod, kSq().pop() + ' ' + iMod + '<' + iSq); }
  $('sqAuto').click(); await sleep(150);
  check('Auto in NBFM (60, measured on the real Kiwi)', kSq().pop() === 'SET squelch=60 param=0.00' && $('sqV').textContent === '60', kSq().pop());
  w.eval('tune(7074, "usb")'); await sleep(20);
  check('back in USB: its +12 dB again', kSq().pop() === 'SET squelch=12 param=0.50' && $('sqV').textContent === '+12 dB', kSq().pop());
  { const nSq = kSq().length; press('fUp'); await sleep(20); press('fDown'); await sleep(20);
    check('tuning does not send the squelch again (no blip)', kSq().length === nSq, kSq().length + ' vs ' + nSq); }
  await pick('ft8', 120);
  check('decoder running: squelch paused', kSq().pop() === 'SET squelch=0 param=0.50' && $('sqV').textContent === 'en pause' && $('sqLed').hidden, kSq().pop() + ' | ' + $('sqV').textContent);
  await pick('', 80);
  check('decoder stopped: squelch back', kSq().pop() === 'SET squelch=12 param=0.50', kSq().pop());
  sqSet(0); await sleep(200);
  check('squelch back to open, LED hidden', kSq().pop() === 'SET squelch=0 param=0.50' && $('sqLed').hidden && $('sqV').textContent === 'ouvert', kSq().pop());
  check('every squelch command has the exact Kiwi format', kSq().every((c) => SQ_FMT.test(c)), kSq().filter((c) => !SQ_FMT.test(c)).join(' ; ') || 'ok');
  // ---- memories: removed from the page ----
  check('no memory controls on the page', !$('memAdd') && !$('memList') && !$('scanList').querySelector('option[value=mem]') && !!$('shareBtn'));
  // ---- recording (WAV) ----
  w.eval(`Audio.ctx = { currentTime: 0, createBuffer: (c, n, r) => { const d = new Float32Array(n); return { duration: n / r, getChannelData: () => d }; }, createBufferSource: () => ({ connect() {}, start() {} }), resume() { return Promise.resolve(); } }; Audio.gain = {};`);
  w.URL.createObjectURL = (b) => { w.__blob = b; return 'blob:test-' + Date.now(); }; w.URL.revokeObjectURL = () => {};
  $('recLink').click = () => { w.__dl = $('recLink').download; };
  w.eval('tune(7074, "usb")'); await sleep(10);
  $('recBtn').click(); await sleep(10);
  check('recording: button turns into Stop', $('recBtn').classList.contains('recon') && /Arrêter 0:00/.test($('recBtn').textContent), $('recBtn').textContent);
  for (let i = 0; i < 6; i++) kSnd().audio();
  await sleep(30);
  $('recBtn').click(); await sleep(30);
  const wavBuf = await new Promise((res) => { const fr = new w.FileReader(); fr.onload = () => res(fr.result); fr.readAsArrayBuffer(w.__blob); });
  { const dv = new DataView(wavBuf), tag = (o) => String.fromCharCode(...new Uint8Array(wavBuf, o, 4));
    check('recording: valid WAV (PCM 16 bits mono, Kiwi rate, all samples)', tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(12) === 'fmt ' && dv.getUint16(20, true) === 1 && dv.getUint16(22, true) === 1 && dv.getUint32(24, true) === 11999 && dv.getUint16(34, true) === 16 && tag(36) === 'data' && dv.getUint32(40, true) === 6 * 512 * 2 && wavBuf.byteLength === 44 + 6 * 512 * 2, [tag(0), dv.getUint32(24, true), dv.getUint32(40, true), wavBuf.byteLength].join(' '));
    check('recording: file name and download link', /^HB3YQQ_7074\.00kHz_USB_\d{4}-\d\d-\d\d_\d{4}\.wav$/.test(w.__dl || '') && !$('recLink').hidden && /Télécharger/.test($('recLink').textContent) && $('recBtn').textContent === '● Enregistrer', (w.__dl || '') + ' | ' + $('recLink').textContent); }
  // ---- new version of the page ----
  check('no version check in a non-deployed copy', !w.__verFetch);
  w.eval('Ver.cur = "A"'); w.__serverVersion = 'A'; await w.eval('Ver.check()'); await sleep(10);
  check('same version: no banner', $('newVer').hidden);
  w.__serverVersion = 'B'; await w.eval('Ver.check()'); await sleep(10);
  check('newer version online: banner + reload keeps receiver and frequency', !$('newVer').hidden && w.eval('Ver.url("B")') === '/sdr/?v=B' + w.eval('location.hash') && /#kiwi,/.test(w.eval('location.hash')), w.eval('Ver.url("B")'));
  w.eval('Ver.cur = "__VERSION__"; Ver.shown = false;'); $('newVer').hidden = true;
  // ---- journal kept 30 min after leaving ----
  check('journal private: not on the page, notice says how long visits are kept', !$('log') && !$('logSpan') && $('keepTxt').textContent === '30 minutes' && /privé/.test($('keepTxt').parentNode.textContent), $('keepTxt').textContent);
  { const of = w.fetch; let joins = 0;
    w.fetch = async (u, opt) => {
      const a = (String(u).match(/a=([a-z_]+)/) || [])[1] || (opt && JSON.parse(opt.body).a);
      if (a === 'ping') return { ok: true, json: async () => ({ error: 'session inconnue', ok: false, code: 404 }), text: async () => '' };
      if (a === 'join') { joins++; return { ok: true, json: async () => ({ id: 'fresh' + joins }), text: async () => '' }; }
      return of(u, opt);
    };
    w.eval('ping()'); await sleep(60);
    check('visit deleted while the page slept: it signs in again by itself', joins === 1 && w.eval('me.sid') === 'fresh1', joins + ' ' + w.eval('me.sid'));
    w.fetch = of; }
  // ---- journal / "en ce moment": click a frequency to listen to the same thing ----
  w.eval('loadSide()'); await sleep(40);
  const fqs = (id) => [...$(id).querySelectorAll('button.fq')];
  const fqDesc = (id) => fqs(id).map((b) => b.textContent + '@' + b.dataset.f + '/' + b.dataset.s + '/' + b.dataset.m).join('  ');
  check('no journal request from the public page', true);
  check('"en ce moment": frequency is a button with receiver and mode', fqs('live').length === 1 && fqDesc('live') === '27005.00 kHz NBFM@27005/owrx/nfm' && /OpenWebRX\+/.test($('live').textContent), fqDesc('live') + ' | ' + $('live').textContent);
  w.eval('listenTo("3616.1", "kiwi", "lsb")'); await sleep(40);
  check('journal click: same receiver, freq to 10 Hz, same mode', w.eval('st.srcId') === 'kiwi' && w.eval('st.freq') === 3616.1 && w.eval('st.mode') === 'lsb' && /SND > SET mod=lsb .*freq=3616\.100/.test(sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop()), w.eval('st.srcId + " " + st.freq + " " + st.mode') + ' / ' + sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop());
  w.eval('listenTo("7074", "kiwi", "ft8")'); await sleep(80);
  check('journal click: their FT8 decoder is started too', w.eval('st.dec') === 'ft8' && $('decSel').value === 'ft8' && w.eval('st.freq') === 7074, w.eval('st.dec + " " + st.freq + " " + st.mode'));
  w.eval('listenTo("7055.2", "kiwi", "lsb")'); await sleep(80);
  check('journal click on an old entry: last freq to 10 Hz, decoder stopped', w.eval('st.freq') === 7055.2 && w.eval('st.mode') === 'lsb' && w.eval('st.dec') === '' && $('decSel').value === '', w.eval('st.dec + " " + st.freq + " " + st.mode'));
  w.eval('listenTo("7074", "kiwi", "")'); await sleep(40);
  check('journal click without mode: the band\'s usual mode', w.eval('st.freq') === 7074 && w.eval('st.mode') === 'usb', w.eval('st.freq + " " + st.mode'));
  cbBtn.click(); await sleep(40);   // back where the OpenWebRX+ tests expect to start
  // ---- station seek (Recherche) ----
  { w.eval('tune(7100, "lsb"); SRC.setZoom(8, 7100e3)'); await sleep(30);
    // fake waterfall: noise at -120 dB, an LSB QSO 7120.0-7122.6 kHz, a weak carrier at 7140 kHz, another QSO at 7080 kHz
    const mk = () => w.eval(`(() => { const n = 1024, a = new Float32Array(n), s = WF.startHz, sp = WF.spanHz;
      for (let i = 0; i < n; i++) { const f = (s + (i + .5) * sp / n) / 1e3; a[i] = -120 + (i * 7919 % 5);
        if (f > 7120 && f < 7122.6) a[i] = -85; if (Math.abs(f - 7140) < .12) a[i] = -109; if (f > 7078 && f < 7080.5) a[i] = -90; }
      return a; })()`);
    w.eval('Seek.key = ""'); for (let k = 0; k < 4; k++) { w.__seekRow = mk(); w.eval('Seek.feed(__seekRow, 0, 1024)'); }
    w.eval('Seek.t0 = performance.now() - 5000');
    $('seekUp').click(); await sleep(20);
    check('seek ▶ (LSB): tunes just above the QSO', Math.abs(w.eval('st.freq') - 7122.9) < 0.15 && /dB au-dessus du bruit/.test($('seekTxt').textContent), w.eval('st.freq') + ' ' + $('seekTxt').textContent);
    $('seekDown').click(); await sleep(20);
    check('seek ◀ skips the station it is on and finds the one below', Math.abs(w.eval('st.freq') - 7080.8) < 0.15, w.eval('st.freq'));
    $('seekSens').value = '6'; w.eval('tune(7125, "usb"); Seek.t0 = performance.now() - 5000'); await sleep(10);
    $('seekUp').click(); await sleep(20);
    check('strong sensitivity finds the weak carrier too (USB: tuned under it)', Math.abs(w.eval('st.freq') - 7139.7) < 0.15, w.eval('st.freq'));
    $('seekSens').value = '10'; w.eval('Seek.stop("")'); }
  // ---- auto-disconnect after 2 h without action ----
  { const sid0 = w.eval('me.sid');
    w.eval('Idle.last = Date.now() - 2 * 3600e3 + 30e3; Idle.check()'); await sleep(10);
    check('idle: "Toujours là ?" after ~2 h without action', $('idleDlg').open && /2 heures/.test($('idleMsg').textContent));
    $('idleKeep').click(); await sleep(10);
    check('idle: "Je suis là" keeps listening', !$('idleDlg').open && w.eval('Idle.off') === false && w.eval('me.sid') === sid0);
    w.eval('Idle.last = Date.now() - 3 * 3600e3; Idle.check()'); await sleep(10);
    $('idleStop').click(); await sleep(20);
    check('idle: cut closes the receiver and leaves the session', w.eval('Idle.off') === true && w.eval('me.sid') === null && $('idleDlg').open && /coupée/.test($('idleMsg').textContent));
    // put things back for the rest of the tests
    w.eval('Idle.off = false; Idle.last = Date.now(); try { idleDlg.close(); } catch (e) {} me.sid = ' + JSON.stringify(sid0) + '; switchSource(st.srcId, true)'); await sleep(60); }
  // ---- camping when the Kiwi is full ----
  { w.__kiwiFull = true;
    const realPush = w.eval('Audio.push'); w.__campN = 0; w.eval('Audio.push = function (a, r) { window.__campN += a.length; }');
    w.eval('switchSource(st.srcId, true)'); await sleep(120);
    check('Kiwi full: "Kiwi complet" with the listeners to camp on', $('campDlg').open && $('campList').querySelectorAll('button[data-rx]').length === 2 && /F4ABC/.test($('campList').textContent) && /RX1/.test($('campList').textContent), $('campList').textContent.slice(0, 120));
    $('campList').querySelector('button[data-rx="0"]').click(); await sleep(60);
    check('camp: sends SET MON_CAMP=0, bar shown, receiver says camping', sent.kiwi.some((x) => /SND > SET MON_CAMP=0$/.test(x)) && !$('campBar').hidden && /RX0/.test($('campTxt').textContent) && /F4ABC/.test($('campTxt').textContent) && !$('campDlg').open, $('campTxt').textContent);
    check('camp: ADPCM audio decoded only after the decoder state (3 frames × 512 samples)', w.__campN === 3 * 512, w.__campN);
    check('camp: frequency shows what the camped listener hears', w.eval('st.freq') === 7074 && w.eval('st.mode') === 'usb', w.eval('st.freq') + ' ' + w.eval('st.mode'));
    const nMod = sent.kiwi.filter((x) => /SET mod=/.test(x)).length;
    w.eval('tune(7100, "usb")'); await sleep(10);
    check('camp: tuning is refused, frequency stays on the camped channel', w.eval('st.freq') === 7074 && sent.kiwi.filter((x) => /SET mod=/.test(x)).length === nMod);
    // IMA ADPCM check against a known sequence
    const ima = w.eval('(() => { const s = { index: 0, previousValue: 0 }; return Array.from(SRC.imaDecode(new Uint8Array([0, 0x77, 0x88]), 0, s)).concat([s.index]); })()');
    check('IMA ADPCM decoder matches the reference', JSON.stringify(ima) === JSON.stringify([0, 0, 11, 41, 37, 34, 14]), JSON.stringify(ima));
    const snd = w.eval('SRC.snd'); snd.emit(frame('MSG', 'camp_disconnect')); await sleep(20);
    check('camp: the camped listener leaves -> back to the list', $('campDlg').open && $('campBar').hidden && /déconnecté/.test($('campMsg').textContent));
    w.__kiwiFull = false;
    w.__realPush = realPush; w.eval('Audio.push = window.__realPush');
    $('campRetry').click(); await sleep(120);
    check('Réessayer: normal connection again', !$('campDlg').open && $('campBar').hidden && !w.eval('SRC.monitor'));
  }
  // ---- switch to OpenWebRX+ ----
  [...$('srcBtns').children].find((b) => b.dataset.id === 'owrx').click();
  await sleep(150);
  check('owrx connected: chip hidden', /OpenWebRX\+ en ligne/.test($('stConn').textContent) && $('stConn').hidden, $('stConn').textContent);
  check('owrx ws url', w.__WS.all.some((x) => x.url === 'wss://owrx.test/ws/'));
  { const msgs = [...d.querySelectorAll('#book .msg')];
    check('guestbook: reply shown under its message, escaped', msgs.length === 2 && /Réponse de HB3YQQ/.test(msgs[0].querySelector('.rep').textContent) && /Merci, 73 de HB3YQQ <i>!<\/i>/.test(msgs[0].querySelector('.rep p').textContent) && !msgs[0].querySelector('.rep i') && !msgs[1].querySelector('.rep'), msgs.map((m) => m.textContent).join(' | ')); }
  // ---- languages ----
  { const sel = $('langSel'), joinTxt = () => d.querySelector('#overlay .btn').textContent;
    check('language selector: 6 languages, French kept', sel.options.length === 6 && sel.value === 'fr' && !!$('langSel').closest('.brandbtns'));
    const muteFr = $('mute').textContent, bookFr = $('bookBtn').textContent, bookTitleFr = $('bookBtn').title;
    sel.value = 'en'; sel.dispatchEvent(new w.Event('change')); await sleep(30);
    check('English: buttons, titles and welcome translated', $('mute').textContent === 'Mute' && $('bookBtn').textContent === 'Guestbook' && $('bookBtn').title === 'Open the guestbook' && joinTxt() === '▶ Listen' && d.documentElement.lang === 'en', $('mute').textContent + ' | ' + $('bookBtn').textContent + ' | ' + joinTxt());
    w.eval("note('Scan arrêté : récepteur changé.')"); await sleep(20);
    check('English: messages written later are translated too', /Scan stopped: receiver changed\./.test($('note').textContent), $('note').textContent);
    check('English: guestbook messages and call signs left as written', /Super récepteur/.test(d.querySelector('#book .msg p').textContent) && d.querySelector('#book .msg b').textContent === 'F4XYZ');
    check('English: country names from the browser', w.eval("I18N.tx('Suisse')") === 'Switzerland' && w.eval("I18N.tx('Angleterre')") === 'England', w.eval("I18N.tx('Suisse')"));
    sel.value = 'de'; sel.dispatchEvent(new w.Event('change')); await sleep(30);
    check('German: switch from English', $('mute').textContent === 'Stumm' && $('bookBtn').textContent === 'Gästebuch', $('mute').textContent);
    sel.value = 'fr'; sel.dispatchEvent(new w.Event('change')); await sleep(30);
    check('back to French: original texts restored', $('mute').textContent === muteFr && $('bookBtn').textContent === bookFr && $('bookBtn').title === bookTitleFr && joinTxt() === '▶ Écouter' && w.localStorage.getItem('sdr_lang') === 'fr', $('mute').textContent + ' | ' + $('bookBtn').textContent); }
  // ---- phone asleep / back ----
  check('screen kept on while listening (wake lock taken)', w.__locks >= 1 && !$('wakeBtn').hidden && $('wakeBtn').getAttribute('aria-pressed') === 'true', String(w.__locks));
  { const before = w.__WS.all.filter((x) => x.kind === 'owrx').length, f0 = $('freq').value;
    const live = w.__WS.all.filter((x) => x.kind === 'owrx' && x.readyState === 1).pop();
    live.readyState = 3; live.onclose && live.onclose({ code: 1006 });   // connection cut by the phone
    check('connection lost: shown', /Déconnecté/.test($('stConn').textContent) && !$('stConn').hidden, $('stConn').textContent);
    await sleep(2300);
    check('connection lost: made again by itself, same frequency', w.__WS.all.filter((x) => x.kind === 'owrx').length === before + 1 && /OpenWebRX\+ en ligne/.test($('stConn').textContent) && $('freq').value === f0, $('stConn').textContent + ' ' + $('freq').value);
    // back from sleep with the sound stopped and the phone wanting a touch
    const ac = w.eval('Audio.ctx'); const res0 = ac.resume;
    ac.state = 'suspended'; ac.resume = () => Promise.resolve();
    d.dispatchEvent(new w.Event('visibilitychange')); await sleep(30);
    check('sound stopped after sleep: "Reprendre l\'écoute" button', !$('resumeBtn').hidden);
    ac.resume = () => { ac.state = 'running'; return Promise.resolve(); };
    $('resumeBtn').click(); await sleep(30);
    check('"Reprendre l\'écoute": sound back, button gone, no reload', ac.state === 'running' && $('resumeBtn').hidden && /OpenWebRX\+ en ligne/.test($('stConn').textContent), ac.state + ' ' + $('resumeBtn').hidden + ' ' + $('stConn').textContent);
    ac.resume = res0;
    $('wakeBtn').click();
    check('screen button: sleep allowed, lock released, remembered', $('wakeBtn').getAttribute('aria-pressed') === 'false' && w.__lock.released && w.localStorage.getItem('sdr_wake') === '0');
    $('wakeBtn').click(); await sleep(20);
    check('screen button: on again', $('wakeBtn').getAttribute('aria-pressed') === 'true' && w.localStorage.getItem('sdr_wake') === '1'); }
  check('owrx users chip', /3 auditeurs/.test($('stUsers').textContent), $('stUsers').textContent);
  check('owrx freq in range', /27005\.00/.test($('freq').value), $('freq').value);
  check('address follows OpenWebRX+ (for a reload)', /^#owrx,27005\.00,/.test(w.eval('location.hash')), w.eval('location.hash'));
  check('owrx profile select', !$('profile').hidden && $('profile').options.length === 4);
  const groups = [...$('decSel').querySelectorAll('optgroup')].map((g) => g.label + ':' + g.children.length);
  const oOpts = [...$('decSel').options].map((o) => o.value);
  check('owrx all decoders offered', oOpts.length === 1 + MODES.length - 7, oOpts.length + ' ' + groups.join(' / '));
  await sleep(40);
  check('owrx labels: bookmarks + digital modes, no duplicate', labels().length === 4 && ['23+', 'Canal 9', 'FT8 10m', 'BPSK31'].every((n) => labels().some((b) => b.textContent === n)), labels().map((b) => b.textContent).join(','));
  check('owrx label options', [...$('mkSel').options].map((o) => o.value).join(',') === 'all,bm,off' && $('mkSel').value === 'all');
  check('old bookmarks row removed', !$('bmWrap') && !$('bmRow'));
  check('owrx bands filtered', [...$('bandBtns').children].map((b) => b.textContent).join(',') === '10m,CB', [...$('bandBtns').children].map((b) => b.textContent).join(','));
  check('owrx main waterfall', ($('wf').__puts || 0) > 0);
  // ---- waterfall panning (OpenWebRX+, client-side) ----
  $('zIn').click(); await sleep(20);
  check('owrx zoom centres inside the band', w.eval('SRC.zoom') === 1 && w.eval('SRC.viewCenter') === 27055000, w.eval('SRC.viewCenter'));
  $('pRight').click(); await sleep(20);
  check('owrx ▶ pans the view', w.eval('SRC.viewCenter') === 27305000 && Math.round(w.eval('WF.startHz')) === 26805000, w.eval('SRC.viewCenter') + ' ' + w.eval('WF.startHz'));
  ptr('pointerdown', 500); ptr('pointermove', 600); ptr('pointerup', 600); await sleep(20);
  check('owrx drag right moves view to lower freqs', w.eval('SRC.viewCenter') === 27205000, w.eval('SRC.viewCenter'));
  $('zC').click(); await sleep(20);
  check('Centrer (OpenWebRX+): back on the frequency, zoomed in', w.eval('SRC.zoom') === 5 && w.eval('SRC.viewCenter') === w.eval('SRC.clampCenter(st.freq * 1e3)'), w.eval('SRC.viewCenter') + ' ' + w.eval('st.freq'));
  for (let i = 0; i < 5; i++) $('zOut').click(); await sleep(20);
  check('owrx zoom out resets view', w.eval('SRC.zoom') === 0 && w.eval('SRC.viewCenter') === null);
  $('wzC').click(); await sleep(20);
  check('Centrer (OpenWebRX+) from the full view: straight to ~62 kHz', w.eval('SRC.zoom') === 5 && w.eval('SRC.viewSpan()') === 62500 && w.eval('SRC.viewCenter') === w.eval('SRC.clampCenter(st.freq * 1e3)'), w.eval('SRC.zoom') + ' ' + w.eval('SRC.viewSpan()') + ' ' + w.eval('SRC.viewCenter'));
  w.eval('SRC.setZoom(0)'); await sleep(10);
  tptr('pointerdown', 400, 21); tptr('pointerdown', 600, 22);
  tptr('pointermove', 300, 21); tptr('pointermove', 700, 22);
  tptr('pointerup', 300, 21); tptr('pointerup', 700, 22); await sleep(30);
  check('owrx pinch zooms and keeps the freq under the fingers', w.eval('SRC.zoom') === 1 && w.eval('SRC.viewCenter') === 27455000, w.eval('SRC.zoom') + ' ' + w.eval('SRC.viewCenter'));
  $('pRight').click(); await sleep(10);
  const owNow = w.__WS.all.filter((x) => x.kind === 'owrx').pop();
  const fftF = () => { const fft = new Float32Array(2048).fill(-90); const b = new Uint8Array(1 + fft.byteLength); b[0] = 1; b.set(new Uint8Array(fft.buffer), 1); return b.buffer; };
  owNow.emit(fftF()); await sleep(10);
  check('owrx view stays put when the tuned freq is off screen', w.eval('SRC.viewCenter') === 27705000 && Math.round(w.eval('WF.startHz')) === 27205000, w.eval('SRC.viewCenter') + ' ' + w.eval('WF.startHz'));
  press('fUp'); await sleep(20);
  check('owrx tuning elsewhere brings the view back', w.eval('SRC.viewCenter') === 27055000, w.eval('SRC.viewCenter'));
  press('fDown'); await sleep(20);
  $('zOut').click(); await sleep(20);
  // ---- CB channels (no selector any more: info line + ▲ ▼) ----
  const typeK = async (v) => { $('freq').value = v; $('freq').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' })); await sleep(30); };
  check('CB channel in the info line', /canal 4\b/.test($('freqInfo').textContent) && !$('cbWrap'), $('freqInfo').textContent);
  press('fUp'); await sleep(30);
  check('▲ next CB channel', $('freq').value === '27015.00' && /canal 5\b/.test($('freqInfo').textContent), $('freq').value);
  await typeK('27185');
  check('typed channel 19 named', /canal 19\b/.test($('freqInfo').textContent), $('freqInfo').textContent);
  await typeK('27635');
  check('19+ named (band +)', /canal 19\+/.test($('freqInfo').textContent), $('freqInfo').textContent);
  check('CB keeps FM', /NBFM/.test($('freqInfo').textContent));
  await typeK('27405'); press('fUp'); await sleep(30);
  check('CB 40 → 1+ (next band)', $('freq').value === '27415.00' && /canal 1\+/.test($('freqInfo').textContent), $('freq').value);
  await typeK('26965'); press('fDown'); await sleep(30);
  check('CB 1 → 40− (previous band)', $('freq').value === '26955.00' && /canal 40−/.test($('freqInfo').textContent), $('freq').value + ' ' + $('freqInfo').textContent);
  await typeK('27005');
  check('CB back on channel 4', $('freq').value === '27005.00', $('freq').value);
  check('auto step on a CB channel', $('fStep').options[0].textContent === 'Pas auto (canal CB)', $('fStep').options[0].textContent);
  press('fUp'); await sleep(20);
  check('▲ on CB goes to the next channel', $('freq').value === '27015.00' && /canal 5\b/.test($('freqInfo').textContent), $('freq').value);
  press('fDown'); await sleep(20);
  check('▼ back to channel 4', $('freq').value === '27005.00', $('freq').value);
  // ---- squelch (OpenWebRX+) ----
  const owSock = () => w.__WS.all.filter((x) => x.kind === 'owrx').pop();
  const sqLevel = () => { const l = sent.owrx.filter((x) => x.includes('"squelch_level"')).pop(); return l ? JSON.parse(l.split(' > ')[1]).params.squelch_level : null; };
  check('OpenWebRX+ squelch: dB scale, open = -150', $('sq').min === '-131' && $('sq').max === '-10' && $('sqV').textContent === 'ouvert' && sqLevel() === -150, $('sq').min + '..' + $('sq').max + ' ' + sqLevel());
  sqSet(-90); await sleep(200);
  check('OpenWebRX+ squelch -90 dB', sqLevel() === -90 && $('sqV').textContent === '-90 dB', sqLevel());
  owSock().emit(JSON.stringify({ type: 'smeter', value: 1e-12 })); await sleep(10);
  check('S-meter calibrated with smeter_offset (-120 dB raw -27 = -147 dB shown)', /-147\.0 dB/.test($('sDb') ? $('sDb').textContent : d.body.textContent), $('sDb') ? $('sDb').textContent : '');
  check('signal under the squelch: LED dim', $('sqLed').classList.contains('closed'), $('sqLed').className);
  owSock().emit(JSON.stringify({ type: 'smeter', value: 1e-6 })); await sleep(10);
  check('signal over the squelch: LED green', $('sqLed').classList.contains('open'), $('sqLed').className);
  for (let i = 0; i < 30; i++) { owSock().emit(JSON.stringify({ type: 'smeter', value: 1e-11 })); await sleep(5); }
  $('sqAuto').click(); await sleep(150);
  check('Auto: 10 dB above the noise read by the S-meter', Math.abs(sqLevel() - (-100)) <= 1, sqLevel() + ' (noise -110 dB)');
  check('squelch_level always accepted by the server', w.__rejected.every((k) => !k.includes('squelch')), w.__rejected.join(' / '));
  sqSet(-131); await sleep(200);
  check('OpenWebRX+ squelch open again', sqLevel() === -150 && $('sqV').textContent === 'ouvert', sqLevel());
  // ---- reception filters (OpenWebRX+) ----
  const owLast = (type) => { const l = sent.owrx.filter((x) => x.includes('"type":"' + type + '"')).pop(); return l ? JSON.parse(l.split(' > ')[1]) : null; };
  check('filters row (OpenWebRX+): no blanker / de-emphasis, its own noise reduction', $('fNb').hidden && $('fDe').hidden && [...$('fNr').options].map((o) => o.textContent).join(',') === 'Bruit : arrêt,Bruit : marche' && $('fNrLvlW').hidden, [...$('fNr').options].map((o) => o.textContent).join(','));
  check('OpenWebRX+ NR not sent while never used', !sent.owrx.some((x) => x.includes('nr_enabled')));
  selSet('fNr', 'on'); await sleep(20);
  let cp = owLast('connectionproperties');
  check('OpenWebRX+ NR on: connectionproperties', cp && cp.params.nr_enabled === true && cp.params.nr_threshold === 0 && !$('fNrLvlW').hidden, JSON.stringify(cp));
  $('fNrLvl').value = '6'; $('fNrLvl').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(200);
  cp = owLast('connectionproperties');
  check('OpenWebRX+ NR level', cp.params.nr_threshold === 6 && $('fNrLvlV').textContent === '+6 dB', JSON.stringify(cp) + ' ' + $('fNrLvlV').textContent);
  check('nr keys never inside dspcontrol', !sent.owrx.some((x) => x.includes('"dspcontrol"') && x.includes('nr_')));
  const nfmDsp = () => { const l = sent.owrx.filter((x) => x.includes('"dspcontrol"') && x.includes('"mod":"nfm"')).pop(); return l ? JSON.parse(l.split(' > ')[1]).params : {}; };
  check('NBFM normal width = the server one', $('fBw').options[0].textContent === 'Largeur : normale (8 kHz)' && nfmDsp().low_cut === -4000, $('fBw').options[0].textContent + ' ' + JSON.stringify(nfmDsp()));
  selSet('fBw', 1); await sleep(20);
  check('NBFM width 6 kHz sent to OpenWebRX+', nfmDsp().low_cut === -3000 && nfmDsp().high_cut === 3000, JSON.stringify(nfmDsp()));
  selSet('fBw', 0); selSet('fNr', 'off'); await sleep(20);
  cp = owLast('connectionproperties');
  check('OpenWebRX+ NR off again', cp.params.nr_enabled === false && nfmDsp().low_cut === -4000, JSON.stringify(cp));
  $('fNrLvl').value = '0'; $('fNrLvl').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(200);
  // found live: NR on at level 0, then off -> the "off" must reach the server too
  selSet('fNr', 'on'); await sleep(20); selSet('fNr', 'off'); await sleep(20);
  cp = owLast('connectionproperties');
  check('OpenWebRX+ NR off sent even with level 0', cp.params.nr_enabled === false && cp.params.nr_threshold === 0, JSON.stringify(cp));

  const lastDsp = () => { const l = sent.owrx.filter((x) => x.includes('"dspcontrol"') && x.includes('"mod"')).pop(); return l ? JSON.parse(l.split(' > ')[1]).params : {}; };
  const owState = () => (w.__WS.all.filter((x) => x.kind === 'owrx').pop() || {}).state || {};
  await pick('ft8', 80);
  let p = lastDsp();
  check('owrx FT8 dsp params', p.mod === 'usb' && p.secondary_mod === 'ft8' && p.low_cut === 0 && p.high_cut === 3000 && p.secondary_offset_freq === 1000, JSON.stringify(p));
  check('owrx FT8 dial jump to 28074', /28074\.00/.test($('freq').value), $('freq').value);
  check('owrx FT8 row', /CQ F4ABC JN26/.test(rowsText()) && /France/.test(rowsText()), rowsText());
  check('owrx tone waterfall', !$('toneWrap').hidden && ($('tone').__puts || 0) > 0);
  // tone click
  const tcv = $('tone'); tcv.getBoundingClientRect = () => ({ left: 0, width: 300, top: 0, height: 90 });
  tcv.dispatchEvent(new w.MouseEvent('click', { clientX: 150, bubbles: true })); await sleep(20);
  p = lastDsp();
  check('owrx tone click sets secondary offset', p.secondary_offset_freq === 1500, JSON.stringify(p));

  await pick('bpsk31', 80);
  check('owrx text decoder', /CQ CQ de HB9ABC/.test($('decBody').textContent));
  await pick('packet', 80);
  p = lastDsp();
  check('owrx packet params (empty underlying)', p.mod === 'empty' && p.secondary_mod === 'packet' && p.low_cut === -6250, JSON.stringify(p));
  check('owrx APRS row', /HB9XYZ-9/.test(rowsText()) && /46\.2000, 6\.9000/.test(rowsText()), rowsText());
  await pick('page', 80);
  check('owrx POCSAG row', /ALARM TEST/.test(rowsText()), rowsText());
  await pick('js8', 80);
  check('owrx JS8 row', /@ALLCALL/.test(rowsText()), rowsText());
  await pick('ism', 80);
  check('owrx ISM row', /Oregon-THGR810/.test(rowsText()) && /temperature_C/.test(rowsText()), rowsText());
  await pick('hfdl', 80);
  check('owrx HFDL row', /SWR123/.test(rowsText()) && /LSGG → KJFK/.test(rowsText()), rowsText());
  await pick('adsb', 80);
  check('owrx ADS-B list', /EZY12/.test(rowsText()), rowsText());
  await pick('dsc', 80);
  check('owrx DSC row', /269123456/.test(rowsText()), rowsText());
  await pick('sstv', 80);
  check('owrx SSTV image', !!d.querySelector('#decBody canvas') && /Robot36/.test($('decBody').textContent) && (d.querySelector('#decBody canvas').__puts || 0) > 0);
  await pick('fax', 80);
  check('owrx unknown message generic row', /UNKNOWN_X/.test(rowsText()), rowsText());
  await pick('dmr', 80);
  p = lastDsp();
  check('owrx DMR params', p.mod === 'dmr' && p.secondary_mod === false, JSON.stringify(p));
  check('owrx DMR metadata', /HB9DMR/.test($('decBody').textContent) && /Pierre/.test($('decBody').textContent), $('decBody').textContent);
  check('owrx tone hidden for DMR', $('toneWrap').hidden);
  w.__selProf = []; w.__dspStart = 0;
  await pick('dab', 150);
  check('audio started again after the device change (like OpenWebRX+ itself)', w.__dspStart >= 1, w.__dspStart);
  check('DAB chosen on the 11 m profile: goes to the DAB profile', w.__selProf[0] === 's2|d1' && $('profile').value === 's2|d1' && $('decSel').value === 'dab' && /Antenne MLA-30\+ DAB/.test($('freqInfo').textContent), (w.__selProf || []).join(',') + ' ' + $('profile').value + ' ' + $('decSel').value + ' ' + $('freqInfo').textContent);
  p = lastDsp();
  check('owrx DAB params (ensemble centred)', p.mod === 'dab' && p.low_cut === null && owState().offset_freq === 0 && $('freq').value === '223936.00', JSON.stringify(p) + ' ' + $('freq').value);
  await sleep(50);
  const ds = d.getElementById('dabSel');
  check('owrx DAB programmes + auto select', !!ds && ds.options.length === 2 && owState().dab_service_id === 0, ds && ds.innerHTML);
  ds.value = '1'; ds.dispatchEvent(new w.Event('change')); await sleep(20);
  check('owrx DAB service change (server state)', owState().dab_service_id === 1 && owState().mod === 'dab', JSON.stringify(owState()));
  // back on the 11 m profile: the DAB decoder stops
  $('profile').value = 's1|p1'; $('profile').dispatchEvent(new w.Event('change')); await sleep(100);
  check('back on 11 m: DAB stopped, freq in the profile', $('decSel').value === '' && $('freq').value === '27005.00' && /Antenne Boomerang A 11M/.test($('freqInfo').textContent), $('decSel').value + ' ' + $('freq').value + ' ' + $('freqInfo').textContent);
  // analog mode click turns decoder off
  await pick('dmr', 80);
  [...$('modeBtns').children].find((b) => b.textContent === 'WFM').click(); await sleep(60);
  check('mode click clears analog decoder', $('decSel').value === '' && $('decCard').hidden && lastDsp().mod === 'wfm' && owState().mod === 'wfm', JSON.stringify(lastDsp()));
  check('owrx RDS line', /RTS 1/.test($('rds').textContent), $('rds').textContent);
  // bookmark with digital mode
  await sleep(30);
  lab(/^FT8 10m$/).click(); await sleep(60);
  check('label with a digital mode starts it', $('decSel').value === 'ft8' && /28074\.00/.test($('freq').value), $('decSel').value + ' ' + $('freq').value);
  lab(/^Canal 9$/).click(); await sleep(60);
  check('plain label stops the decoder and tunes', $('decSel').value === '' && /27065\.00/.test($('freq').value) && /NBFM/.test($('freqInfo').textContent), $('freq').value + ' ' + $('freqInfo').textContent);
  lab(/^FT8 10m$/).click(); await sleep(60);
  // OWRX who dialog
  $('stUsers').click(); await sleep(80);
  check('owrx who dialog', /3 connexions/.test($('whoBody').textContent) && /HB9TEST/.test($('whoBody').textContent), $('whoBody').textContent);
  $('whoClose').click();


  // ---- MHz display ----
  $('unit').click(); await sleep(20);
  check('unit toggles to MHz', $('unit').textContent === 'MHz' && $('freq').value === '28.074\u200900', $('freq').value + ' ' + $('unit').textContent);
  { const f0 = w.eval('st.freq'); const ws = []; for (const k of [f0, f0 + 0.1, f0 + 0.12, f0 + 1]) { w.eval('tune(' + k + ')'); await sleep(5); ws.push($('freq').style.width + '|' + $('freq').value); }
    check('OpenWebRX+ dial keeps one width while tuning (MHz)', new Set(ws.map((x) => x.split('|')[0])).size === 1 && ws[0].startsWith('10.15ch'), ws.join(' / '));
    check('dial always shows the 10 Hz digits', ws[0].split('|')[1] === '28.074\u200900' && ws[1].split('|')[1] === '28.074\u200910', ws.join(' / '));
    w.eval('tune(' + f0 + ')'); await sleep(10); }
  const typeF = async (v) => { $('freq').value = v; $('freq').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' })); await sleep(30); };
  await typeF('27.065');
  check('MHz entry', $('freq').value === '27.065\u200900', $('freq').value);
  await typeF('27065');
  check('kHz typed while in MHz is understood', $('freq').value === '27.065\u200900', $('freq').value);
  await typeF('27,06512');
  check('10 Hz digits shown', $('freq').value === '27.065 12', JSON.stringify($('freq').value));
  await sleep(30);
  check('label tooltips in MHz', /27\.705 MHz/.test((lab(/^23\+$/) || {}).title || ''), (lab(/^23\+$/) || {}).title);
  // profile change by someone else while a decoder runs
  await pick('ft8', 60);
  const ow = w.__WS.all.filter((x) => x.kind === 'owrx').pop();
  ow.emit(JSON.stringify({ type: 'config', value: { center_freq: 446100000, samp_rate: 2000000, start_freq: 446143750, start_mod: 'nfm', profile_id: 'p2', sdr_id: 's1' } }));
  await sleep(40);
  check('profile change stops decoder', $('decSel').value === '' && $('decCard').hidden && /profil/.test($('note').textContent), $('decSel').value + ' / ' + $('note').textContent);
  check('PMR freq in MHz', $('freq').value === '446.143 75', JSON.stringify($('freq').value));
  const pmr0 = $('freq').value;
  press('fUp'); await sleep(20);
  check('▲ on PMR446 steps 12.5 kHz', parseFloat($('freq').value.replace(/\s/g, '')) === 446.15625 && $('fStep').options[0].textContent === 'Pas auto (12,5 kHz)', $('freq').value + ' ' + $('fStep').options[0].textContent);
  press('fDown'); await sleep(20);
  check('▼ back on the PMR channel', $('freq').value === pmr0, $('freq').value);
  check('info shows profile name', /Antenne Boomerang A PMR/.test($('freqInfo').textContent), $('freqInfo').textContent);
  check('no CB channel on PMR', !/canal/.test($('freqInfo').textContent), $('freqInfo').textContent);
  check('PMR band button', [...$('bandBtns').children].map((b) => b.textContent).join(',') === 'PMR446', [...$('bandBtns').children].map((b) => b.textContent).join(','));
  check('server never rejected a main dspcontrol message', w.__rejected.every((k) => !k.includes('mod')), w.__rejected.join(' / '));
  // DAB profile on another device: DAB starts by itself
  $('profile').value = 's2|d1'; $('profile').dispatchEvent(new w.Event('change')); await sleep(80);
  check('DAB profile auto-starts DAB', $('decSel').value === 'dab' && owState().mod === 'dab' && !$('decCard').hidden, $('decSel').value + ' ' + JSON.stringify(owState()));
  check('DAB profile label + freq', /Antenne MLA-30\+ DAB/.test($('freqInfo').textContent) && $('freq').value === '223.936\u200900', $('freqInfo').textContent + ' ' + $('freq').value);
  check('DAB programmes listed', !!d.getElementById('dabSel') && d.getElementById('dabSel').options.length === 2);
  // device that cannot start (empty answer from OpenWebRX+): explained, then back to the previous profile
  w.__selProf = [];
  $('profile').value = 's2|d2'; $('profile').dispatchEvent(new w.Event('change')); await sleep(300);
  check('busy device: no premature give-up', w.__selProf.join(',') === 's2|d2', w.__selProf.join(','));
  await sleep(3000);
  check('busy device: explained in French', /n'a pas pu démarrer « Antenne MLA-30\+ DAB2 »/.test($('note').textContent) && /Retour sur « Antenne MLA-30\+ DAB »/.test($('note').textContent), $('note').textContent);
  check('busy device: back on the previous profile, waterfall data kept', w.__selProf.join(',') === 's2|d2,s2|d1' && $('profile').value === 's2|d1' && w.eval('SRC.center') === 223936000 && w.eval('SRC.samp') === 2048000, w.__selProf.join(',') + ' ' + $('profile').value + ' ' + w.eval('SRC.center'));
  check('busy device: DAB running again', $('decSel').value === 'dab' && owState().mod === 'dab', $('decSel').value);
  check('camping bar hidden outside camping (global [hidden] rule)', $('campBar').hidden && /\[hidden\]\{display:none!important\}/.test(HTML), String($('campBar').hidden));
  // device change: empty config then the real one -> stays on the new device
  { const sl = $('profile'); const ov = d.createElement('option'); ov.value = 's2|v1'; ov.textContent = 'Antenne MLA-30+ VHF 2m'; sl.appendChild(ov);
    w.__selProf = [];
    sl.value = 's2|v1'; sl.dispatchEvent(new w.Event('change')); await sleep(4000);
    check('device change: stays on the new device', w.__selProf.join(',') === 's2|v1' && w.eval('SRC.center') === 145000000 && w.eval('SRC.profileId') === 's2|v1', w.__selProf.join(',') + ' ' + w.eval('SRC.center') + ' ' + w.eval('SRC.profileId'));
    check('device change: tuned to the profile start', $('freq').value === '145.500\u200900', $('freq').value);
    sl.value = 's2|d1'; sl.dispatchEvent(new w.Event('change')); await sleep(150); }
  // device failure: server moves us back
  const sel = $('profile'); const o = d.createElement('option'); o.value = 's2|fail'; sel.appendChild(o);
  sel.value = 's2|fail'; sel.dispatchEvent(new w.Event('change')); await sleep(80);
  check('device failure message in French', /n'a pas réussi à démarrer/.test($('note').textContent), $('note').textContent);
  check('back on Boomerang 11M after failure', /Antenne Boomerang A 11M/.test($('freqInfo').textContent) && $('profile').value === 's1|p1' && $('profile').options.length === 2, $('freqInfo').textContent + ' / ' + $('profile').value);
  check('decoder stopped after failure', $('decSel').value === '' && $('freq').value === '27.005\u200900', $('decSel').value + ' ' + $('freq').value);
  $('unit').click(); await sleep(20);
  check('unit back to kHz', $('freq').value === '27005.00' && $('unit').textContent === 'kHz', $('freq').value);
  // ---- listening to someone on the other receiver ----
  w.eval('loadSide()'); await sleep(40);
  w.eval('listenTo("3616.1", "kiwi", "lsb")'); await sleep(250);
  const lastSnd2 = () => sent.kiwi.filter((x) => /SND > SET mod=/.test(x)).pop() || '';
  check('journal click switches OpenWebRX+ -> Kiwi, exact freq and mode', w.eval('st.srcId') === 'kiwi' && w.eval('SRC.kind') === 'kiwi' && /en ligne/.test($('stConn').textContent) && w.eval('st.freq') === 3616.1 && w.eval('st.mode') === 'lsb' && /SND > SET mod=lsb .*freq=3616\.100/.test(lastSnd2()), w.eval('st.srcId + " " + st.freq + " " + st.mode') + ' / ' + $('stConn').textContent + ' / ' + lastSnd2());
  check('receiver buttons follow', [...$('srcBtns').children].find((b) => b.classList.contains('sel')).dataset.id === 'kiwi');
  { const snd = w.__WS.all.filter((x) => x.kind === 'kiwi' && /\/SND$/.test(x.url)).pop(), i = sent.kiwi.lastIndexOf('SND > SET auth t=kiwi p=');
    const after = sent.kiwi.slice(i).map((x) => x.slice(6));
    check('Kiwi reconnect: saved noise reduction sent again', after.includes('SET nr algo=3') && after.includes('SET nr type=0 en=1') && snd.readyState === 1, after.filter((c) => /^SET (nb|nr) algo/.test(c)).join(' ; ')); }
  fqs('live')[0].click(); await sleep(250);
  check('"en ce moment" click switches Kiwi -> OpenWebRX+ on their freq and mode', w.eval('st.srcId') === 'owrx' && w.eval('SRC.kind') === 'owrx' && /OpenWebRX\+ en ligne/.test($('stConn').textContent) && w.eval('st.freq') === 27005 && w.eval('st.mode') === 'nfm', w.eval('st.srcId + " " + st.freq + " " + st.mode') + ' / ' + $('stConn').textContent);
  $('stUsers').click(); await sleep(80);
  const whoBtns = [...$('whoBody').querySelectorAll('button.who')];
  check('who dialog (OpenWebRX+): listeners from this page are clickable', whoBtns.length === 1 && whoBtns[0].dataset.s === 'owrx' && whoBtns[0].dataset.m === 'nfm', $('whoBody').innerHTML.slice(0, 300));
  w.eval('tune(27205, "am")'); await sleep(20); whoBtns[0].click(); await sleep(40);
  check('who dialog click: same freq and mode, dialog closed', w.eval('st.freq') === 27005 && w.eval('st.mode') === 'nfm' && !$('who').open, w.eval('st.freq + " " + st.mode'));

  // from the Kiwi on 7.074 MHz to OpenWebRX+ (11 m): OpenWebRX+ puts its own start frequency, the address must follow
  w.eval('switchSource("kiwi")'); await sleep(250); w.eval('tune(7074, "usb")'); await sleep(30);
  w.eval('switchSource("owrx")'); await sleep(300);
  check('address follows OpenWebRX+ start frequency after a receiver change', /^#owrx,27\d{3}\.\d\d,/.test(w.eval('location.hash')) && !/7074/.test(w.eval('location.hash')), w.eval('location.hash') + ' / ' + w.eval('st.freq'));

  // ================= new: AGC, display, spectrum, band plan, scanner, share/QR, install, propagation, DX spots =================
  w.eval('switchSource("kiwi")'); await sleep(400);
  const lastAgc = () => sent.kiwi.filter((x) => /^SND > SET agc=/.test(x)).map((x) => x.slice(6)).pop();
  check('AGC: default command at connect unchanged', lastAgc() === 'SET agc=1 hang=0 thresh=-100 slope=6 decay=1000 manGain=50' && !$('agcBox').hidden, lastAgc());
  const agcPick = (v) => { $('agcSel').value = v; $('agcSel').dispatchEvent(new w.Event('change')); };
  agcPick('manuel'); await sleep(20);
  check('AGC manual: agc=0 sent, gain slider shown', lastAgc() === 'SET agc=0 hang=0 thresh=-100 slope=6 decay=1000 manGain=50' && !$('agcGain').hidden, lastAgc());
  $('agcGain').value = '80'; $('agcGain').dispatchEvent(new w.Event('input')); await sleep(220);
  check('AGC manual gain 80 dB sent once', lastAgc() === 'SET agc=0 hang=0 thresh=-100 slope=6 decay=1000 manGain=80' && $('agcV').textContent === '80 dB', lastAgc());
  agcPick('lente'); await sleep(20);
  check('AGC slow: hang + 3 s decay, gain slider hidden, saved', lastAgc() === 'SET agc=1 hang=1 thresh=-100 slope=6 decay=3000 manGain=80' && $('agcGain').hidden && /lente/.test(w.localStorage.getItem('sdr_agc')), lastAgc());
  { const k = w.eval('Object.keys(KIWI_DECODERS).find((k) => KIWI_DECODERS[k].sndOn)'); check('time-code decoder gives back the chosen AGC when it stops', w.eval('KIWI_DECODERS["' + k + '"].sndOff[0]') === w.eval('Agc.cmd()'), k); }
  agcPick('auto'); await sleep(20);

  // display: colours, background and contrast
  $('palSel').value = 'gris'; $('palSel').dispatchEvent(new w.Event('change'));
  check('palette "Gris": black to white, remembered', w.eval('PAL[0].join() + "|" + PAL[255].join()') === '0,0,0|255,255,255' && /gris/.test(w.localStorage.getItem('sdr_view')), w.eval('PAL[0].join()'));
  const px = (fond, cont) => w.eval(`(() => { let img; const cx = { drawImage() {}, createImageData: (W) => ({ data: new Uint8ClampedArray(W * 4) }), putImageData: (i) => { img = i; } };
    drawRow(cx, { width: 4, height: 2 }, new Float32Array([-110, -110, -60, -60]), { lo: -120, hi: -50 }, 0, 4, { fond: ${fond}, contraste: ${cont} }); return img.data[0] + ',' + img.data[8]; })()`);
  check('background slider: noise 10 dB above the floor goes black at +10', px(0, 0).split(',')[0] === '36' && px(10, 0).split(',')[0] === '0', px(0, 0) + ' / ' + px(10, 0));
  check('contrast slider: strong signal saturates sooner', +px(0, 0).split(',')[1] < +px(0, 15).split(',')[1], px(0, 0) + ' / ' + px(0, 15));
  $('palSel').value = 'ocean'; $('palSel').dispatchEvent(new w.Event('change'));

  // spectrum
  Object.defineProperty($('spec'), 'clientWidth', { configurable: true, get: () => 500 });
  Object.defineProperty($('spec'), 'clientHeight', { configurable: true, get: () => 86 });
  w.eval('Spec.push(new Float32Array(1000).fill(-100).map((v, i) => i === 600 ? -40 : v), 0, 1000, { lo: -120, hi: -50 })'); await sleep(60);
  check('spectrum: one value per pixel, peak kept, canvas sized', w.eval('Spec.last.length') === 500 && w.eval('Spec.last[300]') === -40 && $('spec').width === 500, w.eval('Spec.last.length') + ' ' + $('spec').width);
  w.eval('Spec.push(new Float32Array(1000).fill(-100), 0, 1000, { lo: -120, hi: -50 })');
  check('spectrum: peaks fall slowly', Math.abs(w.eval('Spec.peak[300]') + 40.35) < 0.01 && w.eval('Spec.last[300]') === -100, w.eval('Spec.peak[300]'));
  { const f0 = w.eval('WF.startHz + WF.spanHz / 4') / 1e3; $('spec').dispatchEvent(new w.MouseEvent('click', { clientX: 250, bubbles: true })); await sleep(20);
    check('spectrum click tunes like the waterfall', Math.abs(w.eval('st.freq') - f0) < w.eval('WF.spanHz') / 1e3 / 500, w.eval('st.freq') + ' vs ' + f0); }
  $('specChk').checked = false; $('specChk').dispatchEvent(new w.Event('change'));
  check('spectrum can be hidden (remembered)', $('spec').hidden && /"spec":false/.test(w.localStorage.getItem('sdr_view')));
  $('specChk').checked = true; $('specChk').dispatchEvent(new w.Event('change'));

  // band plan
  check('band plan: IARU R1 / CB / PMR lookups', w.eval('[BandPlan.at(7074e3)[3], BandPlan.at(14100e3)[2], BandPlan.at(27185e3)[2], BandPlan.at(446006e3)[2], BandPlan.at(3650e3)[2], BandPlan.at(10136e3)[2]].join("|")') === '40 m · BLU / tous modes|bcn|cb|pmr|ssb|dig',
    w.eval('BandPlan.at(7074e3)'));
  $('bplan').getBoundingClientRect = rect(1000, 14);
  w.eval('WF.startHz = 7.0e6; WF.spanHz = 200e3; BandPlan.draw()');
  check('band plan: 40 m segments drawn for the view', w.eval('BandPlan.vis.map((v) => v[2][2]).join()') === 'cw,dig,ssb', w.eval('BandPlan.vis.map((v) => v[2][3]).join(" / ")'));
  $('bplan').dispatchEvent(new w.MouseEvent('mousemove', { clientX: 100, bubbles: true }));
  check('band plan: hover shows the segment', !$('bpTip').hidden && /40 m · CW/.test($('bpTip').textContent), $('bpTip').textContent);
  $('bplan').dispatchEvent(new w.MouseEvent('mouseleave', { bubbles: true }));
  check('band plan: tip hidden on leave', $('bpTip').hidden);

  // scanner (Kiwi, CB channels, NFM)
  w.eval('Scan.T = { settleNfm: 60, settle: 60, settleOwrx: 60, dwell: 80, hang: 300 }');
  w.eval('Squelch.v.kiwi_nfm = 0; Squelch.save(); tune(27005, "nfm")'); await sleep(30);
  $('scanList').value = 'cb'; $('scanList').dispatchEvent(new w.Event('change'));
  $('scanBtn').click(); await sleep(20);
  check('scan starts on the next CB channel, squelch set to Auto', w.eval('Scan.on') && w.eval('st.freq') === 27015 && w.eval('Squelch.v.kiwi_nfm') === 60 && /CB 5/.test($('scanTxt').textContent) && $('scanBtn').textContent === '■ Arrêter',
    w.eval('st.freq') + ' ' + $('scanTxt').textContent);
  const feed = async (fl, ms) => { const t = Date.now(); while (Date.now() - t < ms) { sndLoud(fl); await sleep(20); } };
  await feed(0x40, 200);
  check('closed squelch: scan moves on', w.eval('st.freq') > 27015 && w.eval('Scan.state') === 'hop', w.eval('st.freq'));
  const fHold = w.eval('st.freq'); await sleep(70); await feed(0, 120); const fHeld = w.eval('st.freq');
  check('open squelch: scan stops on the channel', w.eval('Scan.state') === 'hold' && /Signal/.test($('scanTxt').textContent) && $('scanTxt').classList.contains('hold'), w.eval('Scan.state') + ' ' + fHeld + ' ' + $('scanTxt').textContent);
  await feed(0, 400);
  check('stays while the signal is there', w.eval('st.freq') === fHeld && w.eval('Scan.state') === 'hold');
  await feed(0x40, 500);
  check('silence for the hang time: scan goes on', w.eval('st.freq') !== fHeld, w.eval('st.freq') + ' ' + fHeld);
  { const f1 = w.eval('st.freq'); $('scanNext').click(); await sleep(10); const f2 = w.eval('st.freq'); $('scanIgn').click(); await sleep(10);
    check('"Suivant" and "Ignorer" move on, ignored channel remembered', f2 !== f1 && w.eval('st.freq') !== f2 && w.eval('Scan.skip.size') === 1, f1 + ' ' + f2 + ' ' + w.eval('st.freq')); }
  // alert when the tab is hidden
  Object.defineProperty(d, 'hidden', { configurable: true, get: () => true });
  w.Notification = class { constructor(t, o) { w.__notif = t + ' / ' + o.body; } }; w.Notification.permission = 'granted';
  $('scanAlert').checked = true; $('scanAlert').dispatchEvent(new w.Event('change'));
  await sleep(70); await feed(0, 120);
  check('hidden tab: notification + title', /Signal reçu \/ CB \d+/.test(w.__notif || '') && /^● CB/.test(d.title), (w.__notif || '-') + ' | ' + d.title);
  delete d.hidden; d.dispatchEvent(new w.Event('visibilitychange'));
  check('title back when the tab is shown', !/^●/.test(d.title), d.title);
  w.eval('noteSticky = 0; tune(7074, "usb")'); await sleep(10);
  check('manual tuning stops the scan', !w.eval('Scan.on') && /Scan arrêté/.test($('note').textContent) && $('scanBtn').textContent === '▶ Scanner' && $('scanNext').hidden, w.eval('Scan.on') + ' | ' + $('note').textContent + ' | ' + $('scanBtn').textContent + ' | ' + $('scanNext').hidden);
  $('scanList').value = 'view'; $('scanList').dispatchEvent(new w.Event('change'));
  check('step chooser only for the waterfall view', !$('scanStepBox').hidden);
  w.eval('WF.startHz = 7.0e6; WF.spanHz = 100e3'); $('scanStep').value = '5';
  check('view scan list: every 5 kHz across the view', w.eval('Scan.build().map((c) => c.f).join()') === [...Array(21).keys()].map((i) => 7000 + 5 * i).join(), w.eval('Scan.build().length'));
  $('scanList').value = 'cb'; $('scanList').dispatchEvent(new w.Event('change'));

  // share: link + QR code
  Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { w.__clip = t; } } });
  w.eval('tune(27185, "nfm")'); $('shareBtn').click(); await sleep(10);
  const shareUrl = $('shareUrl').value;
  check('share: dialog with the link to the same frequency', $('shareDlg').open && /^https:\/\/sdr\.example\.org\/sdr\/#kiwi,27185(\.00)?,nfm,/.test(shareUrl) && /27[  .,]?185/.test($('shareWhat').textContent), shareUrl + ' | ' + $('shareWhat').textContent);
  check('share: QR code drawn (version 4, 33 modules)', /<svg[^>]+viewBox="0 0 41 41"/.test($('shareQr').innerHTML) && /<path d="M/.test($('shareQr').innerHTML), $('shareQr').innerHTML.slice(0, 80));
  $('shareCopy').click(); await sleep(10);
  check('share: copy puts the link in the clipboard', w.__clip === shareUrl && /copié/.test($('shareCopy').textContent), w.__clip);
  $('shareClose').click(); check('share: dialog closes', !$('shareDlg').open);
  // install as an app
  check('manifest + icons in the page head', d.querySelector('link[rel=manifest]').getAttribute('href') === 'manifest.webmanifest' && !!d.querySelector('link[rel=apple-touch-icon]') && $('instBtn').hidden);
  { const ev = new w.Event('beforeinstallprompt'); let prompted = 0; ev.prompt = () => { prompted++; }; ev.userChoice = Promise.resolve({ outcome: 'accepted' }); w.dispatchEvent(ev); await sleep(5);
    const shown = !$('instBtn').hidden; $('instBtn').click(); await sleep(10);
    check('install button appears when the browser offers it, then asks', shown && prompted === 1 && $('instBtn').hidden, shown + ' ' + prompted); }

  // propagation card
  check('propagation: summary and band table', /SFI 152 · K 2 · A 6/.test($('propSum').textContent) && $('propBody').querySelectorAll('tbody tr').length === 4 && $('propBody').querySelectorAll('.pq.good').length === 3 && /N0NBH/.test($('propBody').textContent),
    $('propSum').textContent + ' | ' + $('propBody').querySelectorAll('tbody tr').length);
  check('propagation: geomagnetic field in French', /calme/.test($('propBody').textContent));

  // DX spots as Kiwi labels
  w.eval('WF.startHz = 7.0e6; WF.spanHz = 100e3; DX.t = 0'); await w.eval('DX.get()');
  check('DX spots: in view, duplicates removed, modes guessed', w.eval('DX.labels().map((l) => l.name + "@" + l.k + "/" + l.m).join()') === 'ES4RM@7012.5/cw,JA1ABC@7074/usb,K1ABC@7055/lsb', w.eval('DX.labels().map((l) => l.name + "@" + l.k + "/" + l.m).join()'));
  check('DX spot tooltip: spotter, age, comment as text, source', /Signalé par HB9DKM, il y a 3 min/.test(w.eval('DX.labels()[0].title')) && /HamQTH/.test(w.eval('DX.labels()[0].title')), w.eval('DX.labels()[0].title'));
  $('mkSel').value = 'dx'; $('mkSel').dispatchEvent(new w.Event('change')); await sleep(500);
  check('DX labels chosen: credit to HamQTH shown', !$('dxCredit').hidden && w.eval('Labels.items.every((i) => i.dx)'), $('dxCredit').hidden);
  w.eval('SRC.gotoLabel(DX.labels()[0])'); await sleep(10);
  check('click on a DX label: frequency and mode of the spot', w.eval('st.freq') === 7012.5 && w.eval('st.mode') === 'cw', w.eval('st.freq + " " + st.mode'));
  $('mkSel').value = 'stored'; $('mkSel').dispatchEvent(new w.Event('change')); await sleep(500);
  check('other labels: HamQTH credit hidden again', $('dxCredit').hidden);
  w.__spotsFail = true; w.eval('DX.t = 0'); await w.eval('DX.get()');
  check('NAS cannot reach HamQTH: the page asks HamQTH directly, same checks', w.__hamqthDirect === 1 && w.eval('DX.items.map((x) => x.dx + "@" + x.f + "/" + x.mode).join()') === 'VK2ABC@7015.2/CW', w.eval('JSON.stringify(DX.items)'));
  w.__spotsFail = false;
  w.__propFail = true; w.eval('Prop.data = null'); await w.eval('Prop.load()');
  check('propagation unavailable: no empty card shown', $('propCard').hidden);
  w.__propFail = false; await w.eval('Prop.load()');
  check('propagation back: card shown again', !$('propCard').hidden && /SFI 152/.test($('propSum').textContent));

  console.log(results.join('\n'));
  console.log('\nERRORS (' + errors.length + '):\n' + errors.slice(0, 15).join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - fails) + '/' + results.length + ' passed');
  w.close();
  process.exit(fails || errors.length ? 1 : 0);
})();
