import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { RegistryConflict, listProjects, requestRegistry } from './api';
import { ProjectPicker, projectsKey } from './ProjectPicker';
import { RunHistory } from './RunHistory';
import { ImportPanel } from './ImportPanel';
import { createDemo } from './demo';
import { inspectFolder } from './batch';
import { auditEntry, exportReport, type Entry } from './registry';
import { Comparison } from './Comparison';
import { releaseStatus } from './audit';
import { SitemapPanel } from './SitemapPanel';
import { SeoImport } from './SeoImport';

const pageSize = 25;
const emptyEntries: Entry[] = [];

export function App() {
  const [params, setParams] = useSearchParams();
  const projects = useQuery({ queryKey: projectsKey, queryFn: ({ signal }) => listProjects(signal) });
  const active = projects.data?.find(project => project.id === (params.get('project') ?? 'default'));

  function select(id: string) {
    if (active?.id === id) return;
    setParams(id === 'default' ? {} : { project: id });
  }

  return <>
    <header className="masthead"><div className="masthead-inner">
      <h1>Migration QA</h1>
      {active && <nav aria-label="Разделы проекта">
        <a href="#registry">Реестр</a><a href="#tools">Импорт и сверка</a><a href="#history">Прогоны</a>
      </nav>}
    </div></header>
    <main>
      {projects.isPending && <p role="status">Загружаем проекты…</p>}
      {projects.isError && <p role="alert">{projects.error.message} <button onClick={() => projects.refetch()}>Повторить</button></p>}
      {projects.isSuccess && !active && <p role="alert">Проект не найден. <button onClick={() => select('default')}>Открыть основной проект</button></p>}
      {active && <>
        <ProjectPicker projects={projects.data ?? []} active={active} select={select} />
        <Registry key={active.id} project={active.id} name={active.name} />
      </>}
    </main>
  </>;
}

