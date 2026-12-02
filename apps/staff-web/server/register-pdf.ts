import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, rgb, type PDFPage } from 'pdf-lib';
import { reportFontBytes } from './report-font.ts';
import type { RegisterSnapshot } from '../shared/student-register.ts';

export async function registerPdf(s: RegisterSnapshot, version: number) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await reportFontBytes(), { subset: true });
  const [height, width] = PageSizes.A4;
  pdf.setTitle('수강생 대장 · ' + s.day + ' · ' + version + '판');
  pdf.setSubject(s.className + ' · ' + s.subject);
  const columns = [58, 133, 220, 461, 565, 657, 748],
    border = rgb(0.45, 0.45, 0.45);
  const lineHeight = 10,
    cellText = 8,
    cellHeight = 24;
  function wrap(value: string, max: number, size: number) {
    const lines: string[] = [];
    let line = '',
      used = 0;
    for (const ch of value) {
      const w = font.widthOfTextAtSize(ch, size);
      if (line && used + w > max) {
        lines.push(line);
        line = '';
        used = 0;
      }
      line += ch;
      used += w;
    }
    lines.push(line);
    return lines;
  }
  let page: PDFPage, y: number, top: number;
  const text = (value: string, x: number, baseline: number, size: number) =>
    page.drawText(value, { x, y: height - baseline, font, size });
  function horizontal(pos: number) {
    page.drawLine({
      start: { x: columns[0], y: height - pos },
      end: { x: columns.at(-1)!, y: height - pos },
      thickness: 0.55,
      color: border,
    });
  }
  function begin() {
    page = pdf.addPage([width, height]);
    text(
      '■ 학원의 설립ㆍ운영 및 과외교습에 관한 법률 시행규칙 [별지 제25호서식] <개정 2019. 1. 10.>',
      58,
      68,
      7.4,
    );
    const title = '수강생 대장';
    text(title, (columns[0] + columns.at(-1)! - font.widthOfTextAtSize(title, 17)) / 2, 106, 17);
    let header = 127;
    for (const line of [
      ...wrap('반명: ' + [s.campus, s.className].filter(Boolean).join(' · '), 280, 9),
      ...wrap('교습과목: ' + s.subject, 280, 9),
    ]) {
      text(line, 465, header, 9);
      header += 13;
    }
    top = Math.max(151, header - 2);
    horizontal(top);
    for (const [i, label] of [
      '등록번호',
      '성명',
      '주소',
      '전화번호',
      '입원 연월일',
      '퇴원 연월일',
    ].entries())
      text(
        label,
        (columns[i] + columns[i + 1] - font.widthOfTextAtSize(label, 9)) / 2,
        top + 18,
        9,
      );
    y = top + 29;
    horizontal(y);
  }
  function finish() {
    while (y + cellHeight <= 503) {
      y += cellHeight;
      horizontal(y);
    }
    for (const x of columns)
      page.drawLine({
        start: { x, y: height - top },
        end: { x, y: height - y },
        thickness: 0.55,
        color: border,
      });
    text('297mm×210mm [백상지 80g/㎡]', 625, y + 16, 7);
    text('기준일 ' + s.day + ' · ' + version + '판 · ' + pdf.getPageCount() + '쪽', 58, y + 16, 7);
  }
  begin();
  for (const row of s.rows) {
    const values = [
      row.registrationNumber,
      row.name,
      row.address,
      row.phone,
      row.admittedOn ?? '',
      row.leftOn ?? '',
    ];
    const lines = values.map((v, i) => wrap(v, columns[i + 1] - columns[i] - 10, cellText));
    const h = Math.max(cellHeight, Math.max(...lines.map((c) => c.length)) * lineHeight + 8);
    if (y! + h > 503) {
      finish();
      begin();
    }
    for (const [i, cell] of lines.entries())
      cell.forEach((line, k) =>
        text(
          line,
          columns[i] + 5,
          y! + Math.max(11, (h - cell.length * lineHeight) / 2 + 8) + k * lineHeight,
          cellText,
        ),
      );
    y = y! + h;
    horizontal(y);
  }
  finish();
  return Buffer.from(await pdf.save());
}
