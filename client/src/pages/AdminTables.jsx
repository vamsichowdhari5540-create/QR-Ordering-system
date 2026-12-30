import React, { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '../api.js';
import { APP_NAME } from '../brand.js';
import Spinner from '../components/Spinner.jsx';
import { roleHome } from '../roleHome.js';

// The picture is made here, from this site's own address, so it always opens
// the menu guests use.
async function withPicture(QRCode, table) {
  const url = `${window.location.origin}/t/${table.code}`;
  return { ...table, picture: await QRCode.toDataURL(url, { width: 600, margin: 2 }) };
}

function TableCard({ table, restaurantName, hidden, onPrint, onRemove }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    await onRemove(table.id);
    setBusy(false);
    setAsking(false);
  }

  return (
    <div className={`qr-card${hidden ? ' print-hidden' : ''}`}>
      <div className="qr-restaurant">{restaurantName}</div>
      <img src={table.picture} alt={`QR code for table ${table.id}`} />
      <h2>Table {table.id}</h2>
      <p className="qr-hint">Scan to see the menu and order</p>
      {restaurantName !== APP_NAME && <p className="qr-hint">Powered by {APP_NAME}</p>}
      {asking ? (
        <div className="qr-ask">
          <p>Its QR code will stop working for good. Past sales stay in the day book.</p>
          <div className="qr-actions">
            <button className="chip-btn" disabled={busy} onClick={() => setAsking(false)}>Go back</button>
            <button className="chip-btn strong" disabled={busy} onClick={remove}>
              {busy ? 'Removing…' : 'Yes, remove'}
            </button>
          </div>
        </div>
      ) : (
        <div className="qr-actions">
          <button className="chip-btn" onClick={() => onPrint(table.id)}>Print</button>
          <button className="chip-btn" onClick={() => setAsking(true)}>Remove</button>
        </div>
      )}
    </div>
  );
}

export default function AdminTables() {
  const navigate = useNavigate();
  const [token] = useState(() => localStorage.getItem('fp_admin_token'));
  const [data, setData] = useState(null);
  const [number, setNumber] = useState('');
  const [adding, setAdding] = useState(false);
  const [only, setOnly] = useState(null); // the one table to print, or null for all
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const failed = useCallback(
    (e) => {
      setError(e.message);
      if (/unauthorized|invalid/i.test(e.message)) {
        localStorage.removeItem('fp_admin_token');
        navigate('/admin');
      }
    },
    [navigate]
  );

  const load = useCallback(async () => {
    const [{ restaurantName, tables }, { default: QRCode }] = await Promise.all([
      api.getTables(token),
      import('qrcode'),
    ]);
    setData({ restaurantName, tables: await Promise.all(tables.map((t) => withPicture(QRCode, t))) });
    setNumber(String(Math.max(0, ...tables.map((t) => t.id)) + 1));
  }, [token]);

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
    load().catch(failed);
  }, [token, load, failed, navigate]);

  async function change(action, message) {
    setError('');
    setDone('');
    try {
      await action();
      await load();
      setDone(message);
    } catch (e) {
      failed(e);
    }
  }

  async function add(e) {
    e.preventDefault();
    if (adding) return;
    setAdding(true);
    await change(
      () => api.addTable(token, Number(number)),
      `Table ${Number(number)} is ready. Print its QR code and put it on the table.`
    );
    setAdding(false);
  }

  function print(id = null) {
    flushSync(() => setOnly(id));
    window.print();
    setOnly(null);
  }

  if (!data) {
    return (
      <div className="admin-shell center-note">
        {error || (
          <>
            <Spinner />
            Loading tables…
          </>
        )}
      </div>
    );
  }

  return (
    <div className="admin-shell wide">
      <div className="admin-topbar no-print">
        <div className="admin-brand-group">
          <h1>Tables</h1>
        </div>
        <div className="admin-topbar-right">
          <button className="topbar-link" onClick={() => print()} disabled={data.tables.length === 0}>
            Print all QR codes
          </button>
          <Link to="/admin/dashboard" className="topbar-link">
            Dashboard
          </Link>
        </div>
      </div>

      <form className="table-add no-print" onSubmit={add}>
        <label className="cash-field">
          <span>New table number</span>
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max="999"
            step="1"
            required
            value={number}
            onChange={(e) => setNumber(e.target.value)}
          />
        </label>
        <button className="ledger-settle-btn" disabled={adding || !number}>
          {adding ? 'Adding…' : 'Add table'}
        </button>
      </form>

      <div className="no-print" role="status">{done && <div className="staff-done">{done}</div>}</div>
      <div className="no-print" role="alert">{error && <div className="error-banner">{error}</div>}</div>

      {data.tables.length === 0 && <div className="empty-note">No tables yet. Add the first one above.</div>}
      <div className="qr-grid">
        {data.tables.map((table) => (
          <TableCard
            key={table.id}
            table={table}
            restaurantName={data.restaurantName}
            hidden={only !== null && only !== table.id}
            onPrint={print}
            onRemove={(id) => change(() => api.removeTable(token, id), `Table ${id} is removed.`)}
          />
        ))}
      </div>
    </div>
  );
}
