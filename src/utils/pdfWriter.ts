import { encodeCode128B, isCode128BSafe } from '../domain/barcode';

export type PdfFontKey = 'F1' | 'F2' | 'F3' | 'F4';
// F1: Helvetica, F2: Helvetica-Bold, F3: Courier, F4: Courier-Bold

const MM_TO_PT = 72 / 25.4;

function mm(value: number): number {
  return value * MM_TO_PT;
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function toWinAnsiByte(code: number): number {
  if (code >= 32 && code <= 126) return code;
  if (code >= 160 && code <= 255) return code;
  switch (code) {
    case 0x2013: return 0x96; // – en dash
    case 0x2014: return 0x97; // — em dash
    case 0x2018:
    case 0x2019: return 0x27; // '
    case 0x201c:
    case 0x201d: return 0x22; // "
    case 0x2022: return 0x95; // • bullet
    case 0x00b7: return 0xb7; // · middle dot
    case 0x2026: return 0x85; // … ellipsis
    case 0x2192: return 0x2d; // → fallback '-'
    case 0x00a0: return 0x20; // nbsp
    default: return 0x3f; // ?
  }
}

export function sanitizePdfText(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const b = toWinAnsiByte(raw.charCodeAt(i));
    if (b === 0x5c || b === 0x28 || b === 0x29) {
      out += '\\' + String.fromCharCode(b);
    } else if (b >= 32 && b <= 126) {
      out += String.fromCharCode(b);
    } else {
      out += '\\' + b.toString(8).padStart(3, '0');
    }
  }
  return out;
}

function normalizeDisplayText(raw: string): string {
  return raw
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function estimateTextWidthMm(
  text: string,
  fontSizePt: number,
  font: PdfFontKey
): number {
  const isMono = font === 'F3' || font === 'F4';
  const isBold = font === 'F2' || font === 'F4';
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    if (isMono) {
      units += 0.6;
      continue;
    }
    const ch = text[i];
    if ('ijlI.,:;|! '.includes(ch)) units += 0.28;
    else if ('frt-()/'.includes(ch)) units += 0.34;
    else if ('mwMW@%&'.includes(ch)) units += 0.84;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else if (ch >= '0' && ch <= '9') units += 0.56;
    else units += 0.52;
  }
  if (isBold && !isMono) units *= 1.07;
  return (units * fontSizePt) / MM_TO_PT;
}

export function truncatePdfText(
  raw: string,
  maxWidthMm: number,
  fontSizePt: number,
  font: PdfFontKey
): string {
  const text = normalizeDisplayText(raw);
  if (!text) return '';
  if (estimateTextWidthMm(text, fontSizePt, font) <= maxWidthMm) return text;
  const suffix = '...';
  let end = text.length;
  while (end > 1 && estimateTextWidthMm(text.slice(0, end).trimEnd() + suffix, fontSizePt, font) > maxWidthMm) {
    end -= 1;
  }
  return text.slice(0, Math.max(1, end)).trimEnd() + suffix;
}

export function wrapPdfText(
  raw: string,
  maxWidthMm: number,
  fontSizePt: number,
  font: PdfFontKey,
  maxLines = 2
): string[] {
  const text = normalizeDisplayText(raw);
  if (!text) return [];
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidthMm(candidate, fontSizePt, font) <= maxWidthMm) {
      current = candidate;
      continue;
    }

    if (lines.length === maxLines - 1) {
      const rest = [candidate, ...words.slice(i + 1)].join(' ');
      lines.push(truncatePdfText(rest, maxWidthMm, fontSizePt, font));
      return lines;
    }

    if (current) {
      lines.push(current);
      if (estimateTextWidthMm(word, fontSizePt, font) <= maxWidthMm) {
        current = word;
      } else {
        lines.push(truncatePdfText(word, maxWidthMm, fontSizePt, font));
        current = '';
      }
    } else {
      lines.push(truncatePdfText(word, maxWidthMm, fontSizePt, font));
      current = '';
    }
  }

  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

/**
 * Minimal, zero-dependency PDF 1.4 vector builder using top-down millimeter coordinates.
 */
export class PdfDocumentBuilder {
  private readonly pageWidthMm: number;
  private readonly pageHeightMm: number;
  private readonly pages: string[][] = [];

