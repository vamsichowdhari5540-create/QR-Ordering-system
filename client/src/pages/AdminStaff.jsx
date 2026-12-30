import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '../api.js';
import Spinner from '../components/Spinner.jsx';
import { roleHome } from '../roleHome.js';

const ROLES = { OWNER: 'Owner', SERVER: 'Floor', KITCHEN: 'Kitchen' };
const EMPTY = { name: '', loginName: '', role: 'SERVER', password: '' };

// Shown while typing, because the owner has to pass it on to the person.
function PasswordField({ value, onChange }) {
  return (
    <label className="cash-field">
      <span>Password (at least 10 characters)</span>
      <input
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function Problem({ text }) {
  return (
    <div className="staff-problem" role="alert">
      {text}
    </div>
  );
}

function AddForm({ onAdd }) {
  const [form, setForm] = useState(EMPTY);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value }));
  const ready = form.name.trim() && form.loginName.trim() && form.password;

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const problem = await onAdd(form);
    setProblem(problem);
    if (!problem) setForm(EMPTY);
    setBusy(false);
  }

  return (
    <form className="cash-form" onSubmit={submit}>
      <label className="cash-field">
        <span>Name</span>
        <input type="text" maxLength={100} autoComplete="off" value={form.name} onChange={(e) => set('name')(e.target.value)} />
      </label>
      <label className="cash-field">
        <span>Login name (no spaces)</span>
        <input
          type="text"
          maxLength={30}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={form.loginName}
          onChange={(e) => set('loginName')(e.target.value)}
        />
      </label>
      <div className="cash-field" role="group" aria-label="Works in">
        <span>Works in</span>
        <div className="radio-pill">
          {['SERVER', 'KITCHEN'].map((role) => (
            <button
              key={role}
              type="button"
              className={form.role === role ? 'selected' : ''}
              aria-pressed={form.role === role}
              onClick={() => set('role')(role)}
            >
              {ROLES[role]}
            </button>
          ))}
        </div>
      </div>
      <PasswordField value={form.password} onChange={set('password')} />
      <Problem text={problem} />
      <div className="cash-actions">
        <button className="ledger-settle-btn" disabled={busy || !ready}>
          {busy ? 'Adding…' : 'Add staff'}
        </button>
      </div>
    </form>
  );
}

function StaffRow({ person, onPassword, onActive }) {
  const [open, setOpen] = useState(null); // 'password', 'off' or null
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);

  function close() {
    setOpen(null);
    setPassword('');
    setProblem(null);
  }
  async function run(action) {
    if (busy) return;
    setBusy(true);
    const wrong = await action();
    if (wrong) setProblem(wrong);
    else close();
    setBusy(false);
  }

  return (
    <div className={`staff-row${person.active ? '' : ' off'}`}>
      <div className="staff-row-main">
        <div>
          <div className="menu-item-name">{person.name || person.loginName}</div>
          <div className="staff-row-sub">
            {ROLES[person.role]} · {person.loginName}
            {!person.active && ' · switched off'}
          </div>
        </div>
        {person.role !== 'OWNER' && !open && (
          <div className="staff-row-actions">
            {person.active ? (
              <>
                <button className="chip-btn" onClick={() => setOpen('password')}>New password</button>
                <button className="chip-btn" onClick={() => setOpen('off')}>Switch off</button>
              </>
            ) : (
              <button className="chip-btn" disabled={busy} onClick={() => run(() => onActive(person, true))}>
                Switch on
              </button>
            )}
          </div>
        )}
      </div>

      {open === 'password' && (
        <form
          className="staff-row-panel"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => onPassword(person, password));
          }}
        >
          <PasswordField value={password} onChange={setPassword} />
          <Problem text={problem} />
          <p>They will be logged out and need the new password to get back in.</p>
          <div className="cash-actions">
            <button type="button" className="chip-btn" disabled={busy} onClick={close}>Go back</button>
            <button className="chip-btn strong" disabled={busy || !password}>
              {busy ? 'Saving…' : 'Save password'}
            </button>
          </div>
        </form>
      )}

      {open === 'off' && (
        <div className="staff-row-panel">
          <p>
            {person.name || person.loginName} will be logged out right away and can’t log in again until
            you switch them back on. Their past bills keep their name.
          </p>
          <div className="cash-actions">
            <button className="chip-btn" disabled={busy} onClick={close}>Go back</button>
            <button className="chip-btn strong" disabled={busy} onClick={() => run(() => onActive(person, false))}>
              {busy ? 'Switching off…' : 'Yes, switch off'}
            </button>
          </div>
        </div>
      )}
      {open !== 'password' && <Problem text={problem} />}
    </div>
  );
}

export default function AdminStaff() {
  const navigate = useNavigate();
  const [token] = useState(() => localStorage.getItem('fp_admin_token'));
  const [staff, setStaff] = useState(null);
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
    setStaff((await api.getStaff(token)).staff);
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

  // Returns what went wrong, for the form to show beside its own fields.
  async function change(action, message) {
    setError('');
    setDone('');
    try {
      await action();
    } catch (e) {
      if (/unauthorized|invalid/i.test(e.message)) failed(e);
      return e.message;
    }
    setDone(message);
    await load().catch(failed);
    return null;
  }

  if (!staff) {
    return (
      <div className="admin-shell center-note">
        {error || (
          <>
            <Spinner />
            Loading staff…
          </>
        )}
      </div>
    );
  }

  return (
    <div className="admin-shell wide">
      <div className="admin-topbar">
        <div className="admin-brand-group">
          <h1>Staff</h1>
        </div>
        <div className="admin-topbar-right">
          <Link to="/admin/dashboard" className="topbar-link">
            Dashboard
          </Link>
        </div>
      </div>

      <p className="menu-sub">
        Give each person their own login, so the day book shows who took a payment or cancelled an order.
      </p>

      <div role="status">{done && <div className="staff-done">{done}</div>}</div>
      <div role="alert">{error && <div className="error-banner">{error}</div>}</div>

      <div className="hist-section">
        <div className="hist-section-title">Logins</div>
        <div className="menu-item-list">
          {staff.map((person) => (
            <StaffRow
              key={person.id}
              person={person}
              onPassword={(p, password) =>
                change(() => api.resetStaffPassword(token, p.id, password), `New password saved for ${p.name}.`)
              }
              onActive={(p, active) =>
                change(
                  () => api.setStaffActive(token, p.id, active),
                  active ? `${p.name} can log in again.` : `${p.name} is switched off.`
                )
              }
            />
          ))}
        </div>
      </div>

      <div className="hist-section">
        <div className="hist-section-title">Add someone</div>
        <AddForm
          onAdd={(form) =>
            change(
              () => api.addStaff(token, form),
              `${form.name.trim()} can now log in as "${form.loginName.trim().toLowerCase()}".`
            )
          }
        />
      </div>
    </div>
  );
}
