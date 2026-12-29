import { Resolver } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const forbidden = new BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) forbidden.addSubnet(prefix, bits);

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const allowedHosts = new Set((process.env.MIGRATION_QA_REDIRECT_HOSTS ?? '')
  .split(',').map(host => host.toLowerCase().trim()).filter(Boolean));

export function redirectCheckingEnabled() {
  return allowedHosts.size > 0;
}

async function requestHeaders(url, signal, projectHosts) {
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username ||
      url.password || isIP(url.hostname) || !allowedHosts.has(url.hostname) || (projectHosts !== null && !projectHosts.includes(url.hostname))) {
    throw new Error('Домен, протокол или порт не разрешён для проверки');
  }
  signal.throwIfAborted();
  const resolver = new Resolver();
  const cancelLookup = () => resolver.cancel();
  signal.addEventListener('abort', cancelLookup, { once: true });
  let addresses;
  try {
    addresses = await resolver.resolve4(url.hostname);
  } finally {
    signal.removeEventListener('abort', cancelLookup);
  }
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(address => forbidden.check(address))) {
    throw new Error('Домен не разрешается в публичный IPv4-адрес');
  }
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;

  // Соединяемся с уже проверенным IP, сохраняя исходные Host и TLS SNI.
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: addresses[0],
      servername: url.hostname,
      port: url.protocol === 'https:' ? 443 : 80,
      path: url.pathname + url.search,
      headers: { Host: url.host, 'User-Agent': 'Migration-QA/1.0' },
      maxHeaderSize: 16 * 1024,
      agent: false,
      signal,
    }, response => {
      resolve({ status: response.statusCode, location: response.headers.location });
      response.destroy();
    });
    req.on('error', reject);
    req.end();
  });
}

export async function inspectRedirect(entry, cancellation, projectHosts) {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(8000)]);
  const hops = [];
  const checkedAt = new Date().toISOString();
  let url = new URL(entry.old_url);
  try {
    for (let index = 0; index < 6; index += 1) {
      url.hash = '';
      if (hops.some(hop => hop.url === url.href)) throw new Error('Циклический редирект');
      if (url.href.length > 4096) throw new Error('Слишком длинный URL в цепочке');
      const { status, location } = await requestHeaders(url, signal, projectHosts);
      hops.push({ url: url.href, status });
      if (!redirectStatuses.has(status)) {
        const target = new URL(entry.new_url);
        target.hash = '';
        const ok = hops.length > 1 && status >= 200 && status < 300 && url.href === target.href;
        return { checkedAt, hops, verdict: ok ? 'ok' : 'issue',
          reason: ok ? 'Переход ведёт на ожидаемую страницу' : 'Цепочка не ведёт на ожидаемый URL с ответом 2xx' };
      }
      if (!location) throw new Error('В ответе нет заголовка Location');
      url = new URL(location, url);
    }
    throw new Error('Слишком длинная цепочка редиректов');
  } catch (error) {
    return { checkedAt, hops, verdict: 'issue',
      reason: signal.aborted ? 'Проверка отменена или истёк таймаут' :
        error instanceof Error ? error.message.slice(0, 500) : 'Не удалось проверить редирект' };
  }
}
