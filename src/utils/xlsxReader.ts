/**
 * Pembaca file Excel (.xlsx / OOXML) murni TypeScript tanpa dependensi eksternal.
 * Mendukung arsip ZIP metode STORE (0) maupun DEFLATE (8) lewat DecompressionStream.
 */

export interface XlsxParsedSheet {
  name: string;
  rows: string[][];
}

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_ENTRY_BYTES = 60 * 1024 * 1024; // 60 MB guard anti zip-bomb
const MAX_ZIP_ENTRIES = 200;

interface ZipCentralEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

async function inflateRawBytes(compressed: Uint8Array, expectedMax: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error(
      'Browser Anda tidak mendukung dekompresi file Excel (.xlsx terkompresi). Gunakan browser modern (Chrome, Edge, Firefox, atau Safari terbaru).'
    );
  }
  const stream = new Blob([compressed as unknown as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > expectedMax) {
        await reader.cancel().catch(() => {});
        throw new Error('Ukuran isi file Excel terlalu besar saat diekstrak.');
      }
      chunks.push(value);
    }
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

async function unzipXlsx(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new Error('Ukuran file Excel melebihi batas maksimum 15 MB.');
  }
  if (bytes.byteLength < 22) {
    throw new Error('File bukan arsip Excel (.xlsx) yang valid.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Cek signature ZIP local header (0x04034b50); file .xls lama memakai OLE2 (0xD0CF11E0)
  if (readU32(view, 0) === 0xe011cfd0) {
    throw new Error('Format .xls lama tidak didukung. Silakan simpan ulang sebagai .xlsx.');
  }

  // Cari End of Central Directory (maks komentar ZIP 65535 byte)
  const minPos = Math.max(0, bytes.byteLength - 65557);
  let eocdPos = -1;
  for (let p = bytes.byteLength - 22; p >= minPos; p -= 1) {
    if (readU32(view, p) === 0x06054b50) {
      eocdPos = p;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('File bukan file Excel (.xlsx) yang valid atau file rusak.');
  }

  const entryCount = readU16(view, eocdPos + 10);
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Error('Struktur arsip Excel terlalu kompleks untuk dibaca.');
  }
  const cdOffset = readU32(view, eocdPos + 16);
  const decoder = new TextDecoder('utf-8');
  const entries: ZipCentralEntry[] = [];

  let pos = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (pos + 46 > bytes.byteLength || readU32(view, pos) !== 0x02014b50) {
      throw new Error('Header direktori file Excel tidak valid.');
    }
    const method = readU16(view, pos + 10);
    const compressedSize = readU32(view, pos + 20);
    const uncompressedSize = readU32(view, pos + 24);
    const nameLen = readU16(view, pos + 28);
    const extraLen = readU16(view, pos + 30);
    const commentLen = readU16(view, pos + 32);
    const localHeaderOffset = readU32(view, pos + 42);
    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const name = decoder.decode(nameBytes).replace(/\\/g, '/');

    if (uncompressedSize > MAX_ENTRY_BYTES) {
      throw new Error(`Isi lembar "${name}" melebihi batas ukuran aman.`);
    }

    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  const files = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const lower = entry.name.toLowerCase();
    const needed =
      lower === 'xl/workbook.xml' ||
      lower === 'xl/_rels/workbook.xml.rels' ||
      lower === 'xl/sharedstrings.xml' ||
      lower.startsWith('xl/worksheets/');
    if (!needed) continue;

    const lp = entry.localHeaderOffset;
    if (lp + 30 > bytes.byteLength || readU32(view, lp) !== 0x04034b50) {
      throw new Error(`Data lembar "${entry.name}" rusak.`);
    }
    const localNameLen = readU16(view, lp + 26);
    const localExtraLen = readU16(view, lp + 28);
    const dataStart = lp + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`Ukuran data lembar "${entry.name}" tidak cocok.`);
    }
    const raw = bytes.subarray(dataStart, dataEnd);

    if (entry.method === 0) {
      files.set(entry.name, raw);
    } else if (entry.method === 8) {
      const inflated = await inflateRawBytes(raw, MAX_ENTRY_BYTES);
      files.set(entry.name, inflated);
    } else {
      throw new Error(`Metode kompresi ZIP (${entry.method}) di file Excel tidak didukung.`);
    }
  }

  return files;
}

function getFileCI(files: Map<string, Uint8Array>, target: string): Uint8Array | undefined {
  const exact = files.get(target);
  if (exact) return exact;
  const lower = target.toLowerCase();
  for (const [k, v] of files.entries()) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1];
    let text = '';
    tRe.lastIndex = 0;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRe.exec(inner)) !== null) {
      text += decodeXmlEntities(tMatch[1]);
    }
    out.push(text);
  }
  return out;
}

