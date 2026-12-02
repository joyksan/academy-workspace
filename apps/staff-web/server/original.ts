import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { Original } from '../shared/contracts.ts';

export async function sourceBytes(doc: Original): Promise<Uint8Array> {
  if (doc.file.kind !== 'PDF')
    return Buffer.from(doc.paragraphs.join(doc.file.kind === 'CSV' ? '\r\n' : '\n\n') + '\n');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText(doc.title, { x: 48, y: 770, font: bold, size: 18 });
  let y = 720;
  for (const paragraph of doc.paragraphs) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(next, 12) > 490) {
        page.drawText(line, { x: 48, y, size: 12, font });
        y -= 19;
        line = word;
      } else line = next;
    }
    page.drawText(line, { x: 48, y, size: 12, font });
    y -= 36;
  }
  pdf.setTitle(doc.title);
  pdf.setCreationDate(new Date(doc.file.modified));
  pdf.setModificationDate(new Date(doc.file.modified));
  return pdf.save();
}
