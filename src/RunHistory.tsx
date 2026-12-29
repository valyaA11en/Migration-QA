import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRun, listRuns, RegistryConflict, saveRun } from './api';
import { compareRuns } from './runDiff';

const displayDate = (value: string) => new Date(value).toLocaleString('ru-RU');

export function RunHistory({ project, revision, disabled }: { project: string; revision: string; disabled: boolean }) {
  const client = useQueryClient();
  const queryKey = ['runs', project];
  const runs = useQuery({ queryKey, queryFn: ({ signal }) => listRuns(project, signal) });
  const [name, setName] = useState('');
  const [baseId, setBaseId] = useState('');
  const [targetId, setTargetId] = useState('');
  const first = baseId || runs.data?.[1]?.id || '';
  const second = targetId || runs.data?.[0]?.id || '';
  const comparable = !!first && !!second && first !== second;
  const before = useQuery({
    queryKey: ['run', project, first], enabled: comparable,
    queryFn: ({ signal }) => getRun(project, first, signal),
  });
  const after = useQuery({
    queryKey: ['run', project, second], enabled: comparable,
    queryFn: ({ signal }) => getRun(project, second, signal),
  });
  const capture = useMutation({
    mutationFn: (label: string) => saveRun(project, label, revision),
    onError: error => {
      if (error instanceof RegistryConflict) return client.invalidateQueries({ queryKey: ['registry', project] });
    },
    onSuccess: async run => {
      await client.invalidateQueries({ queryKey });
      setName('');
      setTargetId(run.id);
    },
  });
  const diff = comparable && before.data && after.data ? compareRuns(before.data.rows, after.data.rows) : null;

  return <section className="panel">
    <h2>История прогонов</h2>
    <p>Сохраните состояние реестра, чтобы сравнить замечания после исправлений.</p>
    <form className="filters" onSubmit={event => {
      event.preventDefault();
      if (!disabled && !capture.isPending && name.trim()) capture.mutate(name.trim());
    }}>
      <label>Название прогона <input required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="Перед публикацией" /></label>
      <button disabled={disabled || capture.isPending || !name.trim()}>Сохранить прогон</button>
    </form>
    {capture.isSuccess && <p role="status">Прогон сохранён.</p>}
    {(capture.isError || runs.isError) && <p role="alert">{capture.error?.message ?? runs.error?.message}</p>}
    {runs.isPending && <p role="status">Загружаем историю…</p>}
    {runs.data?.length === 1 && <p>Для сравнения сохраните ещё один прогон.</p>}
    {!!runs.data && runs.data.length >= 2 && <>
      <div className="filters">
        <label>Исходный прогон <select value={first} onChange={event => setBaseId(event.target.value)}>
          {runs.data.map(run => <option key={run.id} value={run.id}>{run.name} · {displayDate(run.createdAt)}</option>)}
        </select></label>
        <label>Прогон для сравнения <select value={second} onChange={event => setTargetId(event.target.value)}>
          {runs.data.map(run => <option key={run.id} value={run.id}>{run.name} · {displayDate(run.createdAt)}</option>)}
        </select></label>
      </div>
      {!comparable && <p>Выберите два разных прогона.</p>}
      {comparable && (before.isPending || after.isPending) && <p role="status">Сравниваем прогоны…</p>}
      {comparable && (before.isError || after.isError) && <p role="alert">{before.error?.message ?? after.error?.message}</p>}
    </>}
    {diff && <div className="run-results">
      {([[diff.resolved, 'Закрыто'], [diff.opened, 'Новые замечания'], [diff.unchanged, 'Остались']] as const).map(([items, label]) => (
        <details key={label}>
          <summary>{label} · {items.length}</summary>
          <ul className="errors">{items.map(({ row, issue }) =>
            <li key={row.old_url + issue.code}>{row.old_url} · {issue.label}</li>)}</ul>
        </details>
      ))}
      {([[diff.added, 'Добавлены страницы'], [diff.removed, 'Исключены страницы']] as const).map(([items, label]) => (
        <details key={label}><summary>{label} · {items.length}</summary>
          <ul className="errors">{items.map(row => <li key={row.old_url}>{row.old_url}</li>)}</ul>
        </details>
      ))}
    </div>}
  </section>;
}
