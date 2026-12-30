// 앱(frontend/src/lib/duckdb.js, fileFormatDetector.js)과 같은 방식으로 TSV를 읽어 환자별로 묶는다.
// 같은 엔진(duckdb-wasm), 같은 쿼리(read_csv_auto + delim), 같은 행 변환 규칙이라 값의 타입이 앱과 같다.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '../../frontend/node_modules/@duckdb/duckdb-wasm/dist');
const duckdb = require(path.join(dist, 'duckdb-node-blocking.cjs'));

export async function loadPatients(tsvPath) {
  const bundles = {
    mvp: { mainModule: path.join(dist, 'duckdb-mvp.wasm'), mainWorker: path.join(dist, 'duckdb-node-mvp.worker.cjs') },
    eh: { mainModule: path.join(dist, 'duckdb-eh.wasm'), mainWorker: path.join(dist, 'duckdb-node-eh.worker.cjs') },
  };
  const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  const conn = db.connect();
  db.registerFileBuffer('upload.tsv', new Uint8Array(readFileSync(tsvPath)));
  // fileFormatDetector.js의 createDuckDBQuery(탭 구분)와 동일
  conn.query(`CREATE TABLE patients AS SELECT * FROM read_csv_auto('upload.tsv', delim='\\t');`);
  const result = conn.query('SELECT * FROM patients');
  // duckdb.js refreshStoresFromDB()의 변환과 동일
  const allData = result.toArray().map(row => {
    const obj = {};
    for (const key of Object.keys(row)) {
      if (row[key] instanceof Date) obj[key] = row[key].toISOString();
      else if (typeof row[key] === 'bigint') obj[key] = row[key].toString();
      else obj[key] = row[key];
    }
    return obj;
  });
  const grouped = allData.reduce((acc, row) => { (acc[row.patient_no] ||= []).push(row); return acc; }, {});
  return { allData, grouped, schema: result.schema.fields.map(f => `${f.name}:${f.type}`) };
}
