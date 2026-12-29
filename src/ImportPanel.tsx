import { useMemo, useState } from 'react';
import { previewCsv, type Entry } from './registry';

type Props = {
  entries: Entry[];
  busy: boolean;
  save: (rows: Entry[], onSuccess?: () => void) => void;
};

export function ImportPanel({ entries, busy, save }: Props) {
  const [source, setSource] = useState('');
  const [fileError, setFileError] = useState('');
  const [reading, setReading] = useState(false);
  const [sync, setSync] = useState(false);
  const [confirmedRemoval, setConfirmedRemoval] = useState('');
  const preview = useMemo(() => source ? previewCsv(source, sync ? [] : entries) : null, [source, sync, entries]);
  const previous = new Map(entries.map(row => [row.old_url, row]));
  const imported = new Set(preview?.entries.map(row => row.old_url));
  const added = preview?.entries.filter(row => !previous.has(row.old_url)) ?? [];
  const changed = preview?.entries.filter(row => {
    const old = previous.get(row.old_url);
    return old && (old.new_url !== row.new_url || old.folder !== row.folder);
  }) ?? [];
  const removed = sync && preview ? entries.filter(row => !imported.has(row.old_url)) : [];
  const removalKey = removed.map(row => row.id).sort().join(',');
  const confirmed = confirmedRemoval === removalKey;
  const blocked = busy || reading || !preview?.entries.length || !!preview.errors.length ||
    (removed.length > 0 && !confirmed);

  async function readCsv(file?: File) {
    if (!file) return;
    setReading(true);
    setFileError('');
    setSource('');
    setConfirmedRemoval('');
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('CSV должен быть меньше 2 МБ');
      const content = await file.text();
      if (!content.trim()) throw new Error('CSV пуст');
      setSource(content);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'Не удалось прочитать файл');
    } finally {
      setReading(false);
    }
  }

  function applyImport() {
    if (!preview || blocked) return;
    const rows = preview.entries.map(row => {
      const old = previous.get(row.old_url);
      if (!old) return { ...row, id: crypto.randomUUID() };
      if (old.new_url === row.new_url) return { ...old, folder: row.folder };
      // Старая страница та же, но сравнение, редирект и доставку нужно проверить заново.
      return { ...row, id: old.id, before: old.before };
    });
    save(sync ? rows : [...entries, ...rows], () => {
      setSource('');
      setConfirmedRemoval('');
    });
  }

  return <section className="panel import">
    <h2>Импорт реестра</h2>
    <div className="filters">
      <label>Режим импорта
        <select value={sync ? 'sync' : 'append'} disabled={reading || busy} onChange={event => {
          setSync(event.target.value === 'sync');
          setConfirmedRemoval('');
        }}>
          <option value="append">Добавить страницы</option>
          <option value="sync">Синхронизировать с полным CSV</option>
        </select>
      </label>
      <label>CSV с адресами <input type="file" accept=".csv,text/csv" disabled={reading || busy}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void readCsv(file);
        }} /></label>
    </div>
    {fileError && <p role="alert">{fileError}</p>}
    {preview && <div>
      <p>Готово к импорту: {preview.entries.length}. Ошибок: {preview.errors.length}.</p>
      {!!preview.errors.length && <ul className="errors">{preview.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
      {sync && !preview.errors.length && <div className="filters">
        <details><summary>Новые: {added.length}</summary><ul className="errors">{added.map(row => <li key={row.old_url}>{row.old_url}</li>)}</ul></details>
        <details><summary>Изменённые: {changed.length}</summary><ul className="errors">{changed.map(row => <li key={row.old_url}>{row.old_url} → {row.new_url}</li>)}</ul></details>
        <details><summary>Пропавшие: {removed.length}</summary><ul className="errors">{removed.map(row => <li key={row.id}>{row.old_url}</li>)}</ul></details>
      </div>}
      {!!removed.length && !preview.errors.length && <label className="check-label">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmedRemoval(event.target.checked ? removalKey : '')} />
        Удалить страницы, которых нет в CSV
      </label>}
      <button disabled={blocked} onClick={applyImport}>Сохранить импорт</button>
    </div>}
  </section>;
}
