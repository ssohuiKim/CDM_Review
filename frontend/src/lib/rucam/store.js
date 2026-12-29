// RUCAM 평가는 이 브라우저의 IndexedDB에만 저장한다 (서버로 보내지 않는다).
// 환자 한 명 x 버전 하나가 레코드 하나다. 확정과 수정은 history에 덧붙여 이전 값이 남는다.
const DB_NAME = 'dili_assist_rucam';
const STORE = 'assessments';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const assessmentKey = (studyId, versionId) => `${studyId}|${versionId}`;
export const loadAssessment = (studyId, versionId) => run('readonly', (s) => s.get(assessmentKey(studyId, versionId)));
export const saveAssessment = (record) => run('readwrite', (s) => s.put(record));
export const listAssessments = () => run('readonly', (s) => s.getAll());
