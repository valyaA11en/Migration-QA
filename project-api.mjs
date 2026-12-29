import { z } from 'zod';
import { auditEntry } from './src/registry.ts';

export function projectFromRequest(req) {
  return requestSearch(req).get('project') || 'default';
}

function requestSearch(req) {
  return new URL(req.originalUrl ?? req.url, 'http://127.0.0.1').searchParams;
}

async function parseBody(req) {
  let body = '';
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    body += chunk.toString();
    if (body.length > 8192) return undefined;
  }
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

const hostname = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const projectInput = z.object({
  name: z.string().trim().min(1).max(80),
  hosts: z.array(z.string().trim().toLowerCase().regex(hostname)).max(20),
});

export function mountProjectApi(server, store, acceptsJson) {
  function endpoint(path, handler) {
    server.middlewares.use(path, async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      const respond = (status, data) => {
        res.statusCode = status;
        res.end(JSON.stringify(data));
      };
      if (['POST', 'PUT'].includes(req.method) && !acceptsJson(req)) {
        return respond(403, { error: 'Запрос должен исходить из приложения' });
      }
      try {
        await handler(req, respond);
      } catch {
        respond(500, { error: 'Не удалось выполнить операцию' });
      }
    });
  }

  endpoint('/api/projects', async (req, respond) => {
    if (req.method === 'GET') return respond(200, store.projects());
    if (!['POST', 'PUT'].includes(req.method)) return respond(405, { error: 'Метод недоступен' });
    const parsed = projectInput.safeParse(await parseBody(req));
    if (!parsed.success) return respond(400, { error: 'Укажите название и до 20 доменов без протокола и порта' });
    const { name, hosts } = parsed.data;
    const unique = [...new Set(hosts)];
    if (req.method === 'POST') return respond(201, store.createProject(name, unique));
    const id = projectFromRequest(req);
    return store.configureProject(id, name, unique)
      ? respond(200, { id, name, hosts: unique }) : respond(404, { error: 'Проект не найден' });
  });

  endpoint('/api/runs', async (req, respond) => {
    const project = projectFromRequest(req);
    const current = store.readRegistry(project);
    if (!current) return respond(404, { error: 'Проект не найден' });
    if (req.method === 'GET') {
      const id = requestSearch(req).get('run');
      if (!id) return respond(200, store.runs(project));
      const run = store.run(project, id);
      return run ? respond(200, run) : respond(404, { error: 'Прогон не найден' });
    }
    if (req.method !== 'POST') return respond(405, { error: 'Метод недоступен' });
    const parsed = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(await parseBody(req));
    if (!parsed.success) return respond(400, { error: 'Укажите название прогона' });
    if (!current.entries.length) return respond(400, { error: 'Добавьте страницы в реестр' });
    if (req.headers['if-match'] !== current.revision) {
      return respond(412, { error: 'Реестр изменился. Обновите данные и повторите сохранение.' });
    }
    const saved = store.createRun(project, parsed.data.name, current.entries.map(auditEntry), current.revision);
    return saved ? respond(201, saved) : respond(412, { error: 'Реестр изменился. Повторите сохранение.' });
  });
}
