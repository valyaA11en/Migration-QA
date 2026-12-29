import type { Entry, RedirectCheck } from './registry';
import type { AuditRow } from './audit';

export class RegistryConflict extends Error {}

type Registry = { entries: Entry[]; revision: string };
type Update = { entries: Entry[]; revision: string };

export async function requestRegistry(signal?: AbortSignal, update?: Update, project = 'default'): Promise<Registry> {
  const response = await fetch(projectUrl('/api/registry', project), {
    signal,
    ...(update && {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'If-Match': update.revision },
      body: JSON.stringify(update.entries),
    }),
  });
  const result = await response.json();
  if (response.status === 412) throw new RegistryConflict(result.error);
  if (!response.ok) throw new Error(result.error ?? 'Ошибка API');
  const revision = response.headers.get('etag');
  if (!revision) throw new Error('В ответе API нет версии реестра');
  return { entries: result, revision };
}

export async function checkRedirect(id: string, signal: AbortSignal, project: string): Promise<RedirectCheck> {
  const response = await fetch(projectUrl('/api/redirects', project), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Не удалось проверить редирект');
  return result;
}
export type Project = { id: string; name: string; hosts: string[] | null };
type Run = { id: string; name: string; createdAt: string; total: number };

function projectUrl(path: string, project: string, run?: string) {
  if (project === 'default' && !run) return path;
  const query = new URLSearchParams({ project });
  if (run) query.set('run', run);
  return path + '?' + query.toString();
}

async function json<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const result = await response.json();
  if (response.status === 412) throw new RegistryConflict(result.error);
  if (!response.ok) throw new Error(result.error ?? 'Ошибка API');
  return result;
}

export function listProjects(signal: AbortSignal) {
  return json<Project[]>('/api/projects', { signal });
}

export function updateProject(input: { name: string; hosts: string[] }, project?: string) {
  return json<Project>(projectUrl('/api/projects', project ?? 'default'), {
    method: project ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function listRuns(project: string, signal: AbortSignal) {
  return json<Run[]>(projectUrl('/api/runs', project), { signal });
}

export function getRun(project: string, id: string, signal: AbortSignal) {
  return json<Run & { rows: AuditRow[] }>(projectUrl('/api/runs', project, id), { signal });
}

export function saveRun(project: string, name: string, revision: string) {
  return json<Run>(projectUrl('/api/runs', project), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'If-Match': revision },
    body: JSON.stringify({ name }),
  });
}
