// Recording-only stubs: a remembered vault file handle that serves the fictional folio.iFolio,
// a dark color-mode preference, and a virtual-time hold on key derivation so
// "Decrypting key…" stays on screen for a fixed, reproducible length.
;(() => {
  try {
    localStorage.setItem('nuxt-color-mode', 'dark')
    localStorage.setItem('ifolio-last-vault-filename', 'folio.iFolio')
    localStorage.setItem('ifolio-last-vault-opened-at', '2026-10-20T15:02:13.000Z')
  } catch {}

  const fakeHandle = {
    kind: 'file',
    name: 'folio.iFolio',
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    getFile: async () => {
      const res = await fetch('https://brag.local/folio.iFolio')
      return new File([await res.arrayBuffer()], 'folio.iFolio')
    },
    createWritable: async () => ({ write: async () => {}, close: async () => {} }),
  }
  window.showOpenFilePicker = async () => [fakeHandle]
  window.showSaveFilePicker = async () => fakeHandle

  const origGet = IDBObjectStore.prototype.get
  IDBObjectStore.prototype.get = function (key) {
    if (key === 'currentHandle') {
      const req = { result: fakeHandle, error: null, onsuccess: null, onerror: null }
      Promise.resolve().then(() => req.onsuccess && req.onsuccess({ target: req }))
      return req
    }
    return origGet.call(this, key)
  }

  const subtle = crypto.subtle
  const realDerive = subtle.deriveKey.bind(subtle)
  subtle.deriveKey = (...args) =>
    Promise.all([realDerive(...args), new Promise((r) => window.setTimeout(r, Math.max(0, (window.__deriveReleaseAt ?? 0) - performance.now())))]).then(([k]) => {
      window.__derived = true
      return k
    })
})()
