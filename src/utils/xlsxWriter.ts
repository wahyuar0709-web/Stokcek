/**
 * Penulis file Excel (.xlsx / OOXML) murni TypeScript tanpa dependensi eksternal.
 * Menggunakan arsip ZIP metode STORE (tanpa kompresi) + CRC32 dengan XML sparse
 * agar kompatibel di Microsoft Excel, LibreOffice Calc, dan Google Sheets.
 */

export interface XlsxCellSpec {
  v?: string | number | null;
  f?: string;
  s?: number;
  t?: 's' | 'n';
}

export type XlsxCell = string | number | null | undefined | XlsxCellSpec;

export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
  colWidths?: number[];
  rowHeights?: Record<number, number>;
  freezeRows?: number;
  freezeCols?: number;
  autoFilterRange?: string;
  merges?: string[];
  tabColor?: string;
}

const XML_INVALID_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g;

function escapeXml(value: string): string {
  return value
    .replace(XML_INVALID_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Konversi indeks kolom 0-based ke huruf kolom Excel (0 -> A, 26 -> AA, 315 -> LD). */
export function colIndexToLetters(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export function cellRef(row1Based: number, col0Based: number): string {
  return `${colIndexToLetters(col0Based)}${row1Based}`;
}

export function sanitizeSheetName(raw: string, used: Set<string>): string {
  const cleaned = raw.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim() || 'Sheet';
  let base = cleaned.slice(0, 31);
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (suffix < 100) {
    const tag = ` (${suffix})`;
    const candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    suffix += 1;
  }
  return base;
}

export type NumericStyleVariant =
  | 'normal'
  | 'zebra'
  | 'total'
  | 'highlight'
  | 'danger'
  | 'inCell'
  | 'inTotal'
  | 'outCell'
  | 'outTotal';

/**
 * Pilih indeks style angka Excel agar bilangan bulat tidak pernah menampilkan
 * koma/titik desimal di belakang angka (#,##0), sementara nilai desimal tetap presisi.
 */
export function qtyStyleIndex(value: number, variant: NumericStyleVariant): number {
  const scaled1000 = Math.round(value * 1000);
  const isInt = scaled1000 % 1000 === 0;
  if (isInt) {
    switch (variant) {
      case 'normal':
        return 3;
      case 'zebra':
        return 5;
      case 'total':
        return 7;
      case 'highlight':
        return 12;
      case 'danger':
        return 15;
      case 'inCell':
        return 30;
      case 'inTotal':
        return 31;
      case 'outCell':
        return 32;
      case 'outTotal':
        return 33;
    }
  }
  const isTwoDec = scaled1000 % 10 === 0;
  if (isTwoDec) {
    switch (variant) {
      case 'normal':
        return 16;
      case 'zebra':
        return 17;
      case 'total':
        return 18;
      case 'highlight':
        return 19;
      case 'danger':
        return 20;
      case 'inCell':
        return 34;
      case 'inTotal':
        return 35;
      case 'outCell':
        return 36;
      case 'outTotal':
        return 37;
    }
  }
  switch (variant) {
    case 'normal':
      return 21;
    case 'zebra':
      return 22;
    case 'total':
      return 23;
    case 'highlight':
      return 24;
    case 'danger':
      return 25;
    case 'inCell':
      return 38;
    case 'inTotal':
      return 39;
    case 'outCell':
      return 40;
    case 'outTotal':
      return 41;
  }
}

function buildStylesXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<numFmts count="1">',
    '<numFmt numFmtId="164" formatCode="#,##0.000"/>',
    '</numFmts>',
    '<fonts count="8">',
    '<font><sz val="10"/><color rgb="FF182230"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FF0F2744"/><name val="Calibri"/></font>',
    '<font><b/><sz val="14"/><color rgb="FF0F2744"/><name val="Calibri"/></font>',
    '<font><i/><sz val="9"/><color rgb="FF5A6779"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FF166534"/><name val="Calibri"/></font>',
    '<font><b/><sz val="10"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="16">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1A5E99"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF6F8FA"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEBF2F8"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF5FB"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF15803D"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF166534"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1E40AF"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF0F2744"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF0FDF4"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF0F7FF"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>',
    '</fills>',
    '<borders count="3">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border>',
    '<left style="thin"><color rgb="FFD0D7DE"/></left>',
    '<right style="thin"><color rgb="FFD0D7DE"/></right>',
    '<top style="thin"><color rgb="FFD0D7DE"/></top>',
    '<bottom style="thin"><color rgb="FFD0D7DE"/></bottom>',
    '<diagonal/>',
    '</border>',
    '<border>',
    '<left style="thin"><color rgb="FFB8C4D4"/></left>',
    '<right style="thin"><color rgb="FFB8C4D4"/></right>',
    '<top style="medium"><color rgb="FF0F4C81"/></top>',
    '<bottom style="medium"><color rgb="FF0F4C81"/></bottom>',
    '<diagonal/>',
    '</border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="42">',
    // 0: default text
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    // 1: header utama (#0F4C81)
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 2: header tanggal OUT (#1A5E99)
    '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 3: angka normal bulat (#,##0 — built-in numFmtId=3)
    '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 4: teks zebra
    '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    // 5: angka zebra bulat (#,##0)
    '<xf numFmtId="3" fontId="0" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 6: label total
    '<xf numFmtId="0" fontId="2" fillId="5" borderId="2" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    // 7: angka total bulat (#,##0)
    '<xf numFmtId="3" fontId="2" fillId="5" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 8: judul lembar
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    // 9: subjudul / keterangan miring
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
    // 10: teks tengah
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 11: teks tengah zebra
    '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 12: stok akhir formula sorot bulat (#,##0)
    '<xf numFmtId="3" fontId="2" fillId="6" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 13: label KPI / ringkasan
    '<xf numFmtId="0" fontId="2" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    // 14: angka KPI / ringkasan bulat (#,##0)
    '<xf numFmtId="3" fontId="2" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 15: stok negatif / selisih peringatan bulat (#,##0)
    '<xf numFmtId="3" fontId="5" fillId="7" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 16..20: 2 desimal (#,##0.00 — built-in numFmtId=4)
    '<xf numFmtId="4" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="0" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="2" fillId="5" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="2" fillId="6" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="5" fillId="7" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 21..25: 3 desimal (#,##0.000 — custom numFmtId=164)
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="0" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="2" fillId="5" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="2" fillId="6" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="5" fillId="7" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 26: header tanggal IN (#15803D)
    '<xf numFmtId="0" fontId="1" fillId="8" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 27: header grup IN / Total In (#166534)
    '<xf numFmtId="0" fontId="1" fillId="9" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 28: header grup OUT / Total Out (#1E40AF)
    '<xf numFmtId="0" fontId="1" fillId="10" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 29: header grup SALDO (#0F2744)
    '<xf numFmtId="0" fontId="1" fillId="11" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 30..33: IN/OUT bulat (#,##0 — built-in numFmtId=3)
    '<xf numFmtId="3" fontId="0" fillId="12" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="3" fontId="6" fillId="13" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="3" fontId="0" fillId="14" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="3" fontId="7" fillId="15" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 34..37: IN/OUT 2 desimal (#,##0.00 — built-in numFmtId=4)
    '<xf numFmtId="4" fontId="0" fillId="12" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="6" fillId="13" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="0" fillId="14" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="4" fontId="7" fillId="15" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    // 38..41: IN/OUT 3 desimal (#,##0.000 — custom numFmtId=164)
    '<xf numFmtId="164" fontId="0" fillId="12" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="6" fillId="13" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="0" fillId="14" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="7" fillId="15" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '</cellXfs>',
    '</styleSheet>',
  ].join('');
}

function normalizeCell(cell: XlsxCell): XlsxCellSpec | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === 'string') {
    if (cell === '') return null;
    return { v: cell, t: 's' };
  }
  if (typeof cell === 'number') {
    if (!Number.isFinite(cell)) return null;
    return { v: cell, t: 'n' };
  }
  const hasFormula = typeof cell.f === 'string' && cell.f.length > 0;
  const hasVal = cell.v !== null && cell.v !== undefined && cell.v !== '';
  if (!hasFormula && !hasVal && cell.s === undefined) return null;
  return cell;
}

function buildWorksheetXml(sheet: XlsxSheet): string {
  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  ];

  if (sheet.tabColor) {
    parts.push(`<sheetPr><tabColor rgb="FF${sheet.tabColor.replace(/^#/, '').toUpperCase()}"/></sheetPr>`);
  }

  const freezeR = sheet.freezeRows ?? 0;
  const freezeC = sheet.freezeCols ?? 0;
  if (freezeR > 0 || freezeC > 0) {
    const topLeft = cellRef(freezeR + 1, freezeC);
    const activePane =
      freezeR > 0 && freezeC > 0 ? 'bottomRight' : freezeR > 0 ? 'bottomLeft' : 'topRight';
    parts.push(
      '<sheetViews><sheetView workbookViewId="0">',
      `<pane${freezeC > 0 ? ` xSplit="${freezeC}"` : ''}${freezeR > 0 ? ` ySplit="${freezeR}"` : ''} topLeftCell="${topLeft}" activePane="${activePane}" state="frozen"/>`,
      '</sheetView></sheetViews>'
    );
  } else {
    parts.push('<sheetViews><sheetView workbookViewId="0"/></sheetViews>');
  }

  if (sheet.colWidths && sheet.colWidths.length > 0) {
    parts.push('<cols>');
    for (let c = 0; c < sheet.colWidths.length; c += 1) {
      const w = sheet.colWidths[c];
      if (w > 0) {
        parts.push(`<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`);
      }
    }
    parts.push('</cols>');
  }

  parts.push('<sheetData>');
  for (let r = 0; r < sheet.rows.length; r += 1) {
    const row = sheet.rows[r];
    if (!row || row.length === 0) continue;
    const rowNum = r + 1;
    const customHt = sheet.rowHeights?.[rowNum];
    const rowAttrs = customHt ? ` r="${rowNum}" ht="${customHt}" customHeight="1"` : ` r="${rowNum}"`;
    let rowBody = '';
    for (let c = 0; c < row.length; c += 1) {
      const spec = normalizeCell(row[c]);
      if (!spec) continue;
      const ref = cellRef(rowNum, c);
      const styleAttr = spec.s !== undefined ? ` s="${spec.s}"` : '';

      if (spec.f) {
        const cached =
          typeof spec.v === 'number' && Number.isFinite(spec.v)
            ? `<v>${spec.v}</v>`
            : typeof spec.v === 'string' && spec.v.length > 0
              ? `<v>${escapeXml(spec.v)}</v>`
              : '';
        rowBody += `<c r="${ref}"${styleAttr}><f>${escapeXml(spec.f)}</f>${cached}</c>`;
      } else if (typeof spec.v === 'number' && Number.isFinite(spec.v)) {
        rowBody += `<c r="${ref}"${styleAttr}><v>${spec.v}</v></c>`;
      } else if (typeof spec.v === 'string' && spec.v.length > 0) {
        const needsPreserve = /^\s|\s$|\n|\t/.test(spec.v);
        const spaceAttr = needsPreserve ? ' xml:space="preserve"' : '';
        rowBody += `<c r="${ref}" t="inlineStr"${styleAttr}><is><t${spaceAttr}>${escapeXml(spec.v)}</t></is></c>`;
      } else if (spec.s !== undefined) {
        rowBody += `<c r="${ref}"${styleAttr}/>`;
      }
    }
    if (rowBody.length > 0 || customHt) {
      parts.push(`<row${rowAttrs}>${rowBody}</row>`);
    }
  }
  parts.push('</sheetData>');

  if (sheet.autoFilterRange) {
    parts.push(`<autoFilter ref="${sheet.autoFilterRange}"/>`);
  }

  if (sheet.merges && sheet.merges.length > 0) {
    parts.push(`<mergeCells count="${sheet.merges.length}">`);
    for (const ref of sheet.merges) {
      parts.push(`<mergeCell ref="${ref}"/>`);
    }
    parts.push('</mergeCells>');
  }

  parts.push('<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.25" footer="0.25"/>');
  parts.push('</worksheet>');
  return parts.join('');
}

let cachedCrcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (cachedCrcTable) return cachedCrcTable;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  cachedCrcTable = table;
  return table;
}

function computeCrc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosTime, dosDate };
}

function writeU16(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function writeU32(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function buildZipStore(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = toDosDateTime(new Date());

  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const crc = computeCrc32(entry.data);
    return { nameBytes, data: entry.data, crc, offset: 0 };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const item of prepared) {
    item.offset = localTotal;
    localTotal += 30 + item.nameBytes.length + item.data.length;
    cdTotal += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + cdTotal + 22);
  let pos = 0;

  for (const item of prepared) {
    writeU32(out, pos, 0x04034b50); // local file header
    writeU16(out, pos + 4, 20); // version needed
    writeU16(out, pos + 6, 0x0800); // UTF-8
    writeU16(out, pos + 8, 0); // STORE
    writeU16(out, pos + 10, dosTime);
    writeU16(out, pos + 12, dosDate);
    writeU32(out, pos + 14, item.crc);
    writeU32(out, pos + 18, item.data.length);
    writeU32(out, pos + 22, item.data.length);
    writeU16(out, pos + 26, item.nameBytes.length);
    writeU16(out, pos + 28, 0);
    out.set(item.nameBytes, pos + 30);
    out.set(item.data, pos + 30 + item.nameBytes.length);
    pos += 30 + item.nameBytes.length + item.data.length;
  }

  const cdStart = pos;
  for (const item of prepared) {
    writeU32(out, pos, 0x02014b50); // central directory header
    writeU16(out, pos + 4, 20); // version made by
    writeU16(out, pos + 6, 20); // version needed
    writeU16(out, pos + 8, 0x0800); // UTF-8
    writeU16(out, pos + 10, 0); // STORE
    writeU16(out, pos + 12, dosTime);
    writeU16(out, pos + 14, dosDate);
    writeU32(out, pos + 16, item.crc);
    writeU32(out, pos + 20, item.data.length);
    writeU32(out, pos + 24, item.data.length);
    writeU16(out, pos + 28, item.nameBytes.length);
    writeU16(out, pos + 30, 0);
    writeU16(out, pos + 32, 0);
    writeU16(out, pos + 34, 0);
    writeU16(out, pos + 36, 0);
    writeU32(out, pos + 38, 0);
    writeU32(out, pos + 42, item.offset);
    out.set(item.nameBytes, pos + 46);
    pos += 46 + item.nameBytes.length;
  }

  // end of central directory
  writeU32(out, pos, 0x06054b50);
  writeU16(out, pos + 4, 0);
  writeU16(out, pos + 6, 0);
  writeU16(out, pos + 8, prepared.length);
  writeU16(out, pos + 10, prepared.length);
  writeU32(out, pos + 12, cdTotal);
  writeU32(out, pos + 16, cdStart);
  writeU16(out, pos + 20, 0);

  return out;
}

export function buildXlsxBytes(rawSheets: XlsxSheet[]): Uint8Array {
  const usedNames = new Set<string>();
  const sheets = rawSheets.map((sheet) => ({
    ...sheet,
    name: sanitizeSheetName(sheet.name, usedNames),
  }));

  const encoder = new TextEncoder();

  const sheetOverrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheetOverrides +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookSheets = sheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join('');

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets>${workbookSheets}</sheets>` +
    '<calcPr calcId="191029" fullCalcOnLoad="1"/>' +
    '</workbook>';

  const sheetRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('');

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetRels +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encoder.encode(buildStylesXml()) },
  ];

  for (let i = 0; i < sheets.length; i += 1) {
    entries.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encoder.encode(buildWorksheetXml(sheets[i])),
    });
  }

  return buildZipStore(entries);
}

export function buildXlsxBlob(sheets: XlsxSheet[]): Blob {
  const bytes = buildXlsxBytes(sheets);
  return new Blob([bytes as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
