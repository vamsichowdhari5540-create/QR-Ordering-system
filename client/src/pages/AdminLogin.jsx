import React, { useState } from 'react';
import { APP_NAME } from '../brand.js';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { roleHome } from '../roleHome.js';

export default function AdminLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token, admin } = await api.adminLogin(email.trim(), password);
      localStorage.setItem('fp_admin_token', token);
      localStorage.setItem('fp_admin_role', admin.role);
      // replace, not push — otherwise the login screen sits in history
      // right behind the dashboard, and a single back press reopens it.
      navigate(roleHome(admin.role), { replace: true });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="admin-login">
      <h1>Staff login</h1>
      <p>{APP_NAME} — owner, floor and kitchen</p>

      {error && <div className="error-banner">{error}</div>}

      <form onSubmit={submit}>
        <div className="field-group">
          <label className="label" htmlFor="login-name">Login name or email</label>
          <input
            id="login-name"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="label" htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            autoCapitalize="none"
            spellCheck={false}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <label className="show-password">
            <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
            Show password
          </label>
        </div>
        <button className="primary-btn" disabled={loading} type="submit">
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
