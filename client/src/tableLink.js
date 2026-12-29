// Remembers which table's code was scanned, so the order page can link back to
// the menu. The server never sends the code; only a scan provides it.
const KEY = 'fp_table_code';

export function rememberTable(code) {
  try {
    localStorage.setItem(KEY, code);
  } catch {
    // Private browsing can refuse storage — the guest just scans again.
  }
}

export function menuLink() {
  try {
    const code = localStorage.getItem(KEY);
    return code ? `/t/${encodeURIComponent(code)}` : null;
  } catch {
    return null;
  }
}
