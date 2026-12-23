import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const base = 'http://127.0.0.1:8765/';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const suite of ['editor', 'files', 'orientation']) {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      const response = await page.goto(base + 'tests/' + suite + '.html');
      assert.ok(response.ok(), response.statusText());
      await page.waitForFunction(() => /^(PASS|FAIL) /.test(document.title), null, { timeout: 120000 });
      const text = await page.locator('#report').innerText();
      assert.equal(await page.title(), 'PASS ' + suite, text);
      const report = JSON.parse(text);
      assert.equal(report.status, 'PASS');
      assert.deepEqual(errors, []);
      if (suite === 'orientation') assert.equal(report.pdfCases, 128);
      else assert.ok(report.checks > 0);
      console.log(suite, 'PASS', report.checks ?? report.pdfCases);
    } catch (error) {
      console.error(suite, errors, await page.locator('#report').textContent({ timeout: 1000 }).catch(() => ''));
      throw error;
    } finally {
      await page.close();
    }
  }

  if (process.argv[2] === '--screenshots') await captureExample(process.argv[3]);
} finally {
  await browser.close();
}

// Only synthetic documents are used for public previews.
async function captureExample(folder) {
  await mkdir(folder, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1140, height: 740 }, deviceScaleFactor: 1.5 });
  await page.goto(base);
  await page.evaluate(async () => {
    const files = [];
    for (const [title, color, name] of [
      ['Portfolio', '#205e58', '作品集.pdf'],
      ['Transcript', '#365279', '成绩单.png'],
      ['Certificate', '#9a5a31', '获奖证书.jpg']
    ]) {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 800;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fffdf7';
      ctx.fillRect(0, 0, 600, 800);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 600, 200);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText('SAMPLE    /    2026', 44, 64);
      ctx.font = 'bold 64px serif';
      ctx.fillText(title, 44, 146);
      ctx.fillStyle = color;
      for (let i = 0; i < 6; i++) {
        ctx.globalAlpha = 0.8;
        ctx.fillRect(44, 260 + i * 72, 24, 24);
        ctx.globalAlpha = 0.32;
        ctx.fillRect(92, 266 + i * 72, 420 - (i * 61) % 160, 12);
      }
      ctx.globalAlpha = 1;
      ctx.font = '18px sans-serif';
      ctx.fillText('DEMO DOCUMENT    /    FOR PREVIEW ONLY', 44, 750);
      const mime = name.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
      const image = await new Promise(resolve => canvas.toBlob(resolve, mime));
      if (name.endsWith('.pdf')) {
        const doc = await PDFLib.PDFDocument.create();
        const cover = await doc.embedPng(await image.arrayBuffer());
        doc.addPage([450, 600]).drawImage(cover, { width: 450, height: 600 });
        doc.addPage([450, 600]).drawText('Selected works', { x: 45, y: 500, size: 30 });
        files.push(new File([await doc.save()], name, { type: 'application/pdf' }));
      } else {
        files.push(new File([image], name, { type: mime }));
      }
    }
    await addFiles(files);
  });
  await page.click('[data-format="pdf"]');
  await page.waitForFunction(() => document.querySelectorAll('.item-thumb img').length === 3);
  await page.evaluate(() => Promise.all(Array.from(document.images, img => img.src ? img.decode() : null)));
  await page.screenshot({ path: join(folder, 'workbench.png'), fullPage: true });
}
