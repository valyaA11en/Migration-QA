import type { Entry } from './registry';

export async function requestRegistry(signal?: AbortSignal, entries?: Entry[]): Promise<Entry[]> {
  const response = await fetch('/api/registry', {
    signal,
    ...(entries && {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entries),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Ошибка API');
  return result;
}
