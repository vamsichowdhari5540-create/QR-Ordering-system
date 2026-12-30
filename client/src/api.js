// Set VITE_API_URL in production (Vercel/Netlify env var) to point at the
// deployed API — falls back to the local dev server otherwise.
export const BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000';

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getCustomerMenu: () => request('/api/menu/full'),
  createOrder: (body) => request('/api/orders', { method: 'POST', body: JSON.stringify(body) }),
  // Public order-status page — the token proves this browser placed the
  // order, since order ids are sequential and guessable on their own.
  getOrder: (orderId, token) => request(`/api/orders/${orderId}?token=${encodeURIComponent(token)}`),
  // Staff ledger views — proven by the admin JWT instead, not the token above.
  getOrderDetail: (token, orderId) =>
    request(`/api/admin/orders/${orderId}`, { headers: authHeader(token) }),
  getSession: (token, sessionId) =>
    request(`/api/admin/sessions/${sessionId}`, { headers: authHeader(token) }),
  getTable: (code) => request(`/api/tables/${encodeURIComponent(code)}`),
  callServer: (code) =>
    request(`/api/tables/${encodeURIComponent(code)}/call-server`, { method: 'POST' }),

  adminLogin: (email, password) =>
    request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  // During a release this page can briefly be newer than the server, which then
  // sends only how many tables there are.
  adminDashboard: async (token) => {
    const data = await request('/api/admin/dashboard', { headers: authHeader(token) });
    return { ...data, tables: data.tables || Array.from({ length: data.totalTables }, (_, i) => i + 1) };
  },
  printKot: (token, orderId) =>
    request(`/api/admin/print/kot/${orderId}`, { method: 'POST', headers: authHeader(token) }),
  printReceipt: (token, orderId) =>
    request(`/api/admin/print/receipt/${orderId}`, { method: 'POST', headers: authHeader(token) }),
  completeOrder: (token, orderId) =>
    request(`/api/admin/orders/${orderId}/complete`, { method: 'POST', headers: authHeader(token) }),
  cancelOrder: (token, orderId, reason) =>
    request(`/api/admin/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify({ reason }),
    }),
  pendingPrintJobs: (token) => request('/api/admin/print-jobs/pending', { headers: authHeader(token) }),
  correctPaymentMethod: (token, orderId, payment) =>
    request(`/api/admin/orders/${orderId}/payment-method`, {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify(payment),
    }),
  recordCashCount: (token, body) =>
    request('/api/admin/cash-counts', {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify(body),
    }),
  sendTestAlert: (token) =>
    request('/api/admin/alerts/test', { method: 'POST', headers: authHeader(token) }),
  getTables: (token) => request('/api/admin/tables', { headers: authHeader(token) }),
  addTable: (token, number) =>
    request('/api/admin/tables', { method: 'POST', headers: authHeader(token), body: JSON.stringify({ number }) }),
  removeTable: (token, number) =>
    request(`/api/admin/tables/${number}/remove`, { method: 'POST', headers: authHeader(token) }),
  findGuest: (token, mobile) =>
    request('/api/admin/guests/find', { method: 'POST', headers: authHeader(token), body: JSON.stringify({ mobile }) }),
  removeGuest: (token, mobile) =>
    request('/api/admin/guests/remove', { method: 'POST', headers: authHeader(token), body: JSON.stringify({ mobile }) }),
  getStaff: (token) => request('/api/admin/staff', { headers: authHeader(token) }),
  addStaff: (token, body) =>
    request('/api/admin/staff', { method: 'POST', headers: authHeader(token), body: JSON.stringify(body) }),
  resetStaffPassword: (token, id, password) =>
    request(`/api/admin/staff/${id}/password`, {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify({ password }),
    }),
  setStaffActive: (token, id, active) =>
    request(`/api/admin/staff/${id}/active`, {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify({ active }),
    }),
  settleGuest: (token, sessionId, customerId, payment) =>
    request(`/api/admin/sessions/${sessionId}/settle-guest`, {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify({ customerId, ...payment }),
    }),
  acknowledgeCall: (token, sessionId) =>
    request(`/api/admin/sessions/${sessionId}/acknowledge-call`, {
      method: 'POST',
      headers: authHeader(token),
    }),
  completePrintJob: (token, id, status) =>
    request(`/api/admin/print-jobs/${id}/complete`, {
      method: 'POST',
      headers: authHeader(token),
      body: JSON.stringify({ status }),
    }),
  kitchenQueue: (token) => request('/api/admin/kitchen/orders', { headers: authHeader(token) }),
  markOrderReady: (token, orderId) =>
    request(`/api/admin/kitchen/orders/${orderId}/ready`, { method: 'POST', headers: authHeader(token) }),
  dayHistory: (token, date) =>
    request(`/api/admin/history${date ? `?date=${date}` : ''}`, { headers: authHeader(token) }),
  // The PDF endpoint needs the auth header, so a plain <a href> won't do — pull it
  // as a blob and hand the browser an object URL to save.
  downloadDayStatement: async (token, date) => {
    const res = await fetch(`${BASE}/api/admin/history/export?date=${date}`, {
      headers: authHeader(token),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Export failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sales-statement-${date}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  getFullMenu: (token) => request('/api/admin/menu', { headers: authHeader(token) }),
  setItemAvailability: (token, itemId, available) =>
    request(`/api/admin/items/${itemId}/availability`, {
      method: 'PUT',
      headers: authHeader(token),
      body: JSON.stringify({ available }),
    }),
};

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}
