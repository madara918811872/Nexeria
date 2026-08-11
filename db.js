// db.js — IndexedDB wrapper (V3)
const DB_NAME = 'revaultP2';
const DB_VERSION = 2;
let dbInstance = null;

export async function openDB() {
  if (dbInstance) return dbInstance;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('subjects')) {
        const s = db.createObjectStore('subjects', { keyPath: 'id', autoIncrement: true });
        s.createIndex('name', 'name');
      }
      if (!db.objectStoreNames.contains('chapters')) {
        const c = db.createObjectStore('chapters', { keyPath: 'id', autoIncrement: true });
        c.createIndex('subjectId', 'subjectId');
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const s2 = db.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
        s2.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('exams')) {
        const ex = db.createObjectStore('exams', { keyPath: 'id', autoIncrement: true });
        ex.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('quizAttempts')) {
        const qa = db.createObjectStore('quizAttempts', { keyPath: 'id', autoIncrement: true });
        qa.createIndex('chapterId', 'chapterId');
      }
      if (!db.objectStoreNames.contains('revisionCycles')) {
        const rc = db.createObjectStore('revisionCycles', { keyPath: 'id', autoIncrement: true });
        rc.createIndex('chapterId', 'chapterId');
      }
      if (!db.objectStoreNames.contains('feedback')) {
        db.createObjectStore('feedback', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = (e) => { dbInstance = e.target.result; resolve(dbInstance); };
    req.onerror = () => reject(req.error);
  });
}

function tx(storeName, mode = 'readonly') {
  return openDB().then(db => db.transaction(storeName, mode).objectStore(storeName));
}

export async function getAll(storeName) {
  const store = await tx(storeName);
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function get(storeName, key) {
  const store = await tx(storeName);
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function put(storeName, value) {
  const store = await tx(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.put(value);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function del(storeName, key) {
  const store = await tx(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function clearStore(storeName) {
  const store = await tx(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getByIndex(storeName, indexName, value) {
  const store = await tx(storeName);
  return new Promise((resolve, reject) => {
    const req = store.index(indexName).getAll(value);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Settings helpers
const DEFAULT_SETTINGS = {
  name: 'Student',
  theme: 'dark',
  dailyGoalMinutes: 60,
  currentStreak: 0,
  longestStreak: 0,
  xp: 0,
  lastQualifyingDate: null,
};

export async function getSettings() {
  const rows = await getAll('settings');
  const map = { ...DEFAULT_SETTINGS };
  rows.forEach(r => { map[r.key] = r.value; });
  return map;
}

export async function setSetting(key, value) {
  return put('settings', { key, value });
}

export async function setSettings(obj) {
  for (const [key, value] of Object.entries(obj)) {
    await put('settings', { key, value });
  }
}
