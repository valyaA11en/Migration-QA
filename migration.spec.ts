import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ request, baseURL }) => {
  const current = await request.get('/api/registry');
  const cleared = await request.put('/api/registry', {
    headers: { Origin: new URL(baseURL ?? 'http://127.0.0.1:4175').origin, 'If-Match': current.headers().etag },
    data: [],
  });
  expect(cleared.ok()).toBe(true);
});

test('импорт, расхождение, ручная проверка и отчёт', async ({ page }) => {
  const csv = 'old_url,new_url,folder\nhttps://old.example/contact,https://new.example/contact,О компании';
  const csvInput = page.getByLabel('CSV с адресами');
  const save = page.getByRole('button', { name: 'Сохранить импорт' });

  await page.goto('/');
  await csvInput.setInputFiles({
    name: 'duplicates.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv + '\n' + csv.split('\n')[1] + '\ninvalid,invalid,'),
  });
  await expect(page.getByText('Дубликат старого URL')).toBeVisible();
  await expect(save).toBeDisabled();

  await csvInput.setInputFiles({ name: 'registry.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await save.click();
  await page.getByLabel('Поиск').fill('contact');
  await page.getByRole('combobox', { name: /^Статус/ }).selectOption('pending');
  await expect(page).toHaveURL(/q=contact&status=pending/);
  await page.getByRole('button', { name: 'https://old.example/contact' }).click();

  await page.getByLabel('HTML · Старая страница').setInputFiles({
    name: 'old.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<form></form><script src="https://mc.yandex.ru/metrika/tag.js"></script>'),
  });
  await expect(page.getByText('Яндекс Метрика', { exact: true })).toBeVisible();
  await page.getByLabel('HTML · Новая страница').setInputFiles({
    name: 'new.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<form></form>'),
  });
  await expect(page.getByText('Пропали счётчики: Яндекс Метрика')).toBeVisible();
  await page.getByRole('combobox', { name: /^Редирект/ }).selectOption('ok');
  await page.getByLabel('Доставка заявки').selectOption('ok');
  await expect(page.getByRole('button', { name: 'Скачать отчёт CSV' })).toBeEnabled();

  await page.reload();
  await expect(page.getByLabel('Доставка заявки')).toHaveValue('ok');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Скачать отчёт CSV' }).click(),
  ]);
  const report = await readFile(await download.path(), 'utf8');
  expect(report).toContain('https://old.example/contact');
  expect(report).toContain('Пропали счётчики: Яндекс Метрика');
  expect(report).not.toContain('Проверить доставку заявки');
});

test('демо, конфликт сохранения и синхронизация реестра', async ({ page }) => {
  await page.goto('/');
  const initial = await page.request.get('/api/registry');
  const previous = await initial.json();
  const initialTag = initial.headers().etag;
  await page.getByRole('button', { name: 'Загрузить демо-реестр' }).click();
  await expect(page.getByText('из 240', { exact: false })).toBeVisible();

  const conflict = await page.request.put('/api/registry', {
    headers: { Origin: new URL(page.url()).origin, 'If-Match': initialTag },
    data: previous,
  });
  expect(conflict.status()).toBe(412);
  await page.getByLabel('Поиск').fill('page-2');
  await page.getByRole('button', { name: 'https://old.example/about/page-2', exact: true }).click();
  await expect(page.getByText('Не найдены прежние ID: Яндекс Метрика #10001')).toBeVisible();

  await page.getByLabel('Заметка о проверке').fill('Письмо пришло');
  await page.getByRole('button', { name: 'Сохранить заметку' }).click();
  await expect(page.getByText('Последняя ручная отметка:', { exact: false })).toBeVisible();

  await page.getByRole('combobox', { name: /^Режим импорта/ }).selectOption('sync');
  await page.getByLabel('CSV с адресами').setInputFiles({
    name: 'sync.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('old_url,new_url,folder\nhttps://old.example/about/page-2,https://new.example/changed,about'),
  });
  await expect(page.getByText('Изменённые: 1')).toBeVisible();
  await expect(page.getByText('Пропавшие: 239')).toBeVisible();
  const save = page.getByRole('button', { name: 'Сохранить импорт' });
  await expect(save).toBeDisabled();
  await page.getByLabel('Удалить страницы, которых нет в CSV').check();
  await save.click();
  await expect(page.getByRole('link', { name: 'https://new.example/changed' })).toBeVisible();
  await expect(page.getByText('Нужны оба HTML-снимка')).toBeVisible();
  await expect(page.getByLabel('Заметка о проверке')).toHaveValue('');

  await page.getByRole('button', { name: 'Проверить все редиректы' }).click();
  await expect(page.getByText('Укажите разрешённые домены в MIGRATION_QA_REDIRECT_HOSTS', { exact: false })).toBeVisible();

  await page.route('**/api/redirects', route => route.fulfill({
    json: {
      checkedAt: '2026-12-29T10:00:00.000Z',
      verdict: 'issue',
      hops: [{ url: 'https://old.example/about/page-2', status: 301 }, { url: 'https://new.example/', status: 200 }],
      reason: 'Итоговый адрес отличается',
    },
  }));
  await page.getByRole('button', { name: 'Проверить все редиректы' }).click();
  await page.getByText('HTTP-цепочка', { exact: false }).click();
  await expect(page.getByText('Итоговый адрес отличается', { exact: true })).toBeVisible();
  await expect(page.getByText('301 · https://old.example/about/page-2')).toBeVisible();
});

