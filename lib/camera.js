// One connection to a camera, shared by everyone watching. It opens when someone looks
// and closes shortly after the last person stops. Viewers ask for "the next picture", so a
// slow phone link simply gets fewer pictures, and a stopped camera can never look live.
// Every picture comes in two sizes: large, and small for cards on a phone.
import { spawn } from 'node:child_process';
import bundled from 'ffmpeg-static';
import fs from 'node:fs';
import tls from 'node:tls';

const IDLE_MS = 15000, WAIT_MS = 20000, RETRY_MS = 3000;
const LARGE = ['-vf', "fps=8,scale='min(1280,iw)':-2", '-q:v', '5'], SMALL = ['-vf', "fps=3,scale='min(640,iw)':-2", '-q:v', '7'];
// Full range, as JPEG expects: newer FFmpeg builds, such as the one in the Docker image, refuse camera video for JPEG otherwise.
const JPEGS = ['-an', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-strict', 'unofficial', '-f', 'image2pipe'];

export class Relay {
  /** source(emit, fail) calls emit(size, jpeg) for each picture and returns a function that stops it. */
  constructor(source) { this.source = source; this.waiting = new Set(); this.frames = {}; this.retryAt = 0; }

  next(after = 0, size = 'large') {
    this.touch();
    if (!this.stopSource) {
      if (Date.now() < this.retryAt) return Promise.reject(new Error(this.error));
      let live = true; // ignores anything a stopped source still has to say
      const stop = this.source((s, buf) => live && this.emit(s, buf), msg => live && this.fail(msg));
      this.stopSource = () => { live = false; stop(); };
      this.onLive?.(true);
    }
    const now = this.frames[size];
    if (now && now.n > after) return Promise.resolve(now);
    return new Promise((resolve, reject) => {
      const w = { size, resolve, reject, timer: setTimeout(() => { this.waiting.delete(w); reject(new Error('The camera is not sending pictures.')); }, WAIT_MS) };
      this.waiting.add(w);
    });
  }
  touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => (this.waiting.size ? this.touch() : this.halt()), IDLE_MS);
  }
  settle(fn, size) {
    for (const w of [...this.waiting]) if (!size || w.size === size) { clearTimeout(w.timer); this.waiting.delete(w); fn(w); }
  }
  emit(size, buf) {
    const frame = this.frames[size] = { n: Math.max(Date.now(), (this.frames[size]?.n || 0) + 1), buf };
    this.settle(w => w.resolve(frame), size);
  }
  halt() { clearTimeout(this.idle); const was = !!this.stopSource; this.stopSource?.(); this.stopSource = null; this.frames = {}; if (was) this.onLive?.(false); }
  fail(msg) { this.halt(); this.error = msg; this.retryAt = Date.now() + RETRY_MS; this.settle(w => w.reject(new Error(msg))); }
  close() { this.fail('The camera was closed.'); }
}

export const ffmpeg = (args, stdio, cwd) => spawn(fs.existsSync(bundled || '') ? bundled : 'ffmpeg', ['-loglevel', 'error', ...args], { windowsHide: true, stdio, cwd });

const SOI = Buffer.from([0xff, 0xd8, 0xff]), EOI = Buffer.from([0xff, 0xd9]);
/** Cuts a stream into its pictures. */
function eachJpeg(stream, fn) {
  let parts = [], tail = Buffer.alloc(0);
  stream.on('data', d => {
    // Only the new bytes are searched, so a large picture arriving in many pieces stays cheap.
    let rest = d;
    for (;;) {
      const seam = tail.length && tail[0] === 0xff && rest[0] === 0xd9 ? 1 : 0, at = seam ? -1 : rest.indexOf(EOI);
      if (!seam && at < 0) break;
      const cut = seam || at + 2, whole = Buffer.concat([...parts, rest.subarray(0, cut)]), from = whole.indexOf(SOI);
      parts = []; tail = Buffer.alloc(0);
      rest = rest.subarray(cut);
      if (from >= 0) fn(from ? whole.subarray(from) : whole);
    }
    if (rest.length) { parts.push(rest); tail = rest.subarray(rest.length - 1); }
  });
  stream.on('error', () => {});
}