  constructor(pageWidthMm: number, pageHeightMm: number) {
    this.pageWidthMm = pageWidthMm;
    this.pageHeightMm = pageHeightMm;
  }

  addPage(): number {
    this.pages.push([]);
    return this.pages.length - 1;
  }

  private stream(pageIndex: number): string[] {
    if (!this.pages[pageIndex]) {
      throw new Error(`Invalid PDF page index: ${pageIndex}`);
    }
    return this.pages[pageIndex];
  }

  private yTopToPdf(yTopMm: number): number {
    return mm(this.pageHeightMm - yTopMm);
  }

  setStrokeGray(pageIndex: number, gray = 0): void {
    this.stream(pageIndex).push(`${fmt(gray)} G`);
  }

  setFillGray(pageIndex: number, gray = 0): void {
    this.stream(pageIndex).push(`${fmt(gray)} g`);
  }

  drawRectTop(
    pageIndex: number,
    xMm: number,
    yTopMm: number,
    wMm: number,
    hMm: number,
    opts?: { strokeWidthPt?: number; fillGray?: number; strokeGray?: number }
  ): void {
    const s = this.stream(pageIndex);
    const pdfY = mm(this.pageHeightMm - (yTopMm + hMm));
    const hasFill = opts?.fillGray !== undefined;
    const hasStroke = opts?.strokeWidthPt !== undefined && opts.strokeWidthPt > 0;
    s.push('q');
    if (hasFill) s.push(`${fmt(opts!.fillGray!)} g`);
    if (hasStroke) {
      s.push(`${fmt(opts!.strokeGray ?? 0)} G`);
      s.push(`${fmt(opts!.strokeWidthPt!)} w`);
    }
    const op = hasFill && hasStroke ? 'B' : hasFill ? 'f' : 'S';
    s.push(`${fmt(mm(xMm))} ${fmt(pdfY)} ${fmt(mm(wMm))} ${fmt(mm(hMm))} re ${op}`);
    s.push('Q');
  }

  drawLineTop(
    pageIndex: number,
    x1Mm: number,
    y1TopMm: number,
    x2Mm: number,
    y2TopMm: number,
    strokeWidthPt = 0.6,
    strokeGray = 0
  ): void {
    const s = this.stream(pageIndex);
    s.push('q');
    s.push(`${fmt(strokeGray)} G`);
    s.push(`${fmt(strokeWidthPt)} w`);
    s.push(
      `${fmt(mm(x1Mm))} ${fmt(this.yTopToPdf(y1TopMm))} m ${fmt(mm(x2Mm))} ${fmt(this.yTopToPdf(y2TopMm))} l S`
    );
    s.push('Q');
  }

  drawTextTop(
    pageIndex: number,
    text: string,
    xMm: number,
    baselineTopMm: number,
    font: PdfFontKey,
    fontSizePt: number,
    opts?: { align?: 'left' | 'center' | 'right'; gray?: number }
  ): void {
    if (!text) return;
    const clean = normalizeDisplayText(text);
    if (!clean) return;
    let drawXMm = xMm;
    if (opts?.align === 'center') {
      drawXMm -= estimateTextWidthMm(clean, fontSizePt, font) / 2;
    } else if (opts?.align === 'right') {
      drawXMm -= estimateTextWidthMm(clean, fontSizePt, font);
    }
    const gray = opts?.gray ?? 0;
    const s = this.stream(pageIndex);
    s.push('q');
    s.push(`${fmt(gray)} g`);
    s.push('BT');
    s.push(`/${font} ${fmt(fontSizePt)} Tf`);
    s.push(`1 0 0 1 ${fmt(mm(drawXMm))} ${fmt(this.yTopToPdf(baselineTopMm))} Tm`);
    s.push(`(${sanitizePdfText(clean)}) Tj`);
    s.push('ET');
    s.push('Q');
  }