test('SEO-блокер, sitemap, сравнение прогонов и изоляция проекта', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Новый проект' }).click();
  await page.getByLabel('Название', { exact: true }).fill('SEO-релиз');
  await page.getByRole('button', { name: 'Сохранить проект' }).click();
  await expect(page.getByRole('heading', { name: 'SEO-релиз' })).toBeVisible();

  await page.getByLabel('CSV с адресами').setInputFiles({
    name: 'seo.csv', mimeType: 'text/csv',
    buffer: Buffer.from('old_url,new_url,folder\nhttps://old.example/about/,https://new.example/about/,about'),
  });
  await page.getByRole('button', { name: 'Сохранить импорт' }).click();
  const snapshots = testInfo.outputPath('snapshots');
  const old = join(snapshots, 'old', 'old.example', 'about');
  const next = join(snapshots, 'new', 'new.example', 'about');
  await mkdir(old, { recursive: true });
  await mkdir(next, { recursive: true });
  await writeFile(join(old, 'index.html'), '<title>О компании</title><h1>О компании</h1>');
  await writeFile(join(next, 'index.html'), '<title>О компании</title><meta name="robots" content="noindex"><h1>О компании</h1>');
  await page.getByLabel('Папка со снимками').setInputFiles(snapshots);
  await expect(page.getByText('Релиз заблокирован')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  const runName = page.getByLabel('Название прогона');
  const saveRun = page.getByRole('button', { name: 'Сохранить прогон' });
  await runName.fill('До правки');
  await saveRun.click();
  await expect(page.getByText('Прогон сохранён.')).toBeVisible();

  await page.getByRole('button', { name: 'https://old.example/about/' }).click();
  await expect(page.getByText('Новая страница закрыта через noindex')).toBeVisible();
  await page.getByLabel('HTML · Новая страница').setInputFiles({
    name: 'new.html', mimeType: 'text/html',
    buffer: Buffer.from('<title>О компании</title><h1>О компании</h1>'),
  });
  await expect(page.getByText('Релиз заблокирован')).toHaveCount(0);
  await runName.fill('После правки');
  await saveRun.click();
  await page.getByText('Закрыто · 1', { exact: true }).click();
  await expect(page.getByText('https://old.example/about/ · Новая страница закрыта через noindex')).toBeVisible();

  await page.getByLabel('Файл sitemap.xml').setInputFiles({
    name: 'sitemap.xml', mimeType: 'application/xml',
    buffer: Buffer.from('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://new.example/missing</loc></url></urlset>'),
  });
  await expect(page.getByText('Нет в реестре · 1')).toBeVisible();
  await expect(page.getByText('Нет в sitemap · 1')).toBeVisible();

  await page.getByRole('combobox', { name: /^Проект/ }).selectOption('default');
  await expect(page.getByRole('heading', { name: 'Основной проект' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'https://old.example/about/' })).toHaveCount(0);
  await expect(page.getByText('Закрыто · 1', { exact: true })).toHaveCount(0);
});
