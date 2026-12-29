import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { inspectRedirect, redirectCheckingEnabled } from './redirects.mjs';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { join } from 'node:path';
const dataDir = process.env.MIGRATION_QA_DATA ?? 'data';

const address = z.string().max(4096).url().refine(value => {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
});
const snapshot = z.object({
  forms: z.number().int().nonnegative(),
  counters: z.array(z.string().max(80)).max(100),
  seo: z.object({
    title: z.string().max(1000), h1: z.array(z.string().max(1000)).max(20),
    canonical: z.string().max(4096), robots: z.array(z.string().max(500)).max(20),
  }).optional(),
});
const registry = z.array(z.object({
  id: z.string().uuid(),
  old_url: address,
  new_url: address,
  folder: z.string().max(4096),
  before: snapshot.optional(),
  after: snapshot.optional(),
  redirect: z.enum(['ok', 'issue']).optional(),
  delivery: z.enum(['ok', 'issue']).optional(),
  note: z.string().max(1000).optional(),
  reviewedAt: z.iso.datetime().optional(),
  redirectCheck: z.object({
    checkedAt: z.iso.datetime(),
    verdict: z.enum(['ok', 'issue']),
    reason: z.string().max(500),
    hops: z.array(z.object({ url: address, status: z.number().int().min(100).max(599) })).max(6),
  }).optional(),
})).max(5000);

function readRegistry() {
  try {
    const raw = readFileSync(join(dataDir, 'registry.json'), 'utf8');
    return { entries: registry.parse(JSON.parse(raw)), revision: revisionOf(raw) };
  } catch (error) {
    if (error.code === 'ENOENT') return { entries: [], revision: revisionOf('[]') };
    throw error;
  }
}

function revisionOf(raw) {
  return '"' + createHash('sha256').update(raw).digest('hex') + '"';
}

function acceptsJson(req) {
  return req.headers.origin === 'http://' + req.headers.host &&
    req.headers['content-type'] === 'application/json';
}

const runningChecks = new Set();

function mountApi(server) {
  server.middlewares.use('/api/redirects', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const respond = (status, data) => {
      if (res.destroyed) return;
      res.statusCode = status;
      res.end(JSON.stringify(data));
    };
    if (req.method !== 'POST') return respond(405, { error: 'Метод недоступен' });
    if (!acceptsJson(req)) return respond(403, { error: 'Запрос должен исходить из приложения' });
    if (!redirectCheckingEnabled()) return respond(503, { error: 'Укажите разрешённые домены в MIGRATION_QA_REDIRECT_HOSTS' });
    if (runningChecks.size >= 4) return respond(429, { error: 'Слишком много одновременных проверок' });
    const abort = new AbortController();
    const disconnect = () => abort.abort();
    res.once('close', disconnect);
    runningChecks.add(abort);
    try {
      let body = '';
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        body += chunk.toString();
        if (body.length > 256) return respond(413, { error: 'Слишком большой запрос' });
      }
      let parsed;
      try {
        parsed = z.object({ id: z.uuid() }).safeParse(JSON.parse(body));
      } catch {
        return respond(400, { error: 'Некорректный JSON' });
      }
      if (!parsed.success) return respond(400, { error: 'Некорректный идентификатор' });
      const entry = readRegistry().entries.find(row => row.id === parsed.data.id);
      if (!entry) return respond(404, { error: 'Страница не найдена' });
      return respond(200, await inspectRedirect(entry, abort.signal));
    } catch {
      return respond(500, { error: 'Проверка завершилась ошибкой' });
    } finally {
      runningChecks.delete(abort);
      res.off('close', disconnect);
    }
  });
  server.middlewares.use('/api/registry', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const respond = (status, data) => {
      res.statusCode = status;
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'GET') {
        const { entries, revision } = readRegistry();
        res.setHeader('ETag', revision);
        return respond(200, entries);
      }
      if (req.method !== 'PUT') return respond(405, { error: 'Метод недоступен' });
      if (!acceptsJson(req)) {
        return respond(403, { error: 'Запрос должен исходить из приложения' });
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) return respond(413, { error: 'Реестр слишком большой' });
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return respond(400, { error: 'Некорректный JSON' });
      }
      const parsed = registry.safeParse(body);
      if (!parsed.success) return respond(400, { error: 'Проверьте размер и формат реестра' });
      const entries = parsed.data;
      if (new Set(entries.map(row => row.old_url)).size !== entries.length ||
          new Set(entries.map(row => row.id)).size !== entries.length) {
        return respond(400, { error: 'В реестре есть дубликаты' });
      }
      if (req.headers['if-match'] !== readRegistry().revision) {
        return respond(412, { error: 'Реестр изменился. Проверьте обновлённые данные и повторите действие.' });
      }
      const raw = JSON.stringify(entries);
      mkdirSync(dataDir, { recursive: true });
      // Замена файла оставляет предыдущий реестр целым при ошибке записи.
      writeFileSync(join(dataDir, 'registry.tmp'), raw);
      renameSync(join(dataDir, 'registry.tmp'), join(dataDir, 'registry.json'));
      res.setHeader('ETag', revisionOf(raw));
      return respond(200, entries);
    } catch {
      return respond(500, { error: 'Не удалось прочитать или сохранить реестр' });
    }
  });
}

export default defineConfig({
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**'] } },
  plugins: [{ name: 'migration-qa-api', configureServer: mountApi, configurePreviewServer: mountApi }],
});
