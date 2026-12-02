import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, rgb, type PDFPage } from 'pdf-lib';
import { reportFontBytes } from './report-font.ts';
import { attendanceSummary, markText, type ReportSnapshot } from '../shared/learning.ts';
import { publishedEvidenceLines } from '../shared/learning-evidence.ts';
import { attendanceLabels } from '../shared/school.ts';

export async function learningPdf(snapshot: ReportSnapshot, version: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await reportFontBytes(), { subset: true });
  const title =
    snapshot.name + ' · ' + (snapshot.period === 'week' ? '주간' : '월간') + ' 학습 리포트';
  pdf.setTitle(title + ' · ' + version + '판');
  pdf.setSubject(snapshot.student + ' | ' + snapshot.start + ' ~ ' + snapshot.end);
  let page: PDFPage;
  let y = 0;
  function newPage() {
    page = pdf.addPage(PageSizes.A4);
    page.drawText(title, { font, size: 17, x: 42, y: 790 });
    page.drawText(
      snapshot.student + '   ' + snapshot.start + ' ~ ' + snapshot.end + '   ' + version + '판',
      {
        font,
        size: 10,
        x: 42,
        y: 764,
      },
    );
    page.drawLine({
      start: { x: 42, y: 751 },
      end: { x: 553, y: 751 },
      thickness: 0.6,
      color: rgb(0.65, 0.66, 0.69),
    });
    y = 724;
  }
  const widths = new Map<string, number>();
  function paragraph(text: string, size = 10) {
    for (const block of text.split(/\r\n|\r|\n/)) {
      let line = '',
        width = 0;
      function draw() {
        if (y < 54) newPage();
        page.drawText(line, { font, size, x: 42, y });
        y -= size + 6;
        line = '';
        width = 0;
      }
      for (const ch of block.replace(/\t/g, '    ')) {
        if (!widths.has(ch)) widths.set(ch, font.widthOfTextAtSize(ch, 1));
        const next = widths.get(ch)! * size;
        if (line && width + next > 510) draw();
        line += ch;
        width += next;
      }
      draw();
    }
  }
  newPage();
  paragraph('출결 · ' + snapshot.lessons.length + '회', 13);
  paragraph(attendanceSummary(snapshot.lessons));
  for (const l of snapshot.lessons)
    paragraph(
      [
        l.day,
        l.startsAt,
        l.className,
        l.status ? attendanceLabels[l.status] : '미기록',
        'v' + l.version,
      ].join('   '),
    );
  for (const kind of ['assessment', 'assignment'] as const) {
    y -= 12;
    paragraph(kind === 'assessment' ? '평가 기록' : '과제 수행', 13);
    const items = snapshot.items.filter((i) => i.kind === kind);
    if (!items.length) paragraph('미기록');
    for (const i of items) {
      paragraph([i.day, i.className, i.title, markText(i), 'v' + i.version].join('   '));
      if (i.evidence)
        for (const line of publishedEvidenceLines(kind, i.evidence, i.attempt ?? 1))
          paragraph(line);
      else if ((i.attempt ?? 1) > 1) paragraph(i.attempt + '차 응시');
      if (i.comment) paragraph((i.author ?? '강사') + ' · ' + i.comment);
    }
  }
  pdf
    .getPages()
    .forEach((p, i) =>
      p.drawText(i + 1 + ' / ' + pdf.getPageCount(), { font, size: 9, x: 500, y: 31 }),
    );
  return pdf.save();
}
