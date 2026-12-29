import { useState } from 'react';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { findings, type Entry, type Snapshot } from './registry';

async function inspectHtml(html: string): Promise<Snapshot> {
  const { parse } = await import('parse5');
  // parse5 разбирает снимок как данные. Скрипты и ресурсы страницы не загружаются.
  const stack: DefaultTreeAdapterTypes.Node[] = [parse(html)];
  const counters = new Set<string>();
  const identified = new Set<string>();
  const record = (provider: string, evidence: string, pattern: RegExp) => {
    counters.add(provider);
    for (const match of evidence.matchAll(pattern)) {
      if (identified.size < 96) identified.add(provider + ' #' + match[1]);
    }
  };
  let forms = 0;
  while (stack.length) {
    const node = stack.pop();
    if (!node) break;
    if ('childNodes' in node) {
      for (const child of node.childNodes) stack.push(child);
    }
    if (!('tagName' in node)) continue;
    if (node.tagName === 'form') forms += 1;
    const source = node.attrs.filter(attr => ['src', 'href'].includes(attr.name)).map(attr => attr.value).join(' ');
    const script = node.tagName === 'script' ? node.childNodes.map(child => 'value' in child ? child.value : '').join(' ') : '';
    const evidence = source + ' ' + script;
    if (/mc\.yandex\.(ru|com)|\bym\s*\(\s*\d+\s*,\s*['"]init/i.test(evidence)) {
      record('Яндекс Метрика', evidence, /(?:\bym\s*\(\s*|mc\.yandex\.(?:ru|com)\/watch\/)(\d{1,20})\b/gi);
    }
    if (/top-fwz1\.mail\.ru|\b_tmr\.push/i.test(evidence)) {
      record('Top.Mail.Ru', evidence, /\bid\s*[:=]\s*["']?(\d{1,20})\b/gi);
    }
    if (/\bVK\.Retargeting|vk\.com\/rtrg/i.test(evidence)) {
      record('VK Pixel', evidence, /\b(VK-RTRG-[\w-]{1,40})\b/gi);
    }
    if (/googletagmanager\.com\/gtag\/js|google-analytics\.com\/analytics\.js|\bgtag\s*\(/i.test(evidence)) {
      record('Google Analytics', evidence, /\b((?:G|UA)-[\w-]{1,40})\b/gi);
    }
  }
  const withId = [...identified];
  const withoutId = [...counters].filter(provider => !withId.some(value => value.startsWith(provider + ' #')));
  return { forms, counters: [...withId, ...withoutId].sort() };
}

type Props = {
  entry: Entry;
  busy: boolean;
  close: () => void;
  update: (entry: Entry) => void;
};

export function Comparison({ entry, busy, close, update }: Props) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const issues = findings(entry);
  async function upload(side: 'before' | 'after', file?: File) {
    if (!file) return;
    setReading(true);
    setError('');
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('HTML должен быть меньше 2 МБ');
      const content = await file.text();
      if (!content.trim()) throw new Error('HTML-файл пуст');
      const next = { ...entry, [side]: await inspectHtml(content) };
      if (side === 'after') next.delivery = undefined;
      update(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось прочитать HTML');
    } finally {
      setReading(false);
    }
  }

  return (
    <section className="panel comparison" aria-labelledby="comparison-title">
      <div className="section-header"><h2 id="comparison-title">Сравнение страниц</h2><button disabled={reading} onClick={close}>Закрыть</button></div>
      <div className="columns">
        {(['before', 'after'] as const).map(side => {
          const snapshot = entry[side];
          const title = side === 'before' ? 'Старая страница' : 'Новая страница';
          const url = side === 'before' ? entry.old_url : entry.new_url;
          return <article key={side}>
            <h3>{title}</h3>
            <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
            <label>HTML · {title} <input type="file" accept=".html,.htm,text/html" disabled={busy || reading}
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                void upload(side, file);
              }} /></label>
            {snapshot ? <dl>
              <dt>Формы</dt><dd>{snapshot.forms}</dd>
              <dt>Счётчики</dt><dd>{snapshot.counters.join(', ') || 'Не найдены'}</dd>
            </dl> : <p>Загрузите HTML-снимок.</p>}
          </article>;
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      <h3>Результат проверки</h3>
      {issues.length ? <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul> : <p>Открытых вопросов нет.</p>}
      <div className="filters">
        {(['redirect', 'delivery'] as const).map(field => <label key={field}>
          {field === 'redirect' ? 'Редирект' : 'Доставка заявки'}
          <select value={entry[field] ?? ''} disabled={busy || reading} onChange={event => {
            const value = event.target.value;
            update({ ...entry, [field]: value === 'ok' || value === 'issue' ? value : undefined, reviewedAt: new Date().toISOString() });
          }}>
            <option value="">Не проверено</option><option value="ok">Подтверждено</option><option value="issue">Есть проблема</option>
          </select>
        </label>)}
      </div>
      {entry.redirectCheck && <details>
        <summary>HTTP-цепочка · {new Date(entry.redirectCheck.checkedAt).toLocaleString('ru-RU')}</summary>
        <p>{entry.redirectCheck.reason}</p>
        <ol>{entry.redirectCheck.hops.map(hop => <li key={hop.url}>{hop.status} · {hop.url}</li>)}</ol>
      </details>}
      <form className="review-note"
        onSubmit={event => {
          event.preventDefault();
          if (busy || reading) return;
          const note = new FormData(event.currentTarget).get('note');
          if (typeof note === 'string') update({ ...entry, note: note.trim(), reviewedAt: new Date().toISOString() });
        }}>
        <label>Заметка о проверке
          <textarea name="note" maxLength={1000} defaultValue={entry.note ?? ''} disabled={busy || reading}
            placeholder="Что ожидали и какой результат получили" />
        </label>
        <button disabled={busy || reading}>Сохранить заметку</button>
        {entry.reviewedAt && <small>Последняя ручная отметка: {new Date(entry.reviewedAt).toLocaleString('ru-RU')}</small>}
      </form>
    </section>
  );
}
