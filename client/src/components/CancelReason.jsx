import React, { useState } from 'react';

const REASONS = ['Guest changed their mind', 'Item not available', 'Ordered by mistake', 'Took too long'];

export default function CancelReason({ busy, onCancel, onBack }) {
  const [reason, setReason] = useState('');
  const text = reason.trim();

  return (
    <div className="cancel-reason">
      <div className="cancel-reason-title">Why is this order being cancelled?</div>
      <div className="cancel-reason-options">
        {REASONS.map((r) => (
          <button
            key={r}
            className={`cancel-reason-option ${reason === r ? 'on' : ''}`}
            aria-pressed={reason === r}
            disabled={busy}
            onClick={() => setReason(r)}
          >
            {r}
          </button>
        ))}
      </div>
      <input
        type="text"
        aria-label="Another reason"
        placeholder="Or type another reason"
        maxLength={200}
        value={REASONS.includes(reason) ? '' : reason}
        disabled={busy}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="cancel-reason-actions">
        <button className="srv-cancel-btn" disabled={busy} onClick={onBack}>
          Keep order
        </button>
        <button className="srv-cancel-btn confirm" disabled={busy || !text} onClick={() => onCancel(text)}>
          {busy ? 'Cancelling…' : 'Cancel this order'}
        </button>
      </div>
    </div>
  );
}
