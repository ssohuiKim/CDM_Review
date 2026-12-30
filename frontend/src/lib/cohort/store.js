// 환자 자료는 이 브라우저의 IndexedDB에만 보관한다. 서버로 보내지 않는다.
// 업로드한 xlsx -> master.js가 환자 객체로 변환 -> 여기에 저장 -> /patients 화면이 읽어서 그린다.
import { writable } from 'svelte/store';

// 기존 CDM 업로드가 쓰는 IndexedDB($lib/indexedDB.js)와는 분리한다. 그쪽은 파일 선택창만 열어도 저장소 전체를 비운다.
const DB_NAME = 'dili_assist_cohort';
const STORE = 'cohort';
const KEY = 'master_v1';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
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

const loadFromIndexedDB = () => withStore('readonly', (s) => s.get(KEY));
const saveToIndexedDB = (value) => withStore('readwrite', (s) => s.put(value, KEY));
const deleteFromIndexedDB = () => withStore('readwrite', (s) => s.delete(KEY));

/** status: 'idle'(아직 안 읽음) | 'ready'(자료 있음) | 'empty'(자료 없음) */
export const cohort = writable({ status: 'idle', patients: [], source: '', loadedAt: null });

export async function loadCohort() {
  try {
    const rec = await loadFromIndexedDB();
    if (rec && rec.patients?.length) {
      cohort.set({ status: 'ready', patients: rec.patients, source: rec.source ?? '', loadedAt: rec.loadedAt ?? null });
      return;
    }
  } catch (e) {
    console.error('저장된 환자 자료를 읽지 못했습니다:', e);
  }
  cohort.set({ status: 'empty', patients: [], source: '', loadedAt: null });
}

export async function saveCohort(patients, source) {
  const loadedAt = new Date().toISOString();
  await saveToIndexedDB({ patients, source, loadedAt });
  cohort.set({ status: 'ready', patients, source, loadedAt });
}

export async function clearCohort() {
  await deleteFromIndexedDB();
  cohort.set({ status: 'empty', patients: [], source: '', loadedAt: null });
}
