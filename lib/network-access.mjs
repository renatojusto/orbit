import { isIP } from 'node:net';

export function networkAccess(port, lanAddress = '', httpsOrigin = '') {
  if (lanAddress && (isIP(lanAddress) !== 4 || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lanAddress))) throw new Error('Configure um endereço IPv4 privado válido para a rede local.');
  const hosts = new Set(['localhost', '127.0.0.1', ...(lanAddress ? [lanAddress] : [])]);
  const origins = [...hosts].map(host => new URL(`http://${host}:${port}`).origin);
  if (httpsOrigin) {
    const secure = new URL(httpsOrigin);
    if (secure.protocol !== 'https:' || secure.username || secure.password || secure.pathname !== '/' || secure.search || secure.hash) throw Error('Endereço HTTPS inválido.');
    origins.push(secure.origin);
    if (['localhost','127.0.0.1'].includes(secure.hostname)) for (const host of hosts) origins.push(new URL(`https://${host}:${secure.port || 443}`).origin);
  }
  return {
    origins,
    bind: lanAddress ? '0.0.0.0' : '127.0.0.1',
    allowed(host, origin, localAddress, encrypted = false) {
      try {
        if (localAddress && !['127.0.0.1', lanAddress].includes(localAddress.replace(/^::ffff:/, ''))) return false;
        const target = new URL(`${encrypted ? 'https' : 'http'}://${host}`);
        if (!origins.includes(target.origin) || target.username || target.password || target.pathname !== '/') return false;
        return !origin || origin === target.origin;
      } catch { return false; }
    }
  };
}
