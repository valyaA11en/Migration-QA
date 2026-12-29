import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { requestRegistry } from './api';
import { exportReport, findings, previewCsv, type Entry } from './registry';
import { Comparison } from './Comparison';

const queryKey = ['registry'];
const pageSize = 25;

export function App() {
  const client = useQueryClient();
  const registry = useQuery({ queryKey, queryFn: ({ signal }) => requestRegistry(signal) });
  const save = useMutation({
    mutationFn: (entries: Entry[]) => requestRegistry(undefined, entries),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: entries => client.setQueryData(queryKey, entries),
  });
  const [params, setParams] = useSearchParams();
  const [source, setSource] = useState('');
  const [fileError, setFileError] = useState('');
  const [reading, setReading] = useState(false);
  const entries = registry.data ?? [];
  const preview = source ? previewCsv(source, entries) : null;
  const search = params.get('q') ?? '';
  const folder = params.get('folder') ?? '';
  const status = params.get('status') ?? '';
  const selected = entries.find(entry => entry.id === params.get('entry'));
  const folders = [...new Set(entries.map(entry => entry.folder))].sort();
  const remaining = entries.filter(entry => findings(entry).length).length;
  const filtered = entries.filter(entry => {
    const matchesText = [entry.old_url, entry.new_url, entry.folder]
      .some(value => value.toLowerCase().includes(search.trim().toLowerCase()));
    const pending = findings(entry).length > 0;
    return matchesText && (!folder || folder === entry.folder) &&
      (status === 'pending' ? pending : status !== 'done' || !pending);
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const requestedPage = Number.parseInt(params.get('page') ?? '1', 10) || 1;
  const page = Math.max(1, Math.min(requestedPage, pageCount));

  function changeParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (['q', 'folder', 'status'].includes(key)) next.delete('page');
    setParams(next, { replace: key === 'q' });
  }

  async function readCsv(file?: File) {
    if (!file) return;
    setReading(true);
    setFileError('');
    setSource('');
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

  return (
    <main>
      <header>
        <div><h1>Migration QA</h1><p>Реестр проверок перед переносом сайта</p></div>
        <button disabled={!remaining || save.isPending} onClick={() => exportReport(entries)}>Скачать отчёт CSV</button>
      </header>
      {registry.isPending && <p role="status">Загружаем реестр…</p>}
      {registry.isError && <p role="alert">{registry.error.message} <button onClick={() => registry.refetch()}>Повторить</button></p>}
      {registry.isSuccess && <>
        <section className="panel import">
          <h2>Импорт реестра</h2>
          <label>CSV с адресами <input type="file" accept=".csv,text/csv" disabled={reading || save.isPending}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              void readCsv(file);
            }} /></label>
          {fileError && <p role="alert">{fileError}</p>}
          {preview && <div>
            <p>Готово к импорту: {preview.entries.length}. Ошибок: {preview.errors.length}.</p>
            {!!preview.errors.length && <ul className="errors">{preview.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
            <button disabled={!preview.entries.length || !!preview.errors.length || save.isPending}
              onClick={() => save.mutate([...entries, ...preview.entries.map(row => ({ ...row, id: crypto.randomUUID() }))], { onSuccess: () => setSource('') })}>
              Сохранить импорт
            </button>
          </div>}
        </section>

        <section className="panel">
          <h2>Страницы</h2>
          <p aria-live="polite">Осталось проверить: <strong>{remaining}</strong> из {entries.length}</p>
          <div className="filters">
            <label>Поиск <input value={search} onChange={event => changeParam('q', event.target.value)} placeholder="URL или папка" /></label>
            <label>Папка <select value={folder} onChange={event => changeParam('folder', event.target.value)}>
              <option value="">Все папки</option>
              {folders.map(value => <option key={value}>{value}</option>)}
            </select></label>
            <label>Статус <select value={status} onChange={event => changeParam('status', event.target.value)}>
              <option value="">Все статусы</option><option value="pending">Нужно проверить</option><option value="done">Проверено</option>
            </select></label>
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Страница</th><th>Папка</th><th>Формы</th><th>Счётчики</th><th>Редирект</th><th>Статус</th></tr></thead>
              <tbody>{filtered.slice((page - 1) * pageSize, page * pageSize).map(entry => (
                <tr key={entry.id}>
                  <th scope="row"><button className="link" onClick={() => changeParam('entry', entry.id)}>{entry.old_url}</button><small>{entry.new_url}</small></th>
                  <td>{entry.folder}</td>
                  <td>{entry.before && entry.after ? `${entry.before.forms} → ${entry.after.forms}` : 'Ожидает HTML'}</td>
                  <td>{entry.before && entry.after ? `${entry.before.counters.length} → ${entry.after.counters.length}` : 'Ожидает HTML'}</td>
                  <td>{entry.redirect === 'ok' ? 'Проверен' : entry.redirect === 'issue' ? 'Ошибка' : 'Ожидает проверки'}</td>
                  <td><span className={findings(entry).length ? 'pending' : 'done'}>{findings(entry).length ? 'Нужно проверить' : 'Проверено'}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {!filtered.length && <p>{entries.length ? 'По этим фильтрам страниц нет.' : 'Загрузите CSV, чтобы начать проверку.'}</p>}
          {pageCount > 1 && <nav aria-label="Страницы реестра">
            <button disabled={page === 1} onClick={() => changeParam('page', String(page - 1))}>Назад</button>
            <span>{page} / {pageCount}</span>
            <button disabled={page === pageCount} onClick={() => changeParam('page', String(page + 1))}>Дальше</button>
          </nav>}
        </section>

        {selected && <Comparison key={selected.id} entry={selected} busy={save.isPending}
          close={() => changeParam('entry', '')}
          update={entry => save.mutate(entries.map(row => row.id === entry.id ? entry : row))} />}
        {save.isError && <p role="alert">{save.error.message}</p>}
      </>}
    </main>
  );
}
