import { defineConfig } from 'vite';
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
  counters: z.array(z.string().max(80)).max(10),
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
})).max(5000);

function mountApi(server) {
  server.middlewares.use('/api/registry', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const respond = (status, data) => {
      res.statusCode = status;
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'GET') {
        try {
          return respond(200, registry.parse(JSON.parse(readFileSync(join(dataDir, 'registry.json'), 'utf8'))));
        } catch (error) {
          if (error.code === 'ENOENT') return respond(200, []);
          throw error;
        }
      }
      if (req.method !== 'PUT') return respond(405, { error: 'Метод недоступен' });
      if (req.headers.origin !== 'http://' + req.headers.host ||
          req.headers['content-type'] !== 'application/json') {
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
      mkdirSync(dataDir, { recursive: true });
      // Замена файла оставляет предыдущий реестр целым при ошибке записи.
      writeFileSync(join(dataDir, 'registry.tmp'), JSON.stringify(entries));
      renameSync(join(dataDir, 'registry.tmp'), join(dataDir, 'registry.json'));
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
