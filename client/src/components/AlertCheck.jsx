import React, { useState } from 'react';
import { api } from '../api.js';

// Lets the owner confirm that problem alerts really reach their phone.
export default function AlertCheck({ token }) {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  async function send() {
    setSending(true);
    setResult(null);
    try {
      await api.sendTestAlert(token);
      setResult({ ok: true, text: 'Sent. Check Telegram on your phone.' });
    } catch (e) {
      setResult({ ok: false, text: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="hist-section">
      <div className="hist-section-title">Problem alerts</div>
      <p className="alert-check-note">
        The app messages you on Telegram when something goes wrong. Send a test to make sure it
        reaches you.
      </p>
      <button className="chip-btn" onClick={send} disabled={sending}>
        {sending ? 'Sending…' : 'Send test alert'}
      </button>
      <p className={`alert-check-result${result && !result.ok ? ' failed' : ''}`} role="status">
        {result?.text}
      </p>
    </div>
  );
}
