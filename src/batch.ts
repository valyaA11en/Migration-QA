import { checkRedirect } from './api';
import type { Entry, RedirectCheck } from './registry';

export async function inspectFolder(
  entries: Entry[],
  project: string,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
) {
  const results = new Map<string, RedirectCheck>();
  let failure: string | undefined;
  for (const entry of entries) {
    if (signal.aborted) break;
    try {
      results.set(entry.id, await checkRedirect(entry.id, signal, project));
      onProgress(results.size);
    } catch (error) {
      if (!signal.aborted) failure = error instanceof Error ? error.message : 'Ошибка проверки';
      break;
    }
  }
  return { results, failure };
}
