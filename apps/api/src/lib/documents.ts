import PDFDocument from 'pdfkit';
import writeXlsxFile from 'write-excel-file/node';

export interface Column {
  label: string;
  /** Ancho relativo. */
  width: number;
  kind?: 'money' | 'number';
}
export interface TableDoc {
  title: string;
  subtitle: string;
  columns: Column[];
  rows: Array<Array<string | number | null>>;
}

export async function toXlsx(d: TableDoc): Promise<Buffer> {
  const head = d.columns.map((c) => ({ value: c.label, fontWeight: 'bold' as const, backgroundColor: '#0f766e', textColor: '#ffffff' }));
  const rows = d.rows.map((r) =>
    r.map((v, i) =>
      v === null || v === ''
        ? null
        : typeof v === 'number'
          ? { value: v, type: Number, format: d.columns[i].kind === 'money' ? '#,##0' : '0' }
          : { value: v, type: String } // siempre texto: un nombre que empiece por "=" no se vuelve fórmula
    )
  );
  return (await writeXlsxFile([head, ...rows] as any, {
    sheet: d.title.slice(0, 31),
    columns: d.columns.map((c) => ({ width: c.width * 2 })),
    stickyRowsCount: 1,
  }).toBuffer()) as Buffer;
}

const money = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const MARGIN = 36;

export function toPdf(d: TableDoc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: MARGIN, bufferPages: true, info: { Title: d.title, Creator: 'Kustodia' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const full = doc.page.width - MARGIN * 2;
    const bottom = doc.page.height - MARGIN - 16;
    const total = d.columns.reduce((s, c) => s + c.width, 0);
    const widths = d.columns.map((c) => (c.width / total) * full);
    const text = (v: string | number | null, i: number) =>
      v === null ? '' : typeof v === 'number' ? money.format(v) : v.replace(/\s+/g, ' ').slice(0, 300);
    const align = (i: number) => (d.columns[i].kind ? 'right' : 'left') as 'right' | 'left';
    let y = MARGIN;

    const line = (cells: string[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      const h = Math.min(60, Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i] - 8 })))) + 8;
      if (y + h > bottom) {
        doc.addPage();
        y = MARGIN;
        if (!bold) line(d.columns.map((c) => c.label), true);
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      }
      if (bold) doc.rect(MARGIN, y, full, h).fill('#0f766e');
      let x = MARGIN;
      cells.forEach((c, i) => {
        doc.fillColor(bold ? '#ffffff' : '#0f172a').text(c, x + 4, y + 4, { width: widths[i] - 8, height: h - 6, ellipsis: true, align: align(i) });
        x += widths[i];
      });
      y += h;
      doc.moveTo(MARGIN, y).lineTo(MARGIN + full, y).lineWidth(0.5).strokeColor('#e2e8f0').stroke();
    };

    doc.font('Helvetica-Bold').fontSize(16).fillColor('#0f172a').text(d.title, MARGIN, y);
    doc.font('Helvetica').fontSize(9).fillColor('#64748b').text(d.subtitle);
    y = doc.y + 10;
    line(d.columns.map((c) => c.label), true);
    if (!d.rows.length) doc.font('Helvetica').fontSize(10).fillColor('#64748b').text('No hay datos para este informe.', MARGIN, y + 12);
    for (const r of d.rows) line(r.map(text), false);

    const pages = doc.bufferedPageRange().count;
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // sin esto, escribir en el pie crea una página nueva
      doc.font('Helvetica').fontSize(8).fillColor('#94a3b8').text(`Kustodia · página ${i + 1} de ${pages}`, MARGIN, doc.page.height - MARGIN + 4, { width: full, align: 'center' });
    }
    doc.end();
  });
}
