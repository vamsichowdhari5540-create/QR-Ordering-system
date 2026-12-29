import React, { useState } from 'react';
import PaymentChoice, { NO_CHOICE, readChoice } from './PaymentChoice.jsx';

const money = (n) => `₹${Number(n).toFixed(2)}`;

// Two steps on purpose: settling clears the table, so one stray tap shouldn't do
// it or record the wrong method.
export default function SettleBill({ guest, amount, ready, busy, onSettle }) {
  const [choice, setChoice] = useState(NO_CHOICE);

  if (!ready) {
    return (
      <button className="ledger-settle-btn" disabled>
        Still being served
      </button>
    );
  }
  const { ready: chosen, text, payment } = readChoice(choice, amount);
  function label() {
    if (busy) return 'Settling…';
    if (!choice.method) return `Choose how ${guest} paid`;
    if (!chosen) return `Enter the cash part, less than ${money(amount)}`;
    return choice.method === 'SPLIT' ? `Received ${text} — settle` : `Received ${money(amount)} ${text} — settle`;
  }
  return (
    <div className="settle">
      <PaymentChoice
        label={`How ${guest} paid`}
        amount={amount}
        choice={choice}
        onChange={setChoice}
        disabled={busy}
      />
      <button
        className="ledger-settle-btn"
        disabled={busy || !chosen}
        onClick={() => onSettle({ ...payment, amount: Math.round(amount * 100) / 100 })}
      >
        {label()}
      </button>
    </div>
  );
}
