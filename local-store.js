const storageName = 'essay-manager-local-v1';
let opening;

function database() {
  opening ||= new Promise((resolve,reject) => {
    const request = indexedDB.open(storageName,1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('citations',{keyPath:'id'});
      db.createObjectStore('pdfs',{keyPath:'id'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close another Essay Manager tab and reload to open your library.'));
  }).catch(error => { opening = null; throw error; });
  return opening;
}

export async function all(store) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const req = db.transaction(store,'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function save(store, record) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const transaction = db.transaction(store,'readwrite');
    transaction.objectStore(store).put(record);
    transaction.oncomplete = () => resolve(record);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('The local save did not complete.'));
  });
}
