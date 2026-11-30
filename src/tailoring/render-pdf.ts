import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Renderiza HTML em PDF via Chromium do Playwright (instale com `npx playwright install chromium`). */
export async function htmlToPdf(html: string, outPath: string): Promise<void> {
  const { chromium } = await import('playwright');
  mkdirSync(dirname(outPath), { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: outPath, format: 'A4', margin: { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' } });
  } finally {
    await browser.close();
  }
}