function Registry({ project, name }: { project: string; name: string }) {
  const queryKey = ['registry', project];
  const client = useQueryClient();
  const registry = useQuery({ queryKey, queryFn: ({ signal }) => requestRegistry(signal, undefined, project) });
  const save = useMutation({
    mutationFn: (update: { entries: Entry[]; revision: string }) => requestRegistry(undefined, update, project),
    onError: error => {
      if (error instanceof RegistryConflict) return client.invalidateQueries({ queryKey });
    },
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: result => client.setQueryData(queryKey, result),
  });
  const [params, setParams] = useSearchParams();
  const batchController = useRef<AbortController | null>(null);
  const [batch, setBatch] = useState<{ total: number; completed: number; running: boolean; message?: string }>();
  useEffect(() => () => batchController.current?.abort(), []);
  const entries = registry.data?.entries ?? emptyEntries;
  const busy = save.isPending || !!batch?.running;
  const search = params.get('q') ?? '';
  const folder = params.get('folder') ?? '';
  const status = params.get('status') ?? '';
  const selected = entries.find(entry => entry.id === params.get('entry'));
  const folders = [...new Set(entries.map(entry => entry.folder))].sort();
  const audit = useMemo(() => entries.map(auditEntry), [entries]);
  const scopedAudit = audit.filter(row => !folder || row.folder === folder);
  const release = releaseStatus(scopedAudit);
  const openUrls = new Set(audit.filter(row => row.issues.length).map(row => row.old_url));
  const remaining = openUrls.size;
  const filtered = entries.filter(entry => {
    const matchesText = [entry.old_url, entry.new_url, entry.folder]
      .some(value => value.toLowerCase().includes(search.trim().toLowerCase()));
    const pending = openUrls.has(entry.old_url);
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

  function saveEntries(next: Entry[], onSuccess?: () => void) {
    if (!registry.data) return;
    save.mutate({ entries: next, revision: registry.data.revision }, { onSuccess });
  }

  async function runBatch() {
    if (busy || batchController.current) return;
    const scope = entries.filter(row => !folder || row.folder === folder);
    if (!scope.length) return;
    const controller = new AbortController();
    batchController.current = controller;
    setBatch({ total: scope.length, completed: 0, running: true });
    const { results, failure } = await inspectFolder(scope, project, controller.signal, completed => {
      setBatch({ total: scope.length, completed, running: true });
    });
    batchController.current = null;
    setBatch({
      total: scope.length,
      completed: results.size,
      running: false,
      message: failure ?? (controller.signal.aborted ? 'Проверка остановлена' : 'Проверка завершена'),
    });
    if (results.size) saveEntries(entries.map(row => {
      const result = results.get(row.id);
      return result ? { ...row, redirect: result.verdict, redirectCheck: result } : row;
    }));
  }

  return (
    <div className="workspace">
      <header className="registry-header">
        <div><h2>{name}</h2><p>Реестр проверок перед переносом сайта</p></div>
        <button disabled={!remaining || save.isPending} onClick={() => exportReport(entries)}>Скачать отчёт CSV</button>
      </header>
      {registry.isPending && <p role="status">Загружаем реестр…</p>}
      {registry.isError && <p role="alert">{registry.error.message} <button onClick={() => registry.refetch()}>Повторить</button></p>}
      {registry.isSuccess && <>
        <div className="workspace-grid">
          <section className="panel registry" id="registry">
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
            <aside className="release" aria-label="Готовность к релизу" data-state={release.blockers ? 'blocked' : undefined}>
              <strong>{release.verdict}</strong>
              <span>Блокеры: {release.blockers}</span>
              <span>На проверке: {release.review}</span>
              <span>Готово: {release.ready}</span>
            </aside>
            <div className="batch">
              <button className="secondary" disabled={busy || !entries.some(row => !folder || row.folder === folder)}
                onClick={() => void runBatch()}>{folder ? 'Проверить редиректы в папке' : 'Проверить все редиректы'}</button>
              {batch?.running && <button onClick={() => batchController.current?.abort()}>Остановить</button>}
              {batch && <p role="status">{batch.completed} из {batch.total}. {batch.message}</p>}
            </div>
            {selected && <Comparison key={selected.id + selected.new_url} entry={selected} busy={busy}
              close={() => {
                changeParam('entry', '');
                document.getElementById('row-' + selected.id)?.focus();
              }}
              update={entry => saveEntries(entries.map(row => row.id === entry.id ? entry : row))} />}
            <div className="table-scroll" role="region" aria-label="Таблица страниц" tabIndex={0}>
              <table>
                <thead><tr><th>Страница</th><th>Папка</th><th>Формы</th><th>Счётчики</th><th>Редирект</th><th>Статус</th></tr></thead>
                <tbody>{filtered.slice((page - 1) * pageSize, page * pageSize).map(entry => (
                  <tr key={entry.id}>
                    <th scope="row"><button className="link" id={'row-' + entry.id} aria-expanded={selected?.id === entry.id} onClick={() => changeParam('entry', entry.id)}>{entry.old_url}</button><small>{entry.new_url}</small></th>
                    <td>{entry.folder}</td>
                    <td>{entry.before && entry.after ? `${entry.before.forms} → ${entry.after.forms}` : 'Ожидает HTML'}</td>
                    <td>{entry.before && entry.after ? `${entry.before.counters.length} → ${entry.after.counters.length}` : 'Ожидает HTML'}</td>
                    <td>{entry.redirect === 'ok' ? 'Проверен' : entry.redirect === 'issue' ? 'Ошибка' : 'Ожидает проверки'}</td>
                    <td><span className={openUrls.has(entry.old_url) ? 'pending' : 'done'}>{openUrls.has(entry.old_url) ? 'Нужно проверить' : 'Проверено'}</span></td>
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


          <aside className="workspace-tools" id="tools" aria-label="Импорт и сверка">
            <ImportPanel entries={entries} busy={busy} save={saveEntries} />
            {!entries.length && <button className="secondary" disabled={busy} onClick={() => saveEntries(createDemo())}>Загрузить демо-реестр</button>}
            <SeoImport entries={entries} busy={busy} save={saveEntries} />
            <SitemapPanel entries={entries} />
          </aside>
          <div className="history" id="history">
            <RunHistory project={project} revision={registry.data.revision} disabled={busy || !entries.length} />
          </div>
        </div>
        {save.isError && <p role="alert">{save.error.message}</p>}
        </>}
      </div>
    );
  }
