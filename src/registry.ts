import Papa from 'papaparse';
import { seoIssues, type AuditRow, type Issue } from './audit';

export type Entry = {
  id: string;
  old_url: string;
  new_url: string;
  folder: string;
  before?: Snapshot;
  after?: Snapshot;
  redirect?: 'ok' | 'issue';
  delivery?: 'ok' | 'issue';
  note?: string;
  reviewedAt?: string;
  redirectCheck?: RedirectCheck;
};

export type RedirectCheck = {
  checkedAt: string;
  hops: { url: string; status: number }[];
  verdict: 'ok' | 'issue';
  reason: string;
};

export type SeoSnapshot = { title: string; h1: string[]; canonical: string; robots: string[] };
export type Snapshot = { forms: number; counters: string[]; seo?: SeoSnapshot };

export function auditEntry(entry: Entry): AuditRow {
  const { before, after, redirect, delivery } = entry;
  const issues: Issue[] = [];
  const add = (code: string, label: string, severity: Issue['severity'] = 'review') => issues.push({ code, label, severity });
  if (!before || !after) add('html-pending', 'Нужны оба HTML-снимка');
  if (before && after) {
    if (before.forms !== after.forms) add('forms-count', 'Изменилось количество форм', before.forms > 0 && after.forms === 0 ? 'blocker' : 'review');
    const providerOf = (counter: string) => counter.split(' #')[0];
    const missing = before.counters.filter(counter =>
      !after.counters.some(candidate => providerOf(candidate) === providerOf(counter)));
    const wrongIds = before.counters.filter(counter => counter.includes(' #') &&
      after.counters.some(candidate => providerOf(candidate) === providerOf(counter)) &&
      !after.counters.includes(counter));
    if (missing.length) add('counter-missing', 'Пропали счётчики: ' + missing.join(', '));
    if (wrongIds.length) add('counter-id', 'Не найдены прежние ID: ' + wrongIds.join(', '));
  }
  if (redirect !== 'ok') add('redirect-' + (redirect ?? 'pending'), redirect ? 'Ошибка редиректа' : 'Проверить редирект', redirect ? 'blocker' : 'review');
  if ((before?.forms || after?.forms || delivery) && delivery !== 'ok') {
    add('delivery-' + (delivery ?? 'pending'), delivery ? 'Ошибка доставки заявки' : 'Проверить доставку заявки', delivery ? 'blocker' : 'review');
  }
  return { old_url: entry.old_url, new_url: entry.new_url, folder: entry.folder, issues: [...issues, ...seoIssues(entry)] };
}

function normalizeUrl(value: string) {
  const url = new URL(value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Ожидается HTTP(S)-адрес без логина и пароля');
  }
  url.hash = '';
  return url.href;
}

export function previewCsv(source: string, existing: Entry[]) {
  const result = Papa.parse<Record<string, string>>(source, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: value => value.trim().toLowerCase(),
  });
  const errors = result.errors.map(error => error.message);
  if (!['old_url', 'new_url'].every(field => result.meta.fields?.includes(field))) {
    errors.push('Нужны колонки old_url и new_url');
  }
  const seen = new Set(existing.map(entry => entry.old_url));
  const entries: Omit<Entry, 'id'>[] = [];
  result.data.forEach((row, index) => {
    try {
      const old_url = normalizeUrl(row.old_url ?? '');
      const new_url = normalizeUrl(row.new_url ?? '');
      if (seen.has(old_url)) throw new Error('Дубликат старого URL');
      seen.add(old_url);
      entries.push({
        old_url,
        new_url,
        folder: row.folder?.trim() || new URL(old_url).pathname.split('/')[1] || '/',
      });
    } catch (error) {
      errors.push(`Строка ${index + 2}: ${error instanceof Error ? error.message : 'Ошибка URL'}`);
    }
  });
  return { entries, errors };
}

export function exportReport(entries: Entry[]) {
  const rows = entries.flatMap(entry => {
    const { issues } = auditEntry(entry);
    if (!issues.length) return [];
    const chain = entry.redirectCheck?.hops.map(hop => hop.status + ' ' + hop.url).join(' → ');
    return [[
      entry.old_url, entry.new_url, entry.folder, issues.map(issue => issue.label).join(' · '),
      issues.some(issue => issue.severity === 'blocker') ? 'Блокер' : 'Нужна проверка',
      entry.note ?? '', entry.reviewedAt ?? '', entry.redirectCheck?.reason ?? '', chain ?? '',
    ]];
  });
  // Табличный редактор может выполнить формулу из импортированной ячейки.
  const csv = Papa.unparse({
    fields: ['old_url', 'new_url', 'folder', 'issues', 'severity', 'note', 'reviewed_at', 'redirect_result', 'redirect_chain'],
    data: rows,
  }, { escapeFormulae: true });
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'migration-report.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
