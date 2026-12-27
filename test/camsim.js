// A Bambu-style camera: H.264 over RTSP inside TLS, protected by a user name and access code.
import tls from 'node:tls';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import ffmpeg from 'ffmpeg-static';

const md5 = s => createHash('md5').update(s).digest('hex');

function encode(args) {
  return new Promise((ok, no) => {
    const p = spawn(ffmpeg, ['-loglevel', 'error', ...args, '-'], { windowsHide: true }), out = [];
    p.stdout.on('data', d => out.push(d)); p.on('error', no);
    p.on('close', c => (c ? no(new Error('encoding failed')) : ok(Buffer.concat(out))));
  });
}
/** A moving test picture. */
const CLIP = ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=15', '-t', '4'];
export const videoClip = () => encode([...CLIP, '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-g', '15', '-pix_fmt', 'yuv420p', '-x264-params', 'slices=1:repeat-headers=1', '-f', 'h264']);
export async function jpegs() {
  const b = await encode([...CLIP, '-vf', 'fps=5', '-c:v', 'mjpeg', '-q:v', '6', '-f', 'image2pipe']), out = [];
  for (let i = 0; i < b.length;) { const e = b.indexOf(Buffer.from([0xff, 0xd9]), i); if (e < 0) break; out.push(b.subarray(i, e + 2)); i = e + 2; }
  return out;
}

/** The other kind: single pictures on a port of their own, after 80 bytes with the name and the access code. */
export async function jpegSim({ key, cert, secret, pictures, everyMs = 100 }) {
  const sim = { opened: 0, viewers: 0 }, socks = new Set();
  const server = tls.createServer({ key, cert }, sock => {
    socks.add(sock); let got = Buffer.alloc(0), timer;
    sock.on('error', () => {}); sock.on('close', () => { socks.delete(sock); if (timer) { clearInterval(timer); sim.viewers--; } });
    sock.on('data', d => {
      got = Buffer.concat([got, d]); if (got.length < 80 || timer) return;
      const word = (a, b) => got.toString('latin1', a, b).replace(/\0+$/, '');
      if (got.readUInt32LE(0) !== 0x40 || got.readUInt32LE(4) !== 0x3000 || word(16, 48) !== 'bblp' || word(48, 80) !== secret) return sock.destroy();
      sim.opened++; sim.viewers++; let i = 0;
      timer = setInterval(() => { const pic = pictures[i++ % pictures.length], h = Buffer.alloc(16); h.writeUInt32LE(pic.length, 0); h.writeUInt32LE(1, 8); const all = Buffer.concat([h, pic]); sock.write(all.subarray(0, 9)); sock.write(all.subarray(9)); }, everyMs);
    });
  });
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok));
  sim.port = server.address().port; sim.close = () => { for (const s of socks) s.destroy(); server.close(); };
  return sim;
}

export async function cameraSim({ key, cert, secret, clip }) {
  const nals = [];
  for (let i = clip.indexOf('\0\0\x01', 0, 'latin1'); i >= 0;) {
    const n = clip.indexOf('\0\0\x01', i + 3, 'latin1');
    let end = n < 0 ? clip.length : n;
    while (clip[end - 1] === 0) end--;
    nals.push(clip.subarray(i + 3, end)); i = n;
  }
  const type = n => n[0] & 31, sps = nals.find(n => type(n) === 7), pps = nals.find(n => type(n) === 8);
  const sim = { viewers: 0, opened: 0 }, socks = new Set();
  const server = tls.createServer({ key, cert }, sock => {
    socks.add(sock);
    const nonce = randomBytes(8).toString('hex');
    let text = '', timer, playing = false;
    sock.on('error', () => {});
    sock.on('close', () => { socks.delete(sock); clearInterval(timer); if (playing) sim.viewers--; });
    const play = () => {
      playing = true; sim.viewers++; sim.opened++;
      let seq = 0, ts = 0, i = 0;
      const rtp = (body, last) => {
        const h = Buffer.alloc(16); h[0] = 0x24; h[1] = 0; h.writeUInt16BE(body.length + 12, 2); h[4] = 0x80; h[5] = 96 | (last ? 0x80 : 0);
        h.writeUInt16BE(seq++ & 0xffff, 6); h.writeUInt32BE(ts >>> 0, 8); h.writeUInt32BE(1, 12); sock.write(Buffer.concat([h, body]));
      };
      timer = setInterval(() => {
        for (;;) { // everything up to and including the next picture
          const n = nals[i++ % nals.length], pic = type(n) === 1 || type(n) === 5;
          if (n.length < 1200) rtp(n, pic);
          else for (let p = 1; p < n.length; p += 1200) {
            const end = p + 1200 >= n.length;
            rtp(Buffer.concat([Buffer.from([(n[0] & 0xe0) | 28, type(n) | (p === 1 ? 0x80 : 0) | (end ? 0x40 : 0)]), n.subarray(p, p + 1200)]), pic && end);
          }
          if (pic) break;
        }
        ts += 6000;
      }, 66);
    };
    sock.on('data', d => {
      text += d.toString('latin1');
      for (let end; (end = text.indexOf('\r\n\r\n')) >= 0;) {
        const req = text.slice(0, end); text = text.slice(end + 4);
        const [, method, uri] = /^\$?.*?([A-Z_]+) (\S+) RTSP/s.exec(req) || [], cseq = /CSeq: *(\d+)/i.exec(req)?.[1];
        if (!method) continue;
        const say = (head, body = '') => sock.write(`RTSP/1.0 ${head}\r\nCSeq: ${cseq}\r\n${body ? `Content-Length: ${body.length}\r\n\r\n${body}` : '\r\n'}`);
        const a = Object.fromEntries([...(/Authorization: Digest (.*)/i.exec(req)?.[1] || '').matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
        const good = a.username === 'bblp' && a.response === md5(`${md5(`bblp:cam:${secret}`)}:${nonce}:${md5(`${method}:${a.uri}`)}`);
        if (method === 'OPTIONS') say('200 OK\r\nPublic: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN');
        else if (!good) say(`401 Unauthorized\r\nWWW-Authenticate: Digest realm="cam", nonce="${nonce}"`);
        else if (method === 'DESCRIBE') say(`200 OK\r\nContent-Base: ${uri}/\r\nContent-Type: application/sdp`, ['v=0', 'o=- 0 0 IN IP4 127.0.0.1', 's=cam', 'c=IN IP4 0.0.0.0', 't=0 0', 'm=video 0 RTP/AVP 96', 'a=rtpmap:96 H264/90000',
          `a=fmtp:96 packetization-mode=1;sprop-parameter-sets=${sps.toString('base64')},${pps.toString('base64')}`, 'a=control:track1', ''].join('\r\n'));
        else if (method === 'SETUP') say('200 OK\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nSession: 1');
        else if (method === 'PLAY') { say('200 OK\r\nSession: 1'); play(); }
        else { say('200 OK\r\nSession: 1'); if (method === 'TEARDOWN') sock.end(); }
      }
    });
  });
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok));
  sim.port = server.address().port;
  sim.close = () => { for (const s of socks) s.destroy(); server.close(); };
  return sim;
}
