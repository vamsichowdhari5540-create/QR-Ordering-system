import React, { useState } from 'react';

const money = (n) => `₹${Number(n).toFixed(2)}`;
const toPaise = (value) => Math.round(Number(value || 0) * 100);

function result(difference) {
  if (difference === 0) return { tone: 'even', text: 'Matches exactly' };
  return difference < 0
    ? { tone: 'short', text: `Short by ${money(-difference)}` }
    : { tone: 'over', text: `Over by ${money(difference)}` };
}

function Amount({ label, value, onChange }) {
  return (
    <label className="cash-field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="0.01"
        placeholder="0.00"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

// `received` is the cash the app has recorded for the day so far.
function CountForm({ check, received, onSave, onCancel }) {
  const [opening, setOpening] = useState(String(check.suggestedOpening || ''));
  const [takenOut, setTakenOut] = useState('');
  const [notes, setNotes] = useState('');
  const [counted, setCounted] = useState('');
  const [busy, setBusy] = useState(false);

  const expected = (toPaise(opening) + toPaise(received) - toPaise(takenOut)) / 100;
  const difference = (toPaise(counted) - toPaise(expected)) / 100;
  const needsNote = toPaise(takenOut) > 0 && !notes.trim();

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const saved = await onSave({
      openingCash: Number(opening || 0),
      takenOut: Number(takenOut || 0),
      countedCash: Number(counted),
      notes: notes.trim(),
    });
    if (!saved) setBusy(false);
  }

  return (
    <form className="cash-form" onSubmit={submit}>
      <Amount label="Change in the drawer at the start" value={opening} onChange={setOpening} />
      <Amount label="Cash taken out during the day" value={takenOut} onChange={setTakenOut} />
      <label className="cash-field wide">
        <span>{toPaise(takenOut) > 0 ? 'What was it taken out for?' : 'Note (optional)'}</span>
        <input type="text" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="cash-expected">
        <span>Should be in the drawer</span>
        <strong>{money(expected)}</strong>
        <small>
          {money(opening || 0)} start + {money(received)} cash bills − {money(takenOut || 0)} taken out
        </small>
      </div>
      <Amount label="Cash you counted" value={counted} onChange={setCounted} />
      {counted !== '' && (
        <div className={`cash-result ${result(difference).tone}`}>{result(difference).text}</div>
      )}
      <div className="cash-actions">
        {onCancel && (
          <button type="button" className="srv-cancel-btn" disabled={busy} onClick={onCancel}>
            Go back
          </button>
        )}
        <button className="ledger-settle-btn" disabled={busy || counted === '' || needsNote}>
          {busy ? 'Saving…' : needsNote ? 'Add what the cash was for' : 'Save count'}
        </button>
      </div>
    </form>
  );
}

function when(count) {
  const time = new Date(count.createdAt).toLocaleString([], {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  return [time, count.countedByName].filter(Boolean).join(' · ');
}

export default function CashCheck({ check, received, onSave }) {
  const [counting, setCounting] = useState(false);
  const { latest, earlier, changedSince } = check;

  async function save(values) {
    const saved = await onSave(values);
    if (saved) setCounting(false);
    return saved;
  }

  if (!latest || counting) {
    return (
      <CountForm
        check={check}
        received={received}
        onSave={save}
        onCancel={latest ? () => setCounting(false) : null}
      />
    );
  }
  return (
    <div className="cash-form">
      <div className={`cash-result ${result(latest.difference).tone}`}>{result(latest.difference).text}</div>
      <div className="cash-expected">
        <span>Counted {money(latest.countedCash)}</span>
        <span>Should have been {money(latest.expected)}</span>
        <small>
          {money(latest.openingCash)} start + {money(latest.cashReceived)} cash bills −{' '}
          {money(latest.takenOut)} taken out
        </small>
        {latest.notes && <small>Note: {latest.notes}</small>}
        <small>{when(latest)}</small>
      </div>
      {changedSince !== 0 && (
        <div className="cash-changed">
          Cash bills have {changedSince > 0 ? 'gone up' : 'gone down'} by {money(Math.abs(changedSince))} since
          this count. Count again to include that.
        </div>
      )}
      {earlier.length > 0 && (
        <div className="cash-earlier">
          <span>Earlier counts</span>
          {earlier.map((c) => (
            <small key={c.id}>
              {when(c)} · counted {money(c.countedCash)} · {result(c.difference).text.toLowerCase()}
            </small>
          ))}
        </div>
      )}
      <div className="cash-actions">
        <button className="srv-cancel-btn" onClick={() => setCounting(true)}>
          Count again
        </button>
      </div>
    </div>
  );
}
