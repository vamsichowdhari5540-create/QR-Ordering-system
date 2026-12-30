import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '../api.js';
import Spinner from '../components/Spinner.jsx';
import AlertCheck from '../components/AlertCheck.jsx';
import GuestPrivacy from '../components/GuestPrivacy.jsx';
import CashCheck from '../components/CashCheck.jsx';
import PaymentChoice, { NO_CHOICE, paidText, readChoice } from '../components/PaymentChoice.jsx';
import { roleHome } from '../roleHome.js';

function money(n) {
  return `₹${Number(n).toFixed(2)}`;
}

function clock(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const ORDER_TAG = {
  CONFIRMED: 'In kitchen',
  READY: 'Ready',
  COMPLETED: 'Served',
  CANCELLED: 'Cancelled',
};

// The line under an order: who took the money or cancelled it, and how or why.
function orderNote(o) {
  if (o.status === 'CANCELLED') {
    return [o.cancelReason, o.cancelledByName && `cancelled by ${o.cancelledByName}`]
      .filter(Boolean)
      .join(' · ');
  }
  if (!o.paidAt) return 'Not paid yet';
  return [paidText(o), o.settledByName && `taken by ${o.settledByName}`, o.correctedByName && `corrected by ${o.correctedByName}`]
    .filter(Boolean)
    .join(' · ');
}

// Fixing a wrong method changes the whole bill: everything this guest paid for
// in the same settlement.
function FixMethod({ order, visit, onFix }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState(NO_CHOICE);
  const bill = visit.orders
    .filter((o) => o.paidAt === order.paidAt && o.customerId === order.customerId)
    .reduce((sum, o) => sum + Number(o.grandTotal), 0);

  function close() {
    setChoice(NO_CHOICE);
    setAsking(false);
  }
  if (!asking) {
    return (
      <button className="chip-btn" onClick={() => setAsking(true)}>
        Wrong method?
      </button>
    );
  }
  const { ready, text, payment } = readChoice(choice, bill);
  async function fix() {
    setBusy(true);
    await onFix(order.id, payment);
    setBusy(false);
    close();
  }
  return (
    <div className="hist-fix">
      <strong>How was this {money(bill)} bill really paid?</strong>
      <PaymentChoice
        label="How the bill was really paid"
        amount={bill}
        choice={choice}
        onChange={setChoice}
        disabled={busy}
      />
      <div className="cash-actions">
        <button className="chip-btn" disabled={busy} onClick={close}>
          Keep as it is
        </button>
        <button className="chip-btn done" disabled={busy || !ready} onClick={fix}>
          {ready ? `Change to ${text.replace(/^by /, '')}` : 'Choose how it was paid'}
        </button>
      </div>
    </div>
  );
}

function Visit({ visit, onFix }) {
  const [open, setOpen] = useState(false);
  const live = visit.orders.filter((o) => o.status !== 'CANCELLED');
  const settled = visit.sessionStatus === 'CLOSED';

  return (
    <div className={`hist-visit ${open ? 'open' : ''}`}>
      <button className="hist-visit-head" onClick={() => setOpen((v) => !v)}>
        <span className="hist-table">Table {visit.tableId}</span>
        <span className="hist-guest">{visit.guest}</span>
        <span className="hist-time">
          {clock(visit.openedAt)}
          {visit.closedAt ? ` – ${clock(visit.closedAt)}` : ''}
        </span>
        <span className={`hist-state ${settled ? 'settled' : 'open'}`}>
          {settled ? 'Settled' : 'Still open'}
        </span>
        <span className="hist-count">
          {live.length} order{live.length === 1 ? '' : 's'}
        </span>
        <span className="hist-amount">{money(visit.total)}</span>
      </button>

      {open && (
        <div className="hist-orders">
          {visit.orders.map((o) => (
            <div className={`hist-order ${o.status === 'CANCELLED' ? 'void' : ''}`} key={o.id}>
              <span className="hist-order-id">{o.id}</span>
              <span className="hist-order-time">{clock(o.createdAt)}</span>
              <span className="hist-order-guest">{o.customerName}</span>
              <span className={`hist-order-tag ${o.status.toLowerCase()}`}>
                {ORDER_TAG[o.status] || o.status}
              </span>
              <span className="hist-order-amount">{money(o.grandTotal)}</span>
              {orderNote(o) && (
                <span className="hist-order-note">
                  {orderNote(o)}
                  {o.paidAt && o.status !== 'CANCELLED' && <FixMethod order={o} visit={visit} onFix={onFix} />}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminHistory() {
  const navigate = useNavigate();
  const [token] = useState(() => localStorage.getItem('fp_admin_token'));
  const [date, setDate] = useState(todayStr());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    try {
      const res = await api.dayHistory(token, date);
      setData(res);
      setError('');
    } catch (e) {
      setError(e.message);
      if (/unauthorized|invalid/i.test(e.message)) {
        localStorage.removeItem('fp_admin_token');
        localStorage.removeItem('fp_admin_role');
        navigate('/admin');
      }
    }
  }, [token, date, navigate]);

  useEffect(() => {
    if (!token) {
      navigate('/admin');
      return;
    }
    const role = localStorage.getItem('fp_admin_role');
    if (role && role !== 'OWNER') {
      navigate(roleHome(role), { replace: true });
      return;
    }
    load();
  }, [token, load, navigate]);

  // Refreshes in place, so the opened table stays open.
  async function fixMethod(orderId, payment) {
    try {
      await api.correctPaymentMethod(token, orderId, payment);
      setData(await api.dayHistory(token, date));
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }

  async function saveCount(values) {
    try {
      await api.recordCashCount(token, { date, ...values });
      setData(await api.dayHistory(token, date));
      setError('');
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  async function exportPdf() {
    setExporting(true);
    try {
      await api.downloadDayStatement(token, date);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  }

  const isToday = date === todayStr();
  const summary = data?.summary;
  const pay = summary?.payments || { cash: 0, upi: 0, unrecorded: 0, received: 0, unpaid: 0 };
  const topCategory = summary?.breakdown?.byCategory?.[0];

  return (
    <div className="admin-shell wide">
      <div className="admin-topbar">
        <div className="admin-brand-group">
          <h1>Day book</h1>
          {isToday && <span className="live-pill">Today</span>}
        </div>
        <div className="admin-topbar-right">
          <input
            className="admin-search"
            type="date"
            value={date}
            max={todayStr()}
            onChange={(e) => setDate(e.target.value)}
          />
          <button className="export-btn" onClick={exportPdf} disabled={exporting || !data}>
            {exporting ? (
              <Spinner />
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 1.5v9m0 0L4.5 7M8 10.5L11.5 7M2 13.5h12"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            {exporting ? 'Preparing…' : 'Export PDF'}
          </button>
          <Link to="/admin/dashboard" className="topbar-link">
            Tables
          </Link>
          <Link to="/admin/menu" className="topbar-link">
            Today's menu
          </Link>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {!data && !error && (
        <div className="center-note">
          <Spinner />
          Loading the day…
        </div>
      )}

      {data && (
        <>
          <div className="hist-cards">
            <div className="hist-card money">
              <span className="hist-card-label">Money received</span>
              <span className="hist-card-value">{money(pay.received)}</span>
              <span className="hist-card-sub">
                Cash {money(pay.cash)} · UPI {money(pay.upi)}
                {pay.unrecorded > 0 && ` · ${money(pay.unrecorded)} method not recorded`}
              </span>
            </div>
            <div className="hist-card">
              <span className="hist-card-label">Not paid yet</span>
              <span className="hist-card-value">{money(pay.unpaid)}</span>
              <span className="hist-card-sub">from orders taken this day</span>
            </div>
            <div className="hist-card">
              <span className="hist-card-label">Total sales</span>
              <span className="hist-card-value">{money(summary.totalRevenue)}</span>
              <span className="hist-card-sub">incl. {money(summary.totalTax)} tax</span>
            </div>
            <div className="hist-card">
              <span className="hist-card-label">Orders taken</span>
              <span className="hist-card-value">{summary.totalOrders}</span>
              <span className="hist-card-sub">
                {data.cancelledCount > 0 ? `${data.cancelledCount} cancelled` : 'none cancelled'}
              </span>
            </div>
            <div className="hist-card">
              <span className="hist-card-label">Tables served</span>
              <span className="hist-card-value">{data.visits.length}</span>
              <span className="hist-card-sub">
                {data.visits.filter((v) => v.sessionStatus === 'OPEN').length} still open
              </span>
            </div>
            <div className="hist-card">
              <span className="hist-card-label">Best category</span>
              <span className="hist-card-value small">{topCategory ? topCategory.category : '—'}</span>
              <span className="hist-card-sub">
                {topCategory ? `${money(topCategory.revenue)} · ${topCategory.quantity} sold` : 'no sales yet'}
              </span>
            </div>
          </div>

          {data.cashCheck && (
            <div className="hist-section">
              <div className="hist-section-title">Cash drawer check</div>
              <CashCheck key={data.date} check={data.cashCheck} received={pay.cash} onSave={saveCount} />
            </div>
          )}

          {summary.breakdown.byCategory.length > 0 && (
            <div className="hist-section">
              <div className="hist-section-title">What sold</div>
              <div className="hist-bars">
                {summary.breakdown.byCategory.map((c) => (
                  <div className="hist-bar-row" key={c.category}>
                    <span className="hist-bar-name">{c.category}</span>
                    <div className="hist-bar-track">
                      <div
                        className="hist-bar-fill"
                        style={{
                          width: `${Math.max(
                            2,
                            (Number(c.revenue) / Number(topCategory.revenue)) * 100
                          )}%`,
                        }}
                      />
                    </div>
                    <span className="hist-bar-qty">{c.quantity}</span>
                    <span className="hist-bar-value">{money(c.revenue)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="hist-section">
            <div className="hist-section-title">
              Table history {isToday ? 'today' : `on ${date}`}
            </div>
            {data.visits.length === 0 ? (
              <div className="empty-note">No orders were taken on this day.</div>
            ) : (
              data.visits.map((v) => <Visit key={v.sessionId} visit={v} onFix={fixMethod} />)
            )}
          </div>
        </>
      )}

      <GuestPrivacy token={token} />
      <AlertCheck token={token} />
    </div>
  );
}
