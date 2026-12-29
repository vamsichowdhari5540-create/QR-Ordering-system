import React from 'react';

const METHODS = [
  ['CASH', 'Cash'],
  ['UPI', 'UPI'],
  ['SPLIT', 'Both'],
];
const money = (n) => `₹${Number(n).toFixed(2)}`;
const toPaise = (value) => Math.round(Number(value || 0) * 100);

export const NO_CHOICE = { method: null, cash: '' };

// What a choice means for a bill: is it complete, what to call it, what to send.
export function readChoice({ method, cash }, amount) {
  if (method !== 'SPLIT') {
    return {
      ready: Boolean(method),
      text: method === 'CASH' ? 'by Cash' : 'by UPI',
      payment: { paymentMethod: method },
    };
  }
  const cashPaise = toPaise(cash);
  const upi = (toPaise(amount) - cashPaise) / 100;
  return {
    ready: cashPaise > 0 && upi > 0,
    upi,
    text: `${money(cash || 0)} cash + ${money(upi)} UPI`,
    payment: { paymentMethod: method, cashAmount: cashPaise / 100 },
  };
}

// "Paid by Cash" on one order, or its two parts.
export function paidText(order) {
  if (order.paymentMethod === 'SPLIT') {
    return `Paid ${money(order.cashPaid)} cash + ${money(order.grandTotal - order.cashPaid)} UPI`;
  }
  if (!order.paymentMethod) return 'Paid, method not recorded';
  return `Paid by ${order.paymentMethod === 'CASH' ? 'Cash' : 'UPI'}`;
}

// "Paid · Cash", "Paid · Cash + UPI" or just "Paid" for a guest's orders.
export function paidLabel(orders) {
  const used = (method) => orders.some((o) => o.paymentMethod === method || o.paymentMethod === 'SPLIT');
  const methods = [used('CASH') && 'Cash', used('UPI') && 'UPI'].filter(Boolean).join(' + ');
  return ['Paid', methods].filter(Boolean).join(' · ');
}

export default function PaymentChoice({ label, amount, choice, onChange, disabled }) {
  const { upi } = readChoice(choice, amount);
  return (
    <>
      <div className="settle-methods" role="group" aria-label={label}>
        {METHODS.map(([key, name]) => (
          <button
            key={key}
            type="button"
            className={`settle-method ${choice.method === key ? 'on' : ''}`}
            aria-pressed={choice.method === key}
            disabled={disabled}
            onClick={() => onChange({ ...choice, method: key })}
          >
            {name}
          </button>
        ))}
      </div>
      {choice.method === 'SPLIT' && (
        <div className="settle-split">
          <label className="cash-field">
            <span>Cash part</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={choice.cash}
              disabled={disabled}
              onChange={(e) => onChange({ ...choice, cash: e.target.value })}
            />
          </label>
          <div className="settle-upi">
            <span>UPI part</span>
            <strong>{upi > 0 ? money(upi) : '—'}</strong>
          </div>
        </div>
      )}
    </>
  );
}