function parseWorkbookSheets(
  workbookXml: string,
  relsXml: string
): Array<{ name: string; target: string }> {
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*?)\/?\s*>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(relsXml)) !== null) {
    const attrs = rm[1];
    const idM = attrs.match(/\bId="([^"]+)"/);
    const targetM = attrs.match(/\bTarget="([^"]+)"/);
    if (idM && targetM) {
      let target = decodeXmlEntities(targetM[1]).replace(/\\/g, '/');
      if (target.startsWith('/')) {
        target = target.slice(1);
      } else if (!target.toLowerCase().startsWith('xl/')) {
        target = `xl/${target}`;
      }
      relMap.set(idM[1], target);
    }
  }

  const sheets: Array<{ name: string; target: string }> = [];
  const sheetRe = /<sheet\b([^>]*?)\/?\s*>/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = sm[1];
    const nameM = attrs.match(/\bname="([^"]+)"/);
    const ridM = attrs.match(/\br:id="([^"]+)"/);
    if (nameM && ridM) {
      const target = relMap.get(ridM[1]);
      if (target) {
        sheets.push({ name: decodeXmlEntities(nameM[1]), target });
      }
    }
  }
  return sheets;
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  const refAttrRe = /\br="([A-Z]+)(\d+)"/;
  const typeAttrRe = /\bt="([^"]+)"/;
  const vRe = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/;
  const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const rowAttrs = rowMatch[1];
    const rowInner = rowMatch[2];
    const rNumM = rowAttrs.match(/\br="(\d+)"/);
    const targetRowIdx = rNumM ? Math.max(0, parseInt(rNumM[1], 10) - 1) : rows.length;

    const rowArr: string[] = [];
    let hasValue = false;

    cellRe.lastIndex = 0;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRe.exec(rowInner)) !== null) {
      const cAttrs = cMatch[1];
      const cBody = cMatch[2] ?? '';
      if (!cBody) continue;

      const refM = cAttrs.match(refAttrRe);
      if (!refM) continue;
      const colIdx = colLettersToIndex(refM[1]);
      if (colIdx < 0 || colIdx > 1024) continue;

      const tM = cAttrs.match(typeAttrRe);
      const cellType = tM ? tM[1] : 'n';
      let val = '';

      if (cellType === 'inlineStr') {
        tRe.lastIndex = 0;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(cBody)) !== null) {
          val += decodeXmlEntities(tm[1]);
        }
      } else {
        const vM = cBody.match(vRe);
        if (vM) {
          const rawV = decodeXmlEntities(vM[1]);
          if (cellType === 's') {
            const siIdx = parseInt(rawV, 10);
            val = Number.isFinite(siIdx) && siIdx >= 0 && siIdx < sharedStrings.length
              ? sharedStrings[siIdx]
              : '';
          } else if (cellType === 'b') {
            val = rawV === '1' ? 'TRUE' : 'FALSE';
          } else {
            val = rawV;
          }
        }
      }

      if (val !== '') {
        rowArr[colIdx] = val;
        hasValue = true;
      }
    }

    if (hasValue) {
      while (rows.length < targetRowIdx) {
        rows.push([]);
      }
      rows[targetRowIdx] = rowArr.map((v) => v ?? '');
    }
  }

  return rows;
}

/** Baca file Excel (.xlsx) dari Uint8Array dan kembalikan semua sheet beserta baris string. */
export async function parseXlsxBytes(bytes: Uint8Array): Promise<XlsxParsedSheet[]> {
  const files = await unzipXlsx(bytes);
  const decoder = new TextDecoder('utf-8');

  const workbookRaw = getFileCI(files, 'xl/workbook.xml');
  const relsRaw = getFileCI(files, 'xl/_rels/workbook.xml.rels');
  if (!workbookRaw || !relsRaw) {
    throw new Error('Struktur workbook Excel (.xlsx) tidak lengkap.');
  }

  const sharedStringsRaw = getFileCI(files, 'xl/sharedStrings.xml');
  const sharedStrings = sharedStringsRaw ? parseSharedStrings(decoder.decode(sharedStringsRaw)) : [];

  const defs = parseWorkbookSheets(decoder.decode(workbookRaw), decoder.decode(relsRaw));
  const sheets: XlsxParsedSheet[] = [];

  for (const def of defs) {
    const sheetRaw = getFileCI(files, def.target);
    if (!sheetRaw) continue;
    const rows = parseWorksheetRows(decoder.decode(sheetRaw), sharedStrings);
    sheets.push({ name: def.name, rows });
  }

  if (sheets.length === 0) {
    throw new Error('Tidak ditemukan lembar data di dalam file Excel.');
  }

  return sheets;
}
