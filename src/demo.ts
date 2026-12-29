import type { Entry } from './registry';

export function createDemo(): Entry[] {
  return Array.from({ length: 240 }, (_, index) => {
    const folder = ['research', 'about', 'insights', 'services'][index % 4];
    const path = '/' + folder + '/page-' + (index + 1);
    const old_url = 'https://old.example' + path;
    const new_url = 'https://new.example' + path;
    const row: Entry = { id: crypto.randomUUID(), old_url, new_url, folder };
    if (index % 5 === 4) return row;
    const counter = 'Яндекс Метрика #10001';
    const forms = index % 3 === 0 ? 1 : 0;
    const title = 'Материал ' + (index + 1);
    const beforeSeo = { title, h1: [title], canonical: old_url, robots: [] };
    const afterSeo = { title, h1: [title], canonical: new_url, robots: index % 6 === 0 ? ['noindex'] : [] };
    return {
      ...row,
      before: { forms, seo: beforeSeo, counters: [counter] },
      after: { forms, seo: afterSeo, counters: index % 5 === 0 ? [] : [index % 5 === 1 ? 'Яндекс Метрика #20002' : counter] },
      redirect: index % 5 === 2 ? 'issue' : 'ok',
      delivery: forms && index % 5 === 3 ? 'ok' : undefined,
    };
  });
}
