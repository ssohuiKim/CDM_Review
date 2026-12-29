// xlsx 파일을 브라우저 안에서 읽는다. 파일 내용은 어디로도 전송되지 않는다 (네트워크 호출 없음).
// xlsx는 zip 안의 XML이라 jszip으로 풀어서 읽는다. DOMParser 대신 정규식을 쓰는 이유는 Node 테스트에서도 같은 코드를 돌리기 위해서다.
import JSZip from 'jszip';

function unescapeXml(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** <t>...</t> 조각들을 이어 붙인다. 한글 발음 표기(<rPh>)는 제외한다. */
function textOf(xml) {
  const cleaned = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of cleaned.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += unescapeXml(m[1]);
  return out;
}

function parseSharedStrings(xml) {
  const out = [];
  for (const m of xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) out.push(textOf(m[1]));
  return out;
}

function attr(attrs, name) {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? unescapeXml(m[1]) : null;
}

function colIndex(ref) {
  let n = 0;
  for (const ch of ref.replace(/[0-9]/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// 엑셀 내장 날짜 서식 번호
const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** 셀 서식(s 번호)이 날짜인지 표시한 배열 */
function parseDateStyles(stylesXml) {
  if (!stylesXml) return [];
  const customDate = new Set();
  for (const m of stylesXml.matchAll(/<numFmt\b([^>]*)\/?>/g)) {
    const id = Number(attr(m[1], 'numFmtId'));
    const code = (attr(m[1], 'formatCode') || '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
    if (/[ymdhs]/i.test(code)) customDate.add(id);
  }
  const cellXfs = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
  const out = [];
  if (cellXfs) {
    for (const m of cellXfs[1].matchAll(/<xf\b([^>]*?)\/?>/g)) {
      const id = Number(attr(m[1], 'numFmtId') ?? 0);
      out.push(BUILTIN_DATE_FMTS.has(id) || customDate.has(id));
    }
  }
  return out;
}

/** 엑셀 일련번호를 YYYY-MM-DD(시간이 있으면 HH:MM:SS)로 */
export function excelSerialToString(serial) {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const date = d.toISOString().slice(0, 10);
  const time = d.toISOString().slice(11, 19);
  return time === '00:00:00' ? date : `${date} ${time}`;
}

function parseSheet(xml, sharedStrings, dateStyles) {
  const rows = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cm[1], 'r');
      if (!ref) continue;
      const type = attr(cm[1], 't');
      const style = Number(attr(cm[1], 's') ?? 0);
      const inner = cm[2] ?? '';
      let value = null;
      if (type === 'inlineStr') {
        value = textOf(inner);
      } else {
        const v = inner.match(/<v>([\s\S]*?)<\/v>/);
        if (v) {
          const raw = unescapeXml(v[1]);
          if (type === 's') value = sharedStrings[Number(raw)] ?? '';
          else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
          else if (type === 'str' || type === 'e') value = raw;
          else value = dateStyles[style] && raw !== '' ? excelSerialToString(Number(raw)) : raw;
        }
      }
      row[colIndex(ref)] = value;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * xlsx 바이트를 읽어 시트별 행 배열을 돌려준다.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {Promise<{name: string, rows: (string|null)[][]}[]>}
 */
export async function readXlsx(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path) => (zip.file(path) ? zip.file(path).async('string') : null);

  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new Error('This is not an xlsx file, or the file is corrupted.');
  const rels = (await read('xl/_rels/workbook.xml.rels')) ?? '';
  const target = new Map();
  for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    target.set(attr(m[1], 'Id'), attr(m[1], 'Target'));
  }

  const shared = parseSharedStrings((await read('xl/sharedStrings.xml')) ?? '');
  const dateStyles = parseDateStyles(await read('xl/styles.xml'));

  const sheets = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = attr(m[1], 'name');
    const rid = attr(m[1], 'r:id');
    let path = target.get(rid);
    if (!path) continue;
    path = path.startsWith('/') ? path.slice(1) : `xl/${path}`;
    const xml = await read(path);
    if (xml) sheets.push({ name, rows: parseSheet(xml, shared, dateStyles) });
  }
  if (!sheets.length) throw new Error('No sheets were found in the xlsx file.');
  return sheets;
}

/** 시트의 행을 탭 구분 텍스트로 바꾼다. 기존 CSV/TSV 처리 흐름(형식 감지, DuckDB)에 그대로 넣기 위한 것. */
export function rowsToTsv(rows) {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows
    .map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? '').toString().replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n');
}
