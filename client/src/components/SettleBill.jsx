import React, { useState } from 'react';

const METHODS = [
  ['CASH', 'Cash'],
  ['UPI', 'UPI'],
];

export const methodLabel = (method) => METHODS.find(([key]) => key === method)?.[1] || null;

// Two steps on purpose: settling clears the table, so one stray tap shouldn't do
// it or record the wrong method.
export default function SettleBill({ guest, amount, ready, busy, onSettle }) {
  const [method, setMethod] = useState(null);

  if (!ready) {
    return (
      <button className="ledger-settle-btn" disabled>
        Still being served
      </button>
    );
  }
  return (
    <div className="settle">
      <div className="settle-methods" role="group" aria-label={`How ${guest} paid`}>
        {METHODS.map(([key, label]) => (
          <button
            key={key}
            className={`settle-method ${method === key ? 'on' : ''}`}
            aria-pressed={method === key}
            disabled={busy}
            onClick={() => setMethod(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <button className="ledger-settle-btn" disabled={busy || !method} onClick={() => onSettle(method)}>
        {busy
          ? 'Settling…'
          : method
          ? `Received ${amount} by ${methodLabel(method)} — settle`
          : `Choose how ${guest} paid`}
      </button>
    </div>
  );
}
