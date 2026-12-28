// Local persistence for imported media: IndexedDB with an in-memory fallback.
// Records stay on this device; nothing here talks to a server.

const DB_NAME = "meta-gallery-easier";
const DB_VERSION = 1;
const STORE_NAME = "media";

export function isIndexedDbAvailable() {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

/** In-memory adapter used when IndexedDB is blocked (private mode, old browser). */
export function createMemoryStorage() {
  const entries = new Map();
  return {
    persistent: false,
    fallbackReason: "IndexedDB is not available in this browser context.",
    async loadAll() {
      return [...entries.values()];
    },
    async put(entry) {
      entries.set(entry.id, entry);
    },
    async remove(id) {
      entries.delete(id);
    },
    async clear() {
      entries.clear();
    }
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error("IndexedDB is not available."));
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local storage."));
    request.onblocked = () => reject(new Error("Local storage is blocked by another tab."));
  });
}

function runTransaction(db, mode, action) {
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction(STORE_NAME, mode);
    } catch (error) {
      reject(error);
      return;
    }
    const store = transaction.objectStore(STORE_NAME);
    let result;
    try {
      action(store, (value) => { result = value; });
    } catch (error) {
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error("Local storage transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Local storage transaction was aborted."));
  });
}

export function createIndexedDbStorage(db) {
  return {
    persistent: true,
    async loadAll() {
      const values = await runTransaction(db, "readonly", (store, setResult) => {
        const request = store.getAll();
        request.onsuccess = () => setResult(request.result || []);
      });
      return Array.isArray(values) ? values : [];
    },
    async put(entry) {
      await runTransaction(db, "readwrite", (store) => {
        store.put(entry);
      });
    },
    async remove(id) {
      await runTransaction(db, "readwrite", (store) => {
        store.delete(id);
      });
    },
    async clear() {
      await runTransaction(db, "readwrite", (store) => {
        store.clear();
      });
    }
  };
}

/** Opens IndexedDB or quietly falls back to session-only memory storage. */
export async function createStorage() {
  try {
    const db = await openDatabase();
    return createIndexedDbStorage(db);
  } catch (error) {
    const memory = createMemoryStorage();
    memory.fallbackReason = error?.message || memory.fallbackReason;
    return memory;
  }
}
