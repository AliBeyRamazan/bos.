import { test, expect } from '@playwright/test';
import { jsPDF } from 'jspdf';

test('oversized pictures are refused before their bytes or OCR are loaded', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { readAnyFile } = await import('/src/app/lib/import/read-any.ts');
    const file = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' });
    let read = false;
    file.arrayBuffer = async () => { read = true; throw new Error('The rejected file must not be read'); };
    try { await readAnyFile(file); return { read, error: '' }; }
    catch (error) { return { read, error: (error as Error).message }; }
  });
  expect(result.read).toBe(false);
  expect(result.error).toContain('Fayl çox böyükdür');
});

test('PDF OCR releases the current page and stops before rendering later pages', async ({ page }) => {
  test.setTimeout(120000);
  const pdf = new jsPDF();
  for (let index = 1; index < 8; index += 1) pdf.addPage();
  const bytes = Array.from(new Uint8Array(pdf.output('arraybuffer')));
  await page.goto('/');
  const result = await page.evaluate(async (bytes) => {
    const { readScan } = await import('/src/app/lib/import/ocr.ts');
    const controller = new AbortController();
    const canvases: HTMLCanvasElement[] = [];
    const create = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const element = create(tag, options);
      if (tag === 'canvas') canvases.push(element as HTMLCanvasElement);
      return element;
    }) as typeof document.createElement;
    const rendered: number[] = [];
    try {
      await readScan([new File([new Uint8Array(bytes)], 'pages.pdf', { type: 'application/pdf' })], (progress: { page: number; stage: string }) => {
        if (progress.stage === 'Səhifə təmizlənir') {
          rendered.push(progress.page);
          controller.abort();
        }
      }, controller.signal);
      return { name: '', rendered, allocated: canvases.filter((canvas) => canvas.width > 2000 && canvas.height > 2000).length };
    } catch (error) {
      return { name: (error as Error).name, rendered, allocated: canvases.filter((canvas) => canvas.width > 2000 && canvas.height > 2000).length };
    } finally { document.createElement = create; }
  }, bytes);
  expect(result.name).toBe('AbortError');
  expect(result.rendered).toEqual([1]);
  expect(result.allocated).toBe(0);
});
