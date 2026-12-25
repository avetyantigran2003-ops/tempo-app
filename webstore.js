// The Home Screen version keeps the same small files as the iPhone app, in the browser's own database.
let open;
const db = () => open ??= new Promise((ok, no) => {
  const r = indexedDB.open('tempo', 1); r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => { r.result.onclose = () => { open = null; }; ok(r.result); }; r.onerror = () => { open = null; no(r.error); };
});
const run = async (mode, fn) => { const t = (await db()).transaction('files', mode), q = fn(t.objectStore('files')); return new Promise((ok, no) => { t.oncomplete = () => ok(q.result); t.onabort = t.onerror = () => no(t.error); }); };
let ready = null; // a file that iPhone wanted a second tap for
const commands = {
  get: ({ key }) => run('readonly', (s) => s.get(key)).then((v) => v ?? null),
  set: ({ key, value }) => run('readwrite', (s) => s.put(value, key)).then(() => true, () => false),
  del: ({ key }) => run('readwrite', (s) => s.delete(key)).then(() => true),
  list: ({ prefix }) => run('readonly', (s) => prefix ? s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')) : s.getAllKeys()),
  share: async ({ name, text, blob, type = 'application/json' }) => {
    const file = ready?.name === name ? ready : new File([blob ?? text], name, { type: blob?.type || type }); ready = null;
    if (!navigator.canShare?.({ files: [file] })) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true; }
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === 'NotAllowedError') { ready = file; throw new Error('The file is ready. Tap once more to send it.'); } return false; }
  },
};
export const webCall = (cmd, args) => commands[cmd] ? commands[cmd](args) : Promise.resolve(true);