const noted = new Map();
/** At most one line every 10 minutes for each camera, with anything that could be the access code taken out. */
function note(url, log) {
  let host = '', code = '';
  try { const u = new URL(url); host = u.hostname; code = decodeURIComponent(u.password); } catch { /* not an address */ }
  if (Date.now() - (noted.get(host) || 0) < 600000) return;
  noted.set(host, Date.now());
  let why = log.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-3).join(' | ').replace(/[a-z]+:\/\/[^\s'"]+/gi, '<camera address>');
  if (code) why = why.split(code).join('<access code>');
  console.error(`Camera at ${host || 'a printer'} stopped (${fs.existsSync(bundled || '') ? 'bundled FFmpeg' : 'system FFmpeg'}): ${why.slice(0, 400) || 'no reason given'}`);
}

/** Video from an RTSP address, as JPEG pictures. */
export function rtspSource(url) {
  return (emit, fail) => {
    const p = ffmpeg(['-fflags', 'nobuffer', '-flags', 'low_delay', '-rtsp_transport', 'tcp', '-timeout', '10000000', '-analyzeduration', '500000', '-i', url,
      '-map', '0:v:0', ...LARGE, ...JPEGS, 'pipe:1', '-map', '0:v:0', ...SMALL, ...JPEGS, 'pipe:3'], ['ignore', 'pipe', 'pipe', 'pipe']);
    let log = '';
    eachJpeg(p.stdout, buf => emit('large', buf));
    eachJpeg(p.stdio[3], buf => emit('small', buf));
    p.stderr.on('data', d => { if (log.length < 4000) log += d; }); // may hold the access code, so it is never shown
    p.on('error', () => fail('The video tool is missing. Run "npm install" in the Print Bench folder.'));
    p.on('close', code => {
      // The server log gets the real reason, without the address's access code.
      if (code && !/401|unauthorized/i.test(log)) note(url, log);
      fail(/401|unauthorized/i.test(log) ? 'The camera refused the access code.'
      : "Can't open the camera. On the printer, turn on LAN live view in the camera or network settings.");
    });
    return () => p.kill();
  };
}

/** Makes the small picture out of each large one. Without the video tool, everyone gets the large one. */
function shrinker(emit) {
  let p = ffmpeg(['-probesize', '32', '-analyzeduration', '0', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', 'pipe:0', '-vf', "scale='min(640,iw)':-2", '-q:v', '7', '-fps_mode', 'passthrough', ...JPEGS, '-flush_packets', '1', 'pipe:1'], ['pipe', 'pipe', 'ignore']), fed = 0;
  eachJpeg(p.stdout, buf => emit('small', buf));
  for (const x of [p, p.stdin]) x.on('error', () => { p = null; });
  p.on('close', () => { p = null; });
  return { feed(buf) { if (!p) emit('small', buf); else if (Date.now() - fed > 300 && p.stdin.writableLength === 0) { fed = Date.now(); p.stdin.write(buf); } }, stop() { const was = p; p = null; was?.kill(); } };
}

const LOGIN = 80, HEAD = 16, BIGGEST = 1e7;
/** The camera of the P1 and A1 series: over TLS it sends one JPEG after another, each behind 16 bytes that start with its size. */
export function jpegSource({ host, port, secret }) {
  return (emit, fail) => {
    const hello = Buffer.alloc(LOGIN); let parts = [], have = 0, got = false, done = false, answered = false, quiet;
    [0x40, 0x3000].forEach((v, i) => hello.writeUInt32LE(v, i * 4)); hello.write('bblp', 16, 32, 'latin1'); hello.write(secret, 48, 32, 'latin1');
    const small = shrinker(emit), stop = () => { done = true; clearTimeout(quiet); small.stop(); s.destroy(); }, end = why => { if (!done) { stop(); fail(why); } };
    const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => end('The camera is not sending new pictures.'), 20000); };
    const s = tls.connect({ host, port, rejectUnauthorized: false }, () => { answered = true; s.write(hello); });
    alive();
    s.on('data', d => {
      parts.push(d); have += d.length;
      for (;;) {
        if (have < HEAD) return;
        if (parts[0].length < HEAD) parts = [Buffer.concat(parts)];
        const size = parts[0].readUInt32LE(0);
        if (!size || size > BIGGEST) return end('The camera sent something that is not a picture.');
        if (have < HEAD + size) return; // the rest is on its way
        const all = Buffer.concat(parts), pic = all.subarray(HEAD, HEAD + size);
        parts = [all.subarray(HEAD + size)]; have -= HEAD + size;
        if (!pic.subarray(0, 3).equals(SOI)) return end('The camera sent something that is not a picture.');
        got = true; alive(); emit('large', pic); small.feed(pic);
        if (done) return;
      }
    });
    s.on('error', () => {});
    // A wrong code is not refused in words: it hangs up without a picture.
    s.on('close', () => end(got ? 'The camera stopped sending pictures.' : answered ? 'The camera hung up. Check the access code, and turn on LAN live view on the printer if it has that setting.' : "Can't open the camera. Check that LAN Only mode is on."));
    return stop;
  };
}

/** Pictures fetched one at a time. Starts only once the picture changes, because the first may be hours old. */
export function pollSource({ wake, get, wakeMs = 50000, everyMs = 250 }) {
  return (emit, fail) => {
    let stopped = false, last = null, changed = Date.now(), misses = 0, timer;
    let unwake = wake?.();
    const again = wake && setInterval(() => { unwake?.(); unwake = wake(); }, wakeMs);
    const small = shrinker(emit), tick = async () => {
      try {
        const buf = await get();
        if (stopped) return;
        misses = 0;
        if (last && !buf.equals(last)) {
          changed = Date.now();
          emit('large', buf); small.feed(buf);
        } else if (Date.now() - changed > 15000) return fail('The camera is not sending new pictures.');
        last = buf;
      } catch (e) { if (stopped) return; if (++misses > 12) return fail(e.message || 'No picture from the camera.'); }
      timer = setTimeout(tick, everyMs);
    };
    tick();
    return () => { stopped = true; clearTimeout(timer); clearInterval(again); unwake?.(); small.stop(); };
  };
}

/** The camera line of a connection check. Prints work without it, so a failure is only a warning. */
export async function cameraStep(driver) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('The camera did not send a picture in time. Try again in a minute.')), 20000); });
  try { await Promise.race([driver.nextFrame(0, 'small'), late]); return { name: 'Camera', level: 'ok', text: 'It sent a picture.' }; }
  catch (e) { return { name: 'Camera', level: 'warn', text: e.message }; }
  finally { clearTimeout(timer); }
}
