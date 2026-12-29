import type { Entry, RedirectCheck } from './registry';

export class RegistryConflict extends Error {}

type Registry = { entries: Entry[]; revision: string };
type Update = { entries: Entry[]; revision: string };

export async function requestRegistry(signal?: AbortSignal, update?: Update): Promise<Registry> {
  const response = await fetch('/api/registry', {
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

export async function checkRedirect(id: string, signal: AbortSignal): Promise<RedirectCheck> {
  const response = await fetch('/api/redirects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Не удалось проверить редирект');
  return result;
}
