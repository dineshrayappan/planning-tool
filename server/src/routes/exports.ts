import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';

const router = Router();

const exportSchema = z.object({
  title: z.string().min(1).max(160),
  subtitle: z.string().max(240).optional(),
  filtersSummary: z.string().max(600).optional(),
  fileName: z.string().min(1).max(120),
  columns: z
    .array(
      z.object({
        header: z.string().min(1).max(80),
        width: z.number().min(4).max(60).optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
      })
    )
    .min(1)
    .max(30),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null(), z.undefined()]))).max(5000),
  totalsRow: z.array(z.union([z.string(), z.number(), z.null(), z.undefined()])).optional(),
});

function sanitizeFileName(raw: string, ext: 'xlsx' | 'pdf'): string {
  const base = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return `${base || 'report'}.${ext}`;
}

function formatCellText(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? val.toLocaleString('en-US') : String(Math.round(val * 100) / 100);
  }
  return String(val);
}

router.post('/excel', requireAuth, async (req, res) => {
  try {
    const parsed = exportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid export payload' });
      return;
    }

    const { title, subtitle, filtersSummary, fileName, columns, rows, totalsRow } = parsed.data;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Smart Production Planning Tool';
    wb.created = new Date();

    const sheetName = title.replace(/[:\\/?*\[\]]/g, ' ').trim().slice(0, 31) || 'Report';
    const ws = wb.addWorksheet(sheetName, {
      views: [{ state: 'frozen', ySplit: 4, showGridLines: false }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    const colCount = columns.length;
    const lastColLetter = ws.getColumn(colCount).letter;

    // Row 1: Title Banner
    ws.mergeCells(`A1:${lastColLetter}1`);
    const titleCell = ws.getCell('A1');
    titleCell.value = title;
    titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C5C' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(1).height = 30;

    // Row 2: Subtitle / Filters / Generated Metadata
    ws.mergeCells(`A2:${lastColLetter}2`);
    const metaParts: string[] = [];
    if (subtitle) metaParts.push(subtitle);
    metaParts.push(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    metaParts.push(`Records: ${rows.length}`);
    if (filtersSummary) metaParts.push(`Filters: ${filtersSummary}`);
    const metaCell = ws.getCell('A2');
    metaCell.value = metaParts.join('  |  ');
    metaCell.font = { size: 9.5, italic: true, color: { argb: 'FF334155' } };
    metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    ws.getRow(2).height = 20;

    // Row 3: Blank spacer
    ws.getRow(3).height = 8;

    // Row 4: Column headers
    const headerRow = ws.getRow(4);
    headerRow.height = 26;
    columns.forEach((col, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = col.header;
      cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E5B6C' } };
      cell.alignment = { vertical: 'middle', horizontal: col.align || 'left', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF0F4C5C' } },
        bottom: { style: 'medium', color: { argb: 'FF0F4C5C' } },
        left: { style: 'thin', color: { argb: 'FF3E7B8C' } },
        right: { style: 'thin', color: { argb: 'FF3E7B8C' } },
      };
    });

    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };

    // Enable Excel AutoFilter on header row
    ws.autoFilter = `A4:${lastColLetter}4`;

    // Data rows with comfortable dynamic height for wrapped text
    rows.forEach((r, rIdx) => {
      const er = ws.getRow(5 + rIdx);
      const isAlt = rIdx % 2 === 1;
      const fill: ExcelJS.Fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isAlt ? 'FFF8FAFC' : 'FFFFFFFF' },
      };
      let maxLines = 1;
      columns.forEach((col, cIdx) => {
        const raw = r[cIdx];
        const cell = er.getCell(cIdx + 1);
        cell.value = raw === null || raw === undefined ? '' : raw;
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.fill = fill;
        cell.border = thinBorder;
        cell.alignment = { vertical: 'middle', horizontal: col.align || 'left', wrapText: true };
        if (typeof raw === 'number') {
          cell.numFmt = Number.isInteger(raw) ? '#,##0' : '#,##0.00';
        } else if (typeof raw === 'string') {
          const w = col.width || 16;
          const estLines = Math.ceil(raw.length / Math.max(8, w - 2));
          if (estLines > maxLines) maxLines = estLines;
        }
      });
      er.height = Math.max(22, Math.min(60, maxLines * 14 + 8));
    });

    // Optional Totals Row
    if (totalsRow && totalsRow.length > 0) {
      const tr = ws.getRow(5 + rows.length);
      tr.height = 24;
      columns.forEach((col, cIdx) => {
        const raw = totalsRow[cIdx];
        const cell = tr.getCell(cIdx + 1);
        cell.value = raw === null || raw === undefined ? '' : raw;
        cell.font = { bold: true, size: 10, color: { argb: 'FF0F4C5C' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F2F5' } };
        cell.alignment = { vertical: 'middle', horizontal: col.align || 'left' };
        cell.border = {
          top: { style: 'medium', color: { argb: 'FF0F4C5C' } },
          bottom: { style: 'medium', color: { argb: 'FF0F4C5C' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
        if (typeof raw === 'number') {
          cell.numFmt = Number.isInteger(raw) ? '#,##0' : '#,##0.00';
        }
      });
    }

    // Auto-fit column widths with generous padding so text never looks cramped
    columns.forEach((col, i) => {
      let maxLen = col.header.length;
      for (const r of rows.slice(0, 200)) {
        const txt = formatCellText(r[i]);
        if (txt.length > maxLen) maxLen = txt.length;
      }
      if (totalsRow && totalsRow[i] !== undefined) {
        maxLen = Math.max(maxLen, formatCellText(totalsRow[i]).length);
      }
      const computed = Math.min(44, Math.max(11, Math.round(maxLen * 1.15) + 3));
      ws.getColumn(i + 1).width = col.width ? Math.max(col.width + 3, computed > col.width + 10 ? col.width + 10 : computed) : computed;
    });

    const outName = sanitizeFileName(fileName, 'xlsx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not generate Excel report' });
  }
});

router.post('/pdf', requireAuth, async (req, res) => {
  try {
    const parsed = exportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid export payload' });
      return;
    }

    const { title, subtitle, filtersSummary, fileName, columns, rows, totalsRow } = parsed.data;
    const outName = sanitizeFileName(fileName, 'pdf');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);

    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 26,
      bufferPages: true,
    });
    doc.pipe(res);

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const marginL = 26;
    const marginR = 26;
    const marginB = 34;
    const usableW = pageW - marginL - marginR;

    // Scale column widths proportionally to fill landscape A4 cleanly
    const rawWidths = columns.map((c) => c.width || Math.min(28, Math.max(9, c.header.length + 3)));
    const rawSum = rawWidths.reduce((s, w) => s + w, 0) || 1;
    const colWidths = rawWidths.map((w) => (w / rawSum) * usableW);

    const drawBanner = (): number => {
      doc.save();
      doc.rect(marginL, 22, usableW, 44).fill('#0F4C5C');
      doc
        .fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(13.5)
        .text(title, marginL + 12, 30, { width: usableW - 24, lineBreak: false });
      const meta: string[] = [];
      if (subtitle) meta.push(subtitle);
      meta.push(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
      meta.push(`Records: ${rows.length}`);
      if (filtersSummary) meta.push(`Filters: ${filtersSummary}`);
      doc
        .fillColor('#D8EBEF')
        .font('Helvetica')
        .fontSize(7.5)
        .text(meta.join('  |  '), marginL + 12, 48, { width: usableW - 24, ellipsis: true, lineBreak: false });
      doc.restore();
      return 74;
    };

    const headerFontSize = columns.length >= 14 ? 6.4 : columns.length >= 11 ? 7 : 7.8;
    const bodyFontSize = columns.length >= 14 ? 6.2 : columns.length >= 11 ? 6.8 : 7.5;

    const drawTableHeader = (yPos: number): number => {
      const hdrH = 22;
      let x = marginL;
      columns.forEach((col, i) => {
        const w = colWidths[i];
        doc.rect(x, yPos, w, hdrH).fillAndStroke('#1E5B6C', '#0F4C5C');
        doc
          .fillColor('#FFFFFF')
          .font('Helvetica-Bold')
          .fontSize(headerFontSize)
          .text(col.header, x + 3, yPos + 4, {
            width: Math.max(4, w - 6),
            height: hdrH - 6,
            align: col.align || 'left',
            ellipsis: true,
          });
        x += w;
      });
      return yPos + hdrH;
    };

    const drawDataRow = (vals: Array<string | number | null | undefined>, yPos: number, isAlt: boolean, isTotal: boolean): number => {
      const fontName = isTotal ? 'Helvetica-Bold' : 'Helvetica';
      doc.font(fontName).fontSize(bodyFontSize);

      // Compute dynamic height from wrapped cell content
      let maxH = isTotal ? 19 : 16;
      const texts = columns.map((_c, i) => formatCellText(vals[i]));
      texts.forEach((t, i) => {
        if (!t) return;
        const h = doc.heightOfString(t, { width: Math.max(4, colWidths[i] - 6) });
        maxH = Math.max(maxH, Math.min(48, Math.ceil(h) + 7));
      });

      if (yPos + maxH > pageH - marginB) {
        doc.addPage();
        yPos = drawBanner();
        yPos = drawTableHeader(yPos);
        doc.font(fontName).fontSize(bodyFontSize);
      }

      const bg = isTotal ? '#E6F2F5' : isAlt ? '#F8FAFC' : '#FFFFFF';
      const stroke = isTotal ? '#0F4C5C' : '#CBD5E1';
      let x = marginL;
      columns.forEach((col, i) => {
        const w = colWidths[i];
        doc.rect(x, yPos, w, maxH).fillAndStroke(bg, stroke);
        doc
          .fillColor(isTotal ? '#0F4C5C' : '#0F172A')
          .text(texts[i], x + 3, yPos + 4, {
            width: Math.max(4, w - 6),
            height: maxH - 6,
            align: col.align || 'left',
            ellipsis: true,
          });
        x += w;
      });
      return yPos + maxH;
    };

    let y = drawBanner();
    y = drawTableHeader(y);

    if (rows.length === 0) {
      doc.rect(marginL, y, usableW, 28).fillAndStroke('#FFFFFF', '#CBD5E1');
      doc
        .fillColor('#64748B')
        .font('Helvetica-Oblique')
        .fontSize(9)
        .text('No records match the selected filters.', marginL, y + 10, {
          width: usableW,
          align: 'center',
        });
      y += 28;
    } else {
      rows.forEach((r, idx) => {
        y = drawDataRow(r, y, idx % 2 === 1, false);
      });
    }

    if (totalsRow && totalsRow.length > 0) {
      y = drawDataRow(totalsRow, y, false, true);
    }

    // Add Page X of Y footer across all buffered pages (temporarily disable bottom margin so footer never spawns blank pages)
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const oldBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(7.5)
        .text(
          `Smart Production Planning Tool  —  Page ${i + 1} of ${range.count}`,
          marginL,
          pageH - 20,
          { width: usableW, align: 'center', lineBreak: false }
        );
      doc.page.margins.bottom = oldBottom;
    }

    doc.end();
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message || 'Could not generate PDF report' });
    } else {
      res.end();
    }
  }
});

export default router;
