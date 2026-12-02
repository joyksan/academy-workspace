import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, rgb } from 'pdf-lib';
import { reportFontBytes } from './report-font.ts';

export async function financeTablePdf(
  title: string,
  subtitle: string,
  columns: string[],
  rows: string[][],
  widths: number[],
  landscape = false,
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(title);
  const font = await pdf.embedFont(await reportFontBytes(), { subset: true });
  const [w, h] = PageSizes.A4,
    size: [number, number] = landscape ? [h, w] : [w, h];
  const margin = 30,
    available = size[0] - 2 * margin,
    total = widths.reduce((sum, v) => sum + v, 0);
  const columnWidths = widths.map((v) => (v * available) / total);
  function wrap(value: string, width: number) {
    const result: string[] = [];
    let line = '',
      used = 0;
    for (const ch of value) {
      const cw = font.widthOfTextAtSize(ch, 9);
      if (line && used + cw > width - 10) {
        result.push(line);
        line = '';
        used = 0;
      }
      line += ch;
      used += cw;
    }
    result.push(line);
    return result;
  }
  function newPage() {
    const p = pdf.addPage(size);
    p.drawText(title, { x: margin, y: size[1] - 48, size: 18, font });
    p.drawText(subtitle, { x: margin, y: size[1] - 68, size: 9, font });
    p.drawText(String(pdf.getPageCount()), { x: margin, y: 16, size: 8, font });
    return p;
  }
  let page = newPage(),
    y = size[1] - 85;
  function draw(cells: string[][], header = false) {
    const height = Math.max(...cells.map((lines) => lines.length)) * 12 + 8;
    let x = margin;
    cells.forEach((lines, index) => {
      page.drawRectangle({
        x,
        y: y - height,
        width: columnWidths[index],
        height,
        borderWidth: 0.5,
        borderColor: rgb(0.65, 0.65, 0.65),
        ...(header ? { color: rgb(0.94, 0.95, 0.96) } : {}),
      });
      lines.forEach((line, k) => page.drawText(line, { x: x + 4, y: y - 13 - 12 * k, font, size: 9 }));
      x += columnWidths[index];
    });
    y -= height;
  }
  const labels = columns.map((c, i) => wrap(c, columnWidths[i]));
  draw(labels, true);
  for (const row of rows) {
    const cells = row.map((v, i) => wrap(v, columnWidths[i]));
    if (y - 8 - 12 * Math.max(...cells.map((c) => c.length)) < margin) {
      page = newPage();
      y = size[1] - 85;
      draw(labels, true);
    }
    draw(cells);
  }
  return Buffer.from(await pdf.save());
}
