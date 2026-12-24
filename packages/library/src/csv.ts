import type { Row } from './rows.ts';

/** Reads RFC 4180 CSV with a header line, separated by commas, semicolons or tabs. */
export function parseCsv(text: string): Row[] {
  const source = text.replace(/^\uFEFF/, '');
  const header = /^(?:"(?:[^"]|"")*"|[^"\r\n])*/.exec(source)![0].replace(/"(?:[^"]|"")*"/g, '');
  const count = (separator: string) => header.split(separator).length;
  const separator = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));

  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    if (record.length > 1 || record[0] !== '') records.push(record);
    record = [];
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') field += source[++i];
      else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === separator) endField();
    else if (c === '\n') endRecord();
    else if (c !== '\r' || source[i + 1] !== '\n') field += c;
  }
  endRecord();

  const [columns = [], ...lines] = records;
  return lines.map((line) => Object.fromEntries(columns.map((name, i) => [name.trim(), line[i]])));
}
