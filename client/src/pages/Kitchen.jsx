import React, { useCallback, useEffect, useRef, useState } from 'react';
import { APP_NAME } from '../brand.js';
import { useNavigate, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import Spinner from '../components/Spinner.jsx';
import { roleHome } from '../roleHome.js';
import { useInstallPrompt } from '../useInstallPrompt.js';
import { useBackGuard } from '../hooks/useBackGuard.js';
import { useLiveRefresh } from '../hooks/useLiveRefresh.js';

function elapsedMinutes(createdAt) {
  return Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
}

function urgency(minutes) {
  if (minutes >= 10) return 'urgent';
  if (minutes >= 5) return 'warn';
  return 'fresh';
}

function OrderTicket({ order, onReady, busy }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 15000);
    return () => clearInterval(id);
  }, []);

  const minutes = elapsedMinutes(order.createdAt);

  return (
    <div className={`kt-card ${urgency(minutes)}`}>
      <div className="kt-head">
        <span className="kt-table">{order.id}</span>
        <span className="kt-time">{minutes < 1 ? 'just now' : `${minutes} min`}</span>
      </div>

      <div className="kt-items">
        {order.items.map((item) => (
          <div className="kt-item" key={item.id}>
            <div className="kt-item-main">
              <span className="kt-qty">{item.quantity}×</span>
              <span className="kt-name">
                {item.itemName}
                {item.variantName ? ` (${item.variantName})` : ''}
              </span>
            </div>
            {item.selectedModifiers?.length > 0 && (
              <div className="kt-mods">{item.selectedModifiers.join(', ')}</div>
            )}
            {item.specialNotes && <div className="kt-note">{item.specialNotes}</div>}
          </div>
        ))}
      </div>

      <button className="kt-ready-btn" disabled={busy} onClick={() => onReady(order.id)}>
        {busy ? (
          <Spinner />
        ) : (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3 8.5L6.5 12L13 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        {busy ? 'Completing…' : 'Complete'}
      </button>
    </div>
  );
}

export default function Kitchen() {
  const navigate = useNavigate();
  const location = useLocation();
  const [token] = useState(() => localStorage.getItem('fp_admin_token'));
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const { canInstall, promptInstall } = useInstallPrompt();

  // Reached via the owner's "Kitchen display" link — a back target already
  // exists (the dashboard that linked here), so back should navigate there
  // normally, not treat this screen as the app's root.
  const isLinkedFromDashboard = location.state?.fromAdmin === true;
  const noOverlayRef = useRef(false);
  const { showExitWarning } = useBackGuard({
    isOverlayOpenRef: noOverlayRef,
    closeOverlay: () => {},
    enableExitGuard: !isLinkedFromDashboard,
  });

  const load = useCallback(async () => {
    try {
      const { orders } = await api.kitchenQueue(token);
      setOrders(orders);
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
    if (role === 'SERVER') {
      navigate(roleHome(role), { replace: true });
      return;
    }
  }, [token, navigate]);

  const role = localStorage.getItem('fp_admin_role');
  useLiveRefresh({ token, load, enabled: Boolean(token) && (role !== 'SERVER'), pollMs: 4000 });

  // The effect above is already navigating to the staff login; render nothing
  // rather than flashing an empty kitchen queue on the way out.
  if (!token) return null;

  function logout() {
    localStorage.removeItem('fp_admin_token');
    localStorage.removeItem('fp_admin_role');
    navigate('/admin');
  }

  async function markReady(orderId) {
    setBusyId(orderId);
    try {
      await api.markOrderReady(token, orderId);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="kt-shell">
      <div className="kt-header">
        <div className="kt-brand">{APP_NAME} — Kitchen</div>
        <div className="kt-header-right">
          <div className="kt-count">
            {orders ? `${orders.length} order${orders.length === 1 ? '' : 's'} to prepare` : ''}
          </div>
          {canInstall && (
            <button className="kt-signout" onClick={promptInstall}>
              Install app
            </button>
          )}
          <button className="kt-signout" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>

      {error && <div className="error-banner" style={{ margin: '0 1.5rem 1rem' }}>{error}</div>}

      {orders === null ? (
        <div className="kt-empty">
          <Spinner dark />
        </div>
      ) : orders.length === 0 ? (
        <div className="kt-empty">
          <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ display: 'block', margin: '0 auto 1rem' }}>
            <circle cx="20" cy="20" r="18" stroke="#3f6b4a" strokeWidth="2" opacity="0.5" />
            <path d="M12 20.5L17 25.5L28 14.5" stroke="#3f6b4a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Kitchen's clear — no orders waiting.
        </div>
      ) : (
        <div className="kt-grid">
          {orders.map((order) => (
            <OrderTicket key={order.id} order={order} onReady={markReady} busy={busyId === order.id} />
          ))}
        </div>
      )}

      {showExitWarning && <div className="exit-toast">Press back again to exit</div>}
    </div>
  );
}
