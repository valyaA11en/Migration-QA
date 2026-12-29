import type { AuditRow, Issue } from './audit';

export function compareRuns(before: AuditRow[], after: AuditRow[]) {
  const previous = new Map(before.map(row => [row.old_url, row]));
  const current = new Map(after.map(row => [row.old_url, row]));
  const opened: { row: AuditRow; issue: Issue }[] = [];
  const resolved: typeof opened = [];
  const unchanged: typeof opened = [];
  const added = after.filter(row => !previous.has(row.old_url));
  const removed = before.filter(row => !current.has(row.old_url));

  for (const row of after) {
    const old = previous.get(row.old_url);
    if (!old) continue;
    const existing = new Set(old.issues.map(issue => issue.code));
    const remaining = new Set(row.issues.map(issue => issue.code));
    for (const issue of row.issues) {
      (existing.has(issue.code) ? unchanged : opened).push({ row, issue });
    }
    for (const issue of old.issues) {
      if (!remaining.has(issue.code)) resolved.push({ row, issue });
    }
  }
  return { opened, resolved, unchanged, added, removed };
}
