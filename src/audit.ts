import type { Entry, SeoSnapshot } from './registry';

export type Severity = 'blocker' | 'review';
export type Issue = { code: string; severity: Severity; label: string };
export type AuditRow = { old_url: string; new_url: string; folder: string; issues: Issue[] };

export function seoIssues(entry: Entry): Issue[] {
  const before = entry.before?.seo;
  const after = entry.after?.seo;
  if (!before || !after) {
    return entry.before && entry.after ? [{ code: 'seo-pending', severity: 'review', label: 'Нужны HTML-снимки с SEO-данными' }] : [];
  }
  const issues: Issue[] = [];
  if (after.robots.some(value => /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/i.test(value))) {
    issues.push({ code: 'seo-noindex', severity: 'blocker', label: 'Новая страница закрыта через noindex' });
  }
  const expected = new URL(entry.new_url);
  if (after.canonical) {
    try {
      const canonical = new URL(after.canonical, entry.new_url);
      canonical.hash = '';
      expected.hash = '';
      if (canonical.href !== expected.href) {
        issues.push({ code: 'seo-canonical', severity: canonical.origin === expected.origin ? 'review' : 'blocker',
          label: 'Canonical указывает на другой URL' });
      }
    } catch {
      issues.push({ code: 'seo-canonical', severity: 'review', label: 'Некорректный canonical' });
    }
  } else if (before.canonical) {
    issues.push({ code: 'seo-canonical-missing', severity: 'review', label: 'Пропал canonical' });
  }
  const details: [keyof Pick<SeoSnapshot, 'title' | 'h1'>, string][] = [['title', 'Title'], ['h1', 'H1']];
  for (const [field, label] of details) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      issues.push({ code: 'seo-' + field, severity: 'review', label: label + ' изменился' });
    }
  }
  if (before.robots.join(',') !== after.robots.join(',') && !issues.some(issue => issue.code === 'seo-noindex')) {
    issues.push({ code: 'seo-robots', severity: 'review', label: 'Изменились директивы robots' });
  }
  return issues;
}

export function releaseStatus(rows: AuditRow[]) {
  const blockers = rows.filter(row => row.issues.some(issue => issue.severity === 'blocker')).length;
  const review = rows.filter(row => row.issues.length && row.issues.every(issue => issue.severity === 'review')).length;
  const verdict = !rows.length ? 'Нет страниц' : blockers ? 'Релиз заблокирован' :
    review ? 'Нужна проверка' : 'Готово к релизу';
  return { verdict, blockers, review, ready: rows.length - blockers - review };
}
