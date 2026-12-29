import { useState } from 'react';
import { inspectHtml } from './inspectHtml';
import type { Entry } from './registry';

function snapshotPath(value: string) {
  const url = new URL(value);
  const path = url.pathname.endsWith('.html') ? url.pathname : url.pathname.replace(/\/$/, '') + '/index.html';
  return url.host + path;
}

export function SeoImport({ entries, busy, save }: {
  entries: Entry[];
  busy: boolean;
  save: (rows: Entry[], onSuccess?: () => void) => void;
}) {
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function importFolder(files: File[]) {
    if (!files.length) return;
    setReading(true);
    setError('');
    setMessage('');
    try {
      if (files.length > 2000 || files.reduce((total, file) => total + file.size, 0) > 48 * 1024 * 1024) {
        throw new Error('В одном импорте допустимо до 2000 файлов и 48 МБ');
      }
      const paths = new Map(files.map(file => [file.webkitRelativePath.split('/').slice(1).join('/'), file]));
      const expected = new Map<string, number>();
      for (const entry of entries) {
        for (const [prefix, url] of [['old', entry.old_url], ['new', entry.new_url]]) {
          const key = prefix + '/' + snapshotPath(url);
          expected.set(key, (expected.get(key) ?? 0) + 1);
        }
      }
      let matched = 0;
      let skipped = 0;
      const updated: Entry[] = [];
      for (const entry of entries) {
        const next = { ...entry };
        for (const [side, prefix] of [['before', 'old'], ['after', 'new']] as const) {
          const key = prefix + '/' + snapshotPath(side === 'before' ? entry.old_url : entry.new_url);
          const file = paths.get(key);
          if (!file) continue;
          if (!file.size || file.size > 2 * 1024 * 1024 || expected.get(key) !== 1) {
            skipped += 1;
            continue;
          }
          next[side] = await inspectHtml(await file.text());
          if (side === 'after') next.delivery = undefined;
          matched += 1;
        }
        updated.push(next);
      }
      if (!matched) throw new Error('Подходящие HTML-снимки не найдены');
      save(updated, () => setMessage(`Загружено снимков: ${matched}. Пропущено совпадений: ${skipped}.`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось прочитать папку');
    } finally {
      setReading(false);
    }
  }

  return <section className="panel">
    <h2>Пакетный импорт HTML</h2>
    <p>Папка со снимками вида <code>old/домен/путь/index.html</code> и <code>new/домен/путь/index.html</code>.</p>
    <label>Папка со снимками <input type="file" multiple webkitdirectory=""
      disabled={busy || reading || !entries.length}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        void importFolder(files);
      }} /></label>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
