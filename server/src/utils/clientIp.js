const net = require('node:net');

// On Render, traffic passes through Cloudflare and then Render's own proxies,
// so req.ip is whichever proxy carried the request: unrelated visitors share
// it, and one visitor hops between several. Cloudflare sets CF-Connecting-IP
// itself, so it names the real visitor. Anywhere else a client could send that
// header with any value, so it is only trusted on Render (which sets RENDER).
function clientIp(req) {
  const fromCloudflare = process.env.RENDER === 'true' ? req.get('cf-connecting-ip')?.trim() : null;
  return networkOf(net.isIP(fromCloudflare || '') ? fromCloudflare : req.ip);
}

// One phone or router is normally handed a whole IPv6 /64 and can use any
// address in it, so the /64 is what identifies a visitor.
function networkOf(ip) {
  if (!net.isIPv6(ip || '')) return ip || 'unknown';
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];

  const [head, tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (groups.length + end.length < 8) groups.push('0');
    groups.push(...end);
  }
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

module.exports = { clientIp };
