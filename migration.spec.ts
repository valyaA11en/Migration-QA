import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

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
