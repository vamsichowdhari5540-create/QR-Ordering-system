import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import Spinner from '../components/Spinner.jsx';
import SettleBill, { methodLabel } from '../components/SettleBill.jsx';
import CancelReason from '../components/CancelReason.jsx';
import { roleHome } from '../roleHome.js';
import { useInstallPrompt } from '../useInstallPrompt.js';
import { useBackGuard } from '../hooks/useBackGuard.js';

function money(n) {
  return `₹${Number(n).toFixed(2)}`;
}

function elapsed(since) {
  const mins = Math.floor((Date.now() - new Date(since).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

// On the floor, "ready" outranks "preparing" — that's the table you walk to next.
function tableBadge(orders) {
  // A session can exist with zero orders — a guest tapped "Call server"
  // before ordering anything, which lazily opens the table the same way a
  // first order would.
  if (orders.length === 0) return { label: 'Needs attention', tone: 'calling' };
  if (orders.some((o) => o.status === 'READY')) return { label: 'Ready to serve', tone: 'ready' };
  if (orders.some((o) => o.status === 'CONFIRMED')) return { label: 'In kitchen', tone: 'preparing' };
  return { label: 'All served', tone: 'awaiting' };
}

function TableCard({ session, orders, onOpen }) {
  const badge = tableBadge(orders);
  const readyCount = orders.filter((o) => o.status === 'READY').length;
  const guest = orders[orders.length - 1]?.customerName;
  const calling = !!session.callRequestedAt;

  return (
    <button
      className={`tcard ${badge.tone === 'ready' ? 'calls' : ''} ${calling ? 'calling' : ''}`}
      onClick={() => onOpen(session)}
    >
      {calling && <span className="tcard-call-dot">🔔 Calling</span>}
      <div className="tcard-head">
        <span className="tcard-num">Table {session.tableId}</span>
        <span className={`tcard-badge ${badge.tone}`}>{badge.label}</span>
      </div>
      <div className="tcard-guest">{guest || 'Nothing pending'}</div>
      <div className="tcard-meta">
        <span className="tcard-time">{elapsed(session.openedAt)}</span>
        <span className="tcard-count">
          {readyCount > 0
            ? `${readyCount} to pick up`
            : `${orders.length} order${orders.length === 1 ? '' : 's'}`}
        </span>
      </div>
    </button>
  );
}

function FreeTableCard({ tableId }) {
  return (
    <div className="tcard free">
      <div className="tcard-head">
        <span className="tcard-num">Table {tableId}</span>
        <span className="tcard-badge free">Free</span>
      </div>
      <div className="tcard-guest">Waiting for a scan</div>
    </div>
  );
}

const STATUS_TAG = {
  CONFIRMED: 'In kitchen',
  READY: 'Ready at pass',
  COMPLETED: 'Served',
};

// "Paid · Cash", or both when a guest paid for two rounds differently.
function paidLabel(orders) {
  const methods = [...new Set(orders.map((o) => methodLabel(o.paymentMethod)).filter(Boolean))];
  return ['Paid', methods.join(' + ')].filter(Boolean).join(' · ');
}

function ServePanel({ session, token, onClose, onChanged }) {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(null);
  // session is captured once at open time, so this local flag is what
  // actually hides the banner the moment staff acknowledges — the next poll
  // (up to 5s later) will confirm it server-side.
  const [callAcked, setCallAcked] = useState(false);

  async function acknowledgeCall() {
    setBusy('ack-call');
    try {
      await api.acknowledgeCall(token, session.id);
      setCallAcked(true);
      onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  const load = useCallback(async () => {
    try {
      const { orders: sessionOrders } = await api.getSession(token, session.id);
      const full = await Promise.all(sessionOrders.map((o) => api.getOrderDetail(token, o.id)));
      setOrders(full.map((r) => r.order));
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, [session.id, token]);

  useEffect(() => {
    load();
  }, [load]);

  async function act(key, fn) {
    setBusy(key);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
      setConfirmCancel(null);
    }
  }

  async function settleGuest(customerId, paymentMethod) {
    setBusy(`settle-${customerId}`);
    try {
      const { tableClosed } = await api.settleGuest(token, session.id, customerId, paymentMethod);
      onChanged();
      if (tableClosed) {
        onClose();
      } else {
        await load();
        setBusy(null);
      }
    } catch (e) {
      setError(e.message);
      setBusy(null);
    }
  }

  // Cancelled orders are off the bill entirely — the session total already excludes them.
  const live = orders?.filter((o) => o.status !== 'CANCELLED') || [];
  const totals = live.reduce(
    (acc, o) => ({
      subtotal: acc.subtotal + Number(o.subtotal),
      tax: acc.tax + Number(o.taxTotal),
    }),
    { subtotal: 0, tax: 0 }
  );

  // Group by customer record, not the typed name — two guests can type the same
  // name, and a repeat order under a slightly different spelling must still land
  // on the same running bill as their earlier round. First-appearance order, so
  // the panel doesn't reshuffle as it reloads.
  const guestGroups = [];
  const byCustomer = new Map();
  for (const order of live) {
    if (!byCustomer.has(order.customerId)) {
      const group = { customerId: order.customerId, customerName: order.customerName, orders: [] };
      byCustomer.set(order.customerId, group);
      guestGroups.push(group);
    }
    byCustomer.get(order.customerId).orders.push(order);
  }
  for (const group of guestGroups) {
    group.grandTotal = group.orders.reduce((s, o) => s + Number(o.grandTotal), 0);
    group.due = group.orders.reduce((s, o) => s + (o.paidAt ? 0 : Number(o.grandTotal)), 0);
    group.allServed = group.orders.every((o) => o.status === 'COMPLETED');
    group.allPaid = group.orders.every((o) => o.paidAt);
  }

  return (
    <div className="ledger-overlay" onClick={onClose}>
      <div className="ledger-panel" onClick={(e) => e.stopPropagation()}>
        <div className="ledger-head">
          <div>
            <h2>Table {session.tableId}</h2>
            <p className="ledger-sub">Open since {elapsed(session.openedAt)}</p>
          </div>
          <button className="ledger-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        {session.callRequestedAt && !callAcked && (
          <div className="ledger-call-banner">
            <span>🔔 This table asked for the server</span>
            <button disabled={busy === 'ack-call'} onClick={acknowledgeCall}>
              {busy === 'ack-call' ? 'Acknowledging…' : 'Acknowledge'}
            </button>
          </div>
        )}

        {error && <div className="error-banner">{error}</div>}
        {!orders && !error && (
          <div className="empty-note" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Spinner />
            Loading table…
          </div>
        )}

        {orders && live.length === 0 && (
          <div className="empty-note">
            {orders.length === 0
              ? 'No orders yet — the guest may have just called for the server.'
              : 'Nothing on this table — every order was cancelled.'}
          </div>
        )}

        {guestGroups.map((group) => (
          <div className="ledger-guest-block" key={group.customerId}>
            <div className="ledger-section-title guest">
              <span>{group.customerName}</span>
              {group.allPaid && <span className="ledger-guest-paid">{paidLabel(group.orders)}</span>}
            </div>

            {group.orders.map((order) => (
              <div
                className={`srv-order ${order.status === 'READY' ? 'ready' : ''} ${
                  order.status === 'COMPLETED' ? 'done' : ''
                }`}
                key={order.id}
              >
                <div className="srv-order-head">
                  <span className="srv-order-guest">{order.id}</span>
                  <span
                    className={`srv-order-status ${order.status === 'READY' ? 'ready' : ''} ${
                      order.status === 'COMPLETED' ? 'done' : ''
                    }`}
                  >
                    {STATUS_TAG[order.status] || order.status}
                  </span>
                </div>

                <div className="srv-items">
                  {order.items.map((item) => (
                    <div className="srv-item" key={item.id}>
                      <span className="srv-qty">{item.quantity}×</span>
                      <div>
                        <div className="srv-name">
                          {item.itemName}
                          {item.variantName ? ` (${item.variantName})` : ''}
                        </div>
                        {item.selectedModifiers?.length > 0 && (
                          <div className="srv-sub">{item.selectedModifiers.join(', ')}</div>
                        )}
                        {item.specialNotes && <div className="srv-note">{item.specialNotes}</div>}
                      </div>
                    </div>
                  ))}
                </div>

                {order.status !== 'COMPLETED' && confirmCancel === order.id && (
                  <CancelReason
                    busy={busy === `cancel-${order.id}`}
                    onBack={() => setConfirmCancel(null)}
                    onCancel={(reason) =>
                      act(`cancel-${order.id}`, () => api.cancelOrder(token, order.id, reason))
                    }
                  />
                )}
                {order.status !== 'COMPLETED' && confirmCancel !== order.id && (
                  <div className="srv-actions">
                    <button
                      className="srv-serve-btn"
                      disabled={busy === `serve-${order.id}` || order.status !== 'READY'}
                      onClick={() => act(`serve-${order.id}`, () => api.completeOrder(token, order.id))}
                    >
                      {busy === `serve-${order.id}`
                        ? 'Marking served…'
                        : order.status === 'READY'
                        ? 'Mark served'
                        : 'Waiting on kitchen'}
                    </button>

                    <button className="srv-cancel-btn" onClick={() => setConfirmCancel(order.id)}>
                      Cancel order
                    </button>
                  </div>
                )}
              </div>
            ))}

            <div className="ledger-totals guest">
              <div className="ledger-total-row grand">
                <span>{group.customerName}'s total</span>
                <span>{money(group.grandTotal)}</span>
              </div>
              {!group.allPaid && group.due !== group.grandTotal && (
                <div className="ledger-total-row">
                  <span>Already paid {money(group.grandTotal - group.due)} · still to pay</span>
                  <span>{money(group.due)}</span>
                </div>
              )}
            </div>

            {!group.allPaid && (
              <SettleBill
                guest={group.customerName}
                amount={money(group.due)}
                ready={group.allServed}
                busy={busy === `settle-${group.customerId}`}
                onSettle={(method) => settleGuest(group.customerId, method)}
              />
            )}
          </div>
        ))}

        {orders && guestGroups.length > 1 && (
          <div className="ledger-totals">
            <div className="ledger-total-row grand">
              <span>Table total (all guests)</span>
              <span>{money(totals.subtotal + totals.tax)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ServerDashboard() {
  const navigate = useNavigate();
  const [token] = useState(() => localStorage.getItem('fp_admin_token'));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [openSession, setOpenSession] = useState(null);
  const { canInstall, promptInstall } = useInstallPrompt();

  const openSessionRef = useRef(null);
  openSessionRef.current = openSession;
  const { showExitWarning } = useBackGuard({
    isOverlayOpenRef: openSessionRef,
    closeOverlay: () => setOpenSession(null),
  });

  const load = useCallback(async () => {
    try {
      const dash = await api.adminDashboard(token);
      setData(dash);
      setError('');
    } catch (e) {
      setError(e.message);
      if (/unauthorized|invalid/i.test(e.message)) {
        localStorage.removeItem('fp_admin_token');
        localStorage.removeItem('fp_admin_role');
        navigate('/admin');
      }
    }
  }, [token, navigate]);

  useEffect(() => {
    if (!token) {
      navigate('/admin');
      return;
    }
    const role = localStorage.getItem('fp_admin_role');
    if (role === 'KITCHEN') {
      navigate(roleHome(role), { replace: true });
      return;
    }
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [token, load, navigate]);

  function logout() {
    localStorage.removeItem('fp_admin_token');
    localStorage.removeItem('fp_admin_role');
    navigate('/admin');
  }

  if (!data) {
    return (
      <div className="admin-shell center-note">
        {error || (
          <>
            <Spinner />
            Loading floor…
          </>
        )}
      </div>
    );
  }

  const sessionByTable = new Map(data.activeSessions.map((s) => [s.tableId, s]));
  const tableIds = Array.from({ length: data.totalTables }, (_, i) => i + 1);
  const occupiedCount = tableIds.filter((id) => sessionByTable.has(id)).length;
  const cookingCount = data.pendingOrders.filter((o) => o.status === 'CONFIRMED').length;
  const readyCount = data.pendingOrders.filter((o) => o.status === 'READY').length;
  const q = search.trim().toLowerCase();

  const tables = tableIds
    .map((tableId) => {
      const session = sessionByTable.get(tableId);
      const orders = session ? data.pendingOrders.filter((o) => o.sessionId === session.id) : [];
      return { tableId, session, orders };
    })
    .filter(({ tableId, orders }) => {
      if (!q) return true;
      if (String(tableId).includes(q)) return true;
      return orders.some((o) => o.customerName.toLowerCase().includes(q));
    });

  return (
    <div className="admin-shell wide">
      <div className="admin-topbar">
        <div className="admin-brand-group">
          <h1>Vijay's Food Politics — Floor</h1>
          <span className="live-pill">Live</span>
        </div>
        <div className="admin-topbar-right">
          <input
            className="admin-search"
            type="text"
            placeholder="Search table or guest…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {canInstall && (
            <button className="topbar-link" onClick={promptInstall}>
              Install app
            </button>
          )}
          <button className="topbar-link signout" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {tables.length === 0 && <div className="empty-note">No tables match.</div>}

      <div className="tcard-grid">
        {tables.map(({ tableId, session, orders }) =>
          session ? (
            <TableCard key={session.id} session={session} orders={orders} onOpen={setOpenSession} />
          ) : (
            <FreeTableCard key={`free-${tableId}`} tableId={tableId} />
          )
        )}
      </div>

      <div className="admin-statbar">
        <div className="statbar-item">
          <span className="statbar-label">Occupied</span>
          <span className="statbar-value">
            {occupiedCount} / {data.totalTables}
          </span>
        </div>
        <div className="statbar-item">
          <span className="statbar-label">Active KOTs</span>
          <span className="statbar-value">{cookingCount}</span>
        </div>
        <div className="statbar-item">
          <span className="statbar-label">Ready to serve</span>
          <span className="statbar-value">{readyCount}</span>
        </div>
      </div>

      {openSession && (
        <ServePanel
          session={openSession}
          token={token}
          onClose={() => setOpenSession(null)}
          onChanged={load}
        />
      )}

      {showExitWarning && <div className="exit-toast">Press back again to exit</div>}
    </div>
  );
}
