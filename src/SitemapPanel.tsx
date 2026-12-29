import { useState } from 'react';
import type { Entry } from './registry';

function normalize(value: string) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('В sitemap допустимы только HTTP(S)-адреса без учётных данных');
  }
  url.hash = '';
  return url.href;
}

function readSitemap(source: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('Загрузите XML без DOCTYPE и ENTITY');
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Некорректный XML');
  const root = xml.documentElement;
  if (root.localName === 'sitemapindex') throw new Error('Загрузите дочерний sitemap с элементами url');
  if (root.localName !== 'urlset') throw new Error('Ожидается корневой элемент urlset');
  const urls = [...root.children].filter(node => node.localName === 'url').map(node => {
    const loc = [...node.children].find(child => child.localName === 'loc')?.textContent;
    if (!loc?.trim()) throw new Error('В sitemap есть запись без loc');
    return normalize(loc);
  });
  return new Set(urls);
}

export function SitemapPanel({ entries }: { entries: Entry[] }) {
  const [urls, setUrls] = useState<Set<string>>();
  const [side, setSide] = useState<'new_url' | 'old_url'>('new_url');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const registry = new Set(entries.map(row => normalize(row[side])));
  const missingInRegistry = urls ? [...urls].filter(url => !registry.has(url)) : [];
  const missingInSitemap = urls ? [...registry].filter(url => !urls.has(url)) : [];

  async function load(file?: File) {
    if (!file) return;
    setBusy(true);
    setError('');
    setUrls(undefined);
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('Размер sitemap ограничен 4 МБ');
      setUrls(readSitemap(await file.text()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось прочитать sitemap');
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel">
    <h2>Сверка с sitemap</h2>
    <div className="filters">
      <label>Адреса в реестре
        <select value={side} onChange={event => setSide(event.target.value === 'old_url' ? 'old_url' : 'new_url')}>
          <option value="new_url">Новые</option><option value="old_url">Старые</option>
        </select>
      </label>
      <label>Файл sitemap.xml <input type="file" accept=".xml,text/xml,application/xml" disabled={busy}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void load(file);
        }} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {urls && <div className="columns">
      <details><summary>Нет в реестре · {missingInRegistry.length}</summary>
        <ul className="errors">{missingInRegistry.map(url => <li key={url}>{url}</li>)}</ul>
      </details>
      <details><summary>Нет в sitemap · {missingInSitemap.length}</summary>
        <ul className="errors">{missingInSitemap.map(url => <li key={url}>{url}</li>)}</ul>
      </details>
    </div>}
  </section>;
}
