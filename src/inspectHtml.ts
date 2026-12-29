import type { DefaultTreeAdapterTypes } from 'parse5';
import type { SeoSnapshot, Snapshot } from './registry';

function collectText(root: DefaultTreeAdapterTypes.Node) {
  const pending = [root];
  const fragments: string[] = [];
  while (pending.length) {
    const node = pending.pop();
    if (!node) break;
    if ('value' in node) fragments.push(node.value);
    if ('childNodes' in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
        pending.push(node.childNodes[index]);
      }
    }
  }
  return fragments.join('').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

export async function inspectHtml(html: string): Promise<Snapshot> {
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
  const seo: SeoSnapshot = { title: '', h1: [], canonical: '', robots: [] };
  let forms = 0;
  while (stack.length) {
    const node = stack.pop();
    if (!node) break;
    if ('childNodes' in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) stack.push(node.childNodes[index]);
    }
    if (!('tagName' in node)) continue;
    const attr = (name: string) => node.attrs.find(item => item.name === name)?.value.trim() ?? '';
    if (node.tagName === 'title' && !seo.title) seo.title = collectText(node);
    if (node.tagName === 'h1' && seo.h1.length < 20) seo.h1.push(collectText(node));
    if (node.tagName === 'link' && attr('rel').toLowerCase().split(/\s+/).includes('canonical') && !seo.canonical) {
      seo.canonical = attr('href').slice(0, 4096);
    }
    if (node.tagName === 'meta' && ['robots', 'googlebot', 'yandex'].includes(attr('name').toLowerCase()) && seo.robots.length < 20) {
      seo.robots.push(attr('content').toLowerCase().slice(0, 500));
    }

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
  return { forms, seo, counters: [...withId, ...withoutId].sort() };
}
