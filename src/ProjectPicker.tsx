import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateProject, type Project } from './api';

export const projectsKey = ['projects'];

export function ProjectPicker({ projects, active, select }: {
  projects: Project[];
  active: Project;
  select: (id: string) => void;
}) {
  const [mode, setMode] = useState<'new' | 'edit'>();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (input: { name: string; hosts: string[] }) => updateProject(input, mode === 'edit' ? active.id : undefined),
    onSuccess: async project => {
      await client.invalidateQueries({ queryKey: projectsKey });
      setMode(undefined);
      select(project.id);
    },
  });

  return <section className="project-bar" aria-label="Проекты">
    <div className="filters">
      <label>Проект
        <select value={active.id} disabled={save.isPending} onChange={event => {
          save.reset();
          setMode(undefined);
          select(event.target.value);
        }}>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </label>
      <button className="secondary" disabled={save.isPending} onClick={() => { save.reset(); setMode('new'); }}>Новый проект</button>
      <button className="secondary" disabled={save.isPending} onClick={() => { save.reset(); setMode('edit'); }}>Настройки проекта</button>
    </div>
    {mode && <form key={mode + active.id} className="project-form" onSubmit={event => {
      event.preventDefault();
      if (save.isPending) return;
      const data = new FormData(event.currentTarget);
      const name = String(data.get('name') ?? '').trim();
      const hosts = String(data.get('hosts') ?? '').split(',').map(host => host.trim()).filter(Boolean);
      save.mutate({ name, hosts });
    }}>
      <label>Название <input name="name" required maxLength={80} defaultValue={mode === 'edit' ? active.name : ''} /></label>
      <label>Домены для проверки редиректов
        <input name="hosts" placeholder="old.example.com, new.example.com" maxLength={5000}
          defaultValue={mode === 'edit' ? active.hosts?.join(', ') : ''} />
      </label>
      <p>Домены проекта должны входить в список разрешённых на сервере.</p>
      <button disabled={save.isPending}>Сохранить проект</button>
      <button type="button" className="secondary" disabled={save.isPending} onClick={() => setMode(undefined)}>Отмена</button>
      {save.isError && <p role="alert">{save.error.message}</p>}
    </form>}
  </section>;
}