  /**
   * Draw razor-sharp ISO/IEC 15417 Code-128B vector bars inside the target rectangle,
   * preserving full quiet zones so barcode scanners read reliably.
   */
  drawBarcodeTop(
    pageIndex: number,
    value: string,
    xMm: number,
    yTopMm: number,
    wMm: number,
    hMm: number,
    labelFontSizePt = 7.5
  ): void {
    if (!isCode128BSafe(value.trim())) {
      const fallbackPt = labelFontSizePt > 0 ? labelFontSizePt : 7.5;
      this.drawTextTop(
        pageIndex,
        truncatePdfText(value, wMm, fallbackPt, 'F4'),
        xMm + wMm / 2,
        yTopMm + hMm / 2,
        'F4',
        fallbackPt,
        { align: 'center' }
      );
      return;
    }

    const encoded = encodeCode128B(value, 10);
    const showLabel = labelFontSizePt > 0;
    const labelReserveMm = showLabel ? (labelFontSizePt * 1.35) / MM_TO_PT : 0;
    const barAreaHeightMm = Math.max(4, hMm - labelReserveMm);
    const unitWidthMm = wMm / encoded.totalWidth;

    const s = this.stream(pageIndex);
    s.push('q');
    // Pure white quiet-zone background
    s.push('1 g');
    s.push(`${fmt(mm(xMm))} ${fmt(mm(this.pageHeightMm - (yTopMm + barAreaHeightMm)))} ${fmt(mm(wMm))} ${fmt(mm(barAreaHeightMm))} re f`);
    // Black vector bars
    s.push('0 g');
    const barBottomPdfY = mm(this.pageHeightMm - (yTopMm + barAreaHeightMm));
    const barHeightPt = mm(barAreaHeightMm);
    for (const bar of encoded.bars) {
      const bx = mm(xMm + bar.x * unitWidthMm);
      const bw = mm(bar.w * unitWidthMm);
      s.push(`${fmt(bx)} ${fmt(barBottomPdfY)} ${fmt(bw)} ${fmt(barHeightPt)} re f`);
    }
    s.push('Q');

    if (showLabel) {
      this.drawTextTop(
        pageIndex,
        encoded.text,
        xMm + wMm / 2,
        yTopMm + barAreaHeightMm + labelFontSizePt / MM_TO_PT * 1.05,
        'F4',
        labelFontSizePt,
        { align: 'center', gray: 0 }
      );
    }
  }

  buildBytes(): Uint8Array {
    if (this.pages.length === 0) {
      this.addPage();
    }

    const encoder = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [0]; // object 0
    let bytePos = 0;

    const pushBytes = (bytes: Uint8Array) => {
      chunks.push(bytes);
      bytePos += bytes.byteLength;
    };
    const pushStr = (str: string) => pushBytes(encoder.encode(str));

    // PDF 1.4 Header + binary marker bytes
    pushStr('%PDF-1.4\n');
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const objects: string[] = [];
    const addObj = (body: string): number => {
      objects.push(body);
      return objects.length; // 1-indexed object number
    };

    // Reserve catalog (1) and pages (2)
    const catalogId = addObj('');
    const pagesId = addObj('');

    // Fonts (3..6)
    const f1Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const f3Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
    const f4Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');
    const fontDict = `/Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >>`;

    const pageIds: number[] = [];
    const widthPt = fmt(mm(this.pageWidthMm));
    const heightPt = fmt(mm(this.pageHeightMm));

    for (const ops of this.pages) {
      const contentStr = ops.join('\n') + '\n';
      const contentLen = encoder.encode(contentStr).byteLength;
      const contentId = addObj(`<< /Length ${contentLen} >>\nstream\n${contentStr}endstream`);
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Resources << ${fontDict} >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`;

    for (let i = 0; i < objects.length; i++) {
      offsets.push(bytePos);
      pushStr(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
    }

    const xrefOffset = bytePos;
    pushStr(`xref\n0 ${objects.length + 1}\n`);
    pushStr('0000000000 65535 f \n');
    for (let i = 1; i <= objects.length; i++) {
      pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }

    pushStr(
      `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    const out = new Uint8Array(bytePos);
    let cursor = 0;
    for (const c of chunks) {
      out.set(c, cursor);
      cursor += c.byteLength;
    }
    return out;
  }

  toBlob(): Blob {
    const bytes = this.buildBytes();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy], { type: 'application/pdf' });
  }
}

export function triggerPdfDownload(blob: Blob, filename: string): void {
  const safeName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
