// Finds printers on the home network, only when asked.
// Bambu printers announce themselves every few seconds, so this just listens.
// The U1 is found by asking each address on the same network whether it is one.
import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';

const ANNOUNCE_PORTS = [1990, 2021], GROUP = '239.255.255.250';
const isPrivate = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const clean = s => String(s || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 40);

/** This PC's home network addresses. Tailscale and other private links are left out. */
export function homeAddresses(all = os.networkInterfaces()) {
  // Docker and virtual machines add networks of their own, where no printer lives.
  return Object.entries(all).filter(([name]) => !/^(docker|br-|veth|virbr|cni|flannel|podman)/.test(name)).flatMap(([, list]) => list)
    .filter(a => a && a.family === 'IPv4' && !a.internal && isPrivate(a.address)).map(a => a.address);
}

/** Reads one announcement. The model is only filled in when it is certain, because a wrong one is unsafe. */
export function readAnnouncement(text, from) {
  if (!/^NOTIFY /i.test(text) || !/bambu/i.test(text)) return null;
  const get = k => clean(new RegExp(`^${k}:(.*)$`, 'im').exec(text)?.[1]);
  const serial = get('USN').toUpperCase();
  if (!/^[A-Z0-9]{8,40}$/.test(serial) || !net.isIPv4(from)) return null;
  const code = get('DevModel\\.bambu\\.com').toUpperCase();
  const x1c = /^(BL-P001|3DPRINTER-X1-CARBON)$/.test(code) || serial.startsWith('00M');
  // The newer ones count only when the code and the start of the serial number agree.
  const model = x1c ? 'x1c' : code === 'O1C2' && serial.startsWith('31B') ? 'h2c' : code === 'N10' && serial.startsWith('32X') ? 'h3c' : null;
  return { maker: 'bambu', model, name: get('DevName\\.bambu\\.com'), host: from, serial };
}

function listen(ms, ports, addresses) {
  return new Promise(done => {
    const found = new Map(), socks = ports.map(port => {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('error', () => {}); // another program may hold the port
      s.on('message', (buf, from) => { const p = readAnnouncement(buf.toString('latin1'), from.address); if (p) found.set(p.serial, p); });
      s.bind(port, () => { for (const a of addresses) try { s.addMembership(GROUP, a); } catch { /* not every adapter allows it */ } });
      return s;
    });
    setTimeout(() => { for (const s of socks) try { s.close(); } catch { /* never opened */ } done([...found.values()]); }, ms);
  });
}

const opens = (host, port, ms) => new Promise(ok => {
  const s = net.connect({ host, port }), end = v => { s.destroy(); ok(v); };
  s.setTimeout(ms, () => end(false)); s.on('connect', () => end(true)); s.on('error', () => end(false));
});

async function askU1(host, port) {
  if (!await opens(host, port, 1200)) return null;
  try {
    const r = await fetch(`http://${host}:${port}/printer/objects/list`, { redirect: 'error', signal: AbortSignal.timeout(4000) });
    const objects = (await r.json()).result?.objects;
    // Other Klipper printers answer too, but only the U1 has this.
    return objects?.includes('print_task_config') ? { maker: 'snapmaker', model: 'u1', name: 'Snapmaker U1', host, serial: '' } : null;
  } catch { return null; }
}

async function sweep(hosts, port) {
  const left = [...hosts], found = [];
  await Promise.all([...Array(64)].map(async () => { for (let h; (h = left.shift());) { const p = await askU1(h, port); if (p) found.push(p); } }));
  return found;
}

export async function findPrinters({ listenMs = 8000, ports = ANNOUNCE_PORTS, u1Port = 7125, addresses = homeAddresses(), hosts, network = process.env.PRINT_BENCH_NETWORK } = {}) {
  // PRINT_BENCH_NETWORK, such as 192.168.1.0/24, is for when the app can't see the home network itself.
  const set = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}(\/24)?$/.exec(network || '')?.[1];
  const nets = set && isPrivate(set + '.1') ? [set] : [...new Set(addresses.map(a => a.slice(0, a.lastIndexOf('.'))))].slice(0, 4);
  hosts ??= nets.flatMap(n => [...Array(254)].map((_, i) => `${n}.${i + 1}`)).filter(h => !addresses.includes(h));
  return (await Promise.all([listen(listenMs, ports, addresses), sweep(hosts, u1Port)])).flat();
}
