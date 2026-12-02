import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, rgb } from 'pdf-lib';
import { financeTablePdf } from './finance-pdf.ts';
import { reportFontBytes } from './report-font.ts';
import { campusLabel, operatingBooks, type OperatingSnapshot } from '../shared/operating-registers.ts';

export async function operatingPdf(s: OperatingSnapshot, version: number) {
  const title = operatingBooks[s.kind],
    subtitle =
      s.organization +
      ' · ' +
      campusLabel(s.campus) +
      ' · ' +
      s.template +
      ' · ' +
      s.from +
      ' ~ ' +
      s.to +
      ' · ' +
      version +
      '판 · ' +
      s.summary;
  if (s.kind !== 'receipts')
    return financeTablePdf(
      title,
      subtitle,
      s.columns,
      s.rows.map((r) => r.cells),
      s.kind === 'cash'
        ? [1, 1.2, 2, 2, 1.3, 0.8, 0.8, 1]
        : [0.88, 0.95, 0.95, 1.15, 1.85, 1.35, 1.15, 1.4, 1.25, 1.25],
      true,
    );
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(title + ' ' + version + '판');
  const font = await pdf.embedFont(await reportFontBytes(), { subset: true });
  const rows = s.rows.filter((r) => !r.excluded);
  const corrections = s.rows.filter((r) => r.correction);
  if (!rows.length && !corrections.length)
    return financeTablePdf(
      title,
      subtitle,
      ['기간', '학원 명의 수납 건수'],
      [[s.from + ' ~ ' + s.to, '0']],
      [2, 1],
    );
  for (const row of rows) {
    const d = row.data;
    if (d.substitute) {
      const evidence = await financeTablePdf(
        '교습비등 대체 전표 확인 내역',
        campusLabel(s.campus) + ' · ' + s.template + ' · ' + version + '판',
        ['항목', '확인한 원본'],
        [
          ['일련번호', d.serial],
          ['증빙 종류', d.substitute === 'card' ? '카드 매출전표' : '현금영수증'],
          ['원 전표 번호', d.voucher],
          ['학습자', d.learner],
          ['교습과목', d.voucherSubject],
          ['교습기간', d.voucherStart + ' ~ ' + d.voucherEnd],
          ['교습비', d.tuition + '원'],
          ['기타경비', d.other + '원' + (d.otherDetail ? ' · ' + d.otherDetail : '')],
          ['수납일', row.day],
          ['발행 주체', d.issuer],
          ['같은 청구의 환불', row.cells[7] || '없음'],
        ],
        [1, 3],
      );
      const source = await PDFDocument.load(evidence);
      for (const page of await pdf.copyPages(source, source.getPageIndices())) pdf.addPage(page);
      continue;
    }
    const page = pdf.addPage(PageSizes.A4);
    const border = rgb(0.36, 0.36, 0.36),
      size = 7.2,
      leading = 10,
      paymentMonth = d.period || d.start.slice(0, 7);
    page.drawText('■ 학원의 설립·운영 및 과외교습에 관한 법률 시행규칙 [별지 제24호서식]', {
      x: 58,
      y: 782,
      size: 7.4,
      font,
    });
    page.drawText(
      s.organization + ' · ' + campusLabel(s.campus) + ' · ' + s.template + ' · ' + version + '판',
      {
        x: 58,
        y: 762,
        size: 7.2,
        font,
      },
    );
    function wrap(value: string, width: number, pt = size) {
      const result: string[] = [];
      let line = '';
      for (const ch of value) {
        if (line && font.widthOfTextAtSize(line + ch, pt) > width - 8) {
          result.push(line);
          line = '';
        }
        line += ch;
      }
      result.push(line);
      return result;
    }
    function box(
      x: number,
      top: number,
      w: number,
      h: number,
      lines: string[],
      pt = size,
      align: 'left' | 'center' = 'left',
    ) {
      page.drawRectangle({ x, y: top - h, width: w, height: h, borderWidth: 0.5, borderColor: border });
      const lh = pt > 12 ? 17 : leading,
        first = top - (h - lines.length * lh) / 2 - pt;
      lines.forEach((line, i) =>
        page.drawText(line, {
          x: align === 'left' ? x + 4 : x + (w - font.widthOfTextAtSize(line, pt)) / 2,
          y: first - i * lh,
          size: pt,
          font,
        }),
      );
    }
    const header = [wrap('일련번호 ' + d.serial, 112), wrap('연월(분기) ' + paymentMonth, 111)];
    const payer = [
      ['등록(신고)번호', ...wrap(d.registration, 93)],
      ['성명', ...wrap(d.payer, 93)],
      ['생년월일', ...wrap(d.birth, 93)],
      ['교습과목', ...wrap(d.subject, 93)],
    ];
    const category = wrap(d.otherDetail || '기타경비', 139);
    const amount = wrap(Number(d.other).toLocaleString('ko-KR') + '원', 139),
      tuition = wrap(Number(d.tuition).toLocaleString('ko-KR') + '원', 47);
    const issuer = wrap('발행자 ' + d.issuer, 217);
    const tall = (lines: string[][], minimum: number) =>
      Math.max(minimum, ...lines.map((l) => l.length * leading + 9));
    const h0 = tall(header, 39),
      h1 = tall(payer.slice(0, 2), 43),
      h2 = tall(payer.slice(2), 43),
      h3 = tall([category], 29),
      h4 = tall([tuition, amount], 39),
      h5 = tall([issuer], 32) + 77;
    const extent = 48 + h0 + h1 + h2 + 28 + h3 + h4 + h5;
    const begin = Math.min(735, Math.max(625, extent + 72));
    for (const [i, heading] of [title, '교습비등 영수증'].entries()) {
      const x = 58 + 252 * i,
        w = 223;
      let top = begin;
      box(x, top, w, 36, [heading], 14, 'center');
      top -= 48;
      box(x, top, 112, h0, header[0]);
      box(x + 112, top, 111, h0, header[1]);
      top -= h0;
      box(x, top, 37, h1 + h2, ['납부자'], 8, 'center');
      box(x + 37, top, 93, h1, payer[0]);
      box(x + 130, top, 93, h1, payer[1]);
      top -= h1;
      box(x + 37, top, 93, h2, payer[2]);
      box(x + 130, top, 93, h2, payer[3]);
      top -= h2;
      box(x, top, 37, 28 + h3 + h4, ['납부', '명세'], 8, 'center');
      box(x + 37, top, 47, 28 + h3, ['교습비'], 8, 'center');
      box(x + 84, top, 139, 28, ['기타경비'], 8, 'center');
      top -= 28;
      box(x + 84, top, 139, h3, category, size, 'center');
      top -= h3;
      box(x + 37, top, 47, h4, tuition);
      box(x + 84, top, 139, h4, amount);
      top -= h4;
      page.drawRectangle({
        x,
        y: top - h5,
        width: w,
        height: h5,
        borderColor: border,
        borderWidth: 0.5,
      });
      page.drawText('위와 같이 영수하였음을 증명합니다.', { x: x + 7, y: top - 12, size: 8, font });
      wrap('※ 이 서식 외 교육감이 지정한 영수증을 사용할 수 있습니다.', w, 6.4).forEach((line, i) =>
        page.drawText(line, { x: x + 4, y: top - 26 - 8 * i, size: 6.4, font }),
      );
      page.drawText(row.day, { x: x + 135, y: top - 44, size: 8, font });
      issuer.forEach((v, j) => page.drawText(v, { x: x + 7, y: top - 62 - leading * j, size, font }));
      page.drawText('학원설립·운영자, 교습자 또는 개인과외교습자', {
        x: x + 4,
        y: top - h5 + 16,
        size: 6.8,
        font,
      });
      page.drawText('(서명 또는 인)', { x: x + 159, y: top - h5 + 4, size: 7, font });
    }
  }
  if (corrections.length) {
    const annex = await PDFDocument.load(
      await financeTablePdf(
        '원 수납의 환불·배분 정정',
        subtitle,
        ['처리일', '구분', '원 청구', '근거와 금액'],
        corrections.map((r) => [r.day, r.correction!, r.invoice ?? '', r.cells[7]]),
        [1, 1, 2.5, 4],
        true,
      ),
    );
    for (const page of await pdf.copyPages(annex, annex.getPageIndices())) pdf.addPage(page);
  }
  return Buffer.from(await pdf.save());
}
