import React, { useState } from 'react';
import { api } from '../api.js';

const day = (ts) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

// For a guest who asks the restaurant to forget them.
export default function GuestPrivacy({ token }) {
  const [mobile, setMobile] = useState('');
  const [guests, setGuests] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      await action();
    } catch (e) {
      setResult({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }
  const find = (e) => {
    e.preventDefault();
    run(async () => {
      const found = (await api.findGuest(token, mobile)).guests;
      setGuests(found);
      if (found.length === 0) setResult({ ok: true, text: 'No guest has that number. Nothing is stored.' });
    });
  };
  const remove = () =>
    run(async () => {
      await api.removeGuest(token, mobile);
      setGuests(null);
      setMobile('');
      setResult({ ok: true, text: 'Removed. Their past bills now say “Guest”.' });
    });

  return (
    <div className="hist-section">
      <div className="hist-section-title">Guest privacy</div>
      <p className="alert-check-note">
        Names and phone numbers are removed by themselves 90 days after a guest’s last visit. If someone
        asks you to remove theirs sooner, find them here.
      </p>
      <form className="guest-find" onSubmit={find}>
        <input
          type="tel"
          aria-label="Guest’s phone number"
          placeholder="Phone number"
          autoComplete="off"
          value={mobile}
          onChange={(e) => {
            setMobile(e.target.value);
            setGuests(null);
            setResult(null);
          }}
        />
        <button className="chip-btn" disabled={busy || !mobile.trim()}>
          {busy && !guests ? 'Looking…' : 'Find'}
        </button>
      </form>
      {guests?.length > 0 && (
        <div className="staff-row-panel">
          {guests.map((g) => (
            <p key={g.lastVisit}>
              <strong>{g.name}</strong> · {g.orders} order{g.orders === 1 ? '' : 's'} · last visit {day(g.lastVisit)}
            </p>
          ))}
          <p>This can’t be undone. Sales and bill amounts stay the same.</p>
          <div className="cash-actions">
            <button className="chip-btn" disabled={busy} onClick={() => setGuests(null)}>Go back</button>
            <button className="chip-btn strong" disabled={busy} onClick={remove}>
              {busy ? 'Removing…' : 'Remove name and number'}
            </button>
          </div>
        </div>
      )}
      <p className={`alert-check-result${result && !result.ok ? ' failed' : ''}`} role="status">
        {result?.text}
      </p>
    </div>
  );
}
