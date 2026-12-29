import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';

const API_BASE = 'https://planning-tool-plum.vercel.app/api';

function getStoredUser() {
  try {
    const raw = localStorage.getItem('ea_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('ea_token') || '');
  const [user, setUser] = useState(getStoredUser);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const [digest, setDigest] = useState(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [pushStatus, setPushStatus] = useState('pending'); // pending | enabled | denied | web
  const [fcmToken, setFcmToken] = useState(() => localStorage.getItem('ea_fcm_token') || '');

  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2800);
  }, []);

  const authFetch = useCallback(
    async (path, opts = {}) => {
      const res = await fetch(`${API_BASE}${path}`, {
        ...opts,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(opts.headers || {}),
        },
      });
      if (res.status === 401) {
        localStorage.removeItem('ea_token');
        localStorage.removeItem('ea_user');
        setToken('');
        setUser(null);
        throw new Error('Session expired');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Request failed');
      return data;
    },
    [token]
  );

  const loadDigest = useCallback(async () => {
    if (!token) return null;
    setLoading(true);
    try {
      const data = await authFetch('/notifications/digest');
      setDigest(data);
      return data;
    } catch (err) {
      if (err.message !== 'Session expired') {
        showToast(err.message || 'Could not load alerts');
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, [token, authFetch, showToast]);

  useEffect(() => {
    if (token) loadDigest();
  }, [token, loadDigest]);

  const registerDeviceToken = useCallback(
    async (deviceToken) => {
      if (!token || !deviceToken) return;
      try {
        await authFetch('/notifications/device-token', {
          method: 'POST',
          body: JSON.stringify({
            token: deviceToken,
            platform: 'android',
            deviceName: navigator.userAgent.slice(0, 60),
          }),
        });
      } catch {
        // Silent retry next launch
      }
    },
    [token, authFetch]
  );

  const enablePushNotifications = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) {
      setPushStatus('web');
      if ('Notification' in window) {
        const res = await Notification.requestPermission().catch(() => 'denied');
        if (res === 'granted') {
          setPushStatus('enabled');
          showToast('Alerts enabled!');
        } else {
          setPushStatus('denied');
        }
      } else {
        showToast('Open inside the Android APK for push alerts.');
      }
      return;
    }

    try {
      const perm = await PushNotifications.requestPermissions();
      if (perm.receive !== 'granted') {
        setPushStatus('denied');
        showToast('Permission denied. Allow notifications in phone Settings.');
        return;
      }
      await PushNotifications.register();
      setPushStatus('enabled');
      showToast('Push notifications enabled!');
    } catch (err) {
      showToast(err?.message || 'Could not enable push notifications');
    }
  }, [showToast]);

  useEffect(() => {
    if (!token || !Capacitor.isNativePlatform()) return;

    let mounted = true;
    const setupListeners = async () => {
      const regListener = await PushNotifications.addListener('registration', async (tok) => {
        if (!mounted) return;
        setFcmToken(tok.value);
        localStorage.setItem('ea_fcm_token', tok.value);
        setPushStatus('enabled');
        await registerDeviceToken(tok.value);
      });

      const errListener = await PushNotifications.addListener('registrationError', () => {
        if (!mounted) return;
        setPushStatus('denied');
      });

      const recvListener = await PushNotifications.addListener('pushNotificationReceived', (notif) => {
        if (!mounted) return;
        showToast(`${notif.title || 'Alert'}: ${notif.body || ''}`);
        loadDigest();
      });

      const actListener = await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        if (!mounted) return;
        const alertKey = action?.notification?.data?.alertKey;
        loadDigest().then((fresh) => {
          if (alertKey && fresh?.alerts) {
            const match = fresh.alerts.find((a) => a.alertKey === alertKey);
            if (match) setSelected(match);
          }
        });
      });

      const perm = await PushNotifications.checkPermissions();
      if (perm.receive === 'granted') {
        setPushStatus('enabled');
        await PushNotifications.register();
      }

      return () => {
        regListener.remove();
        errListener.remove();
        recvListener.remove();
        actListener.remove();
      };
    };

    let cleanup;
    setupListeners().then((fn) => {
      cleanup = fn;
    });
    return () => {
      mounted = false;
      if (cleanup) cleanup();
    };
  }, [token, registerDeviceToken, loadDigest, showToast]);

  useEffect(() => {
    if (token && fcmToken) {
      registerDeviceToken(fcmToken);
    }
  }, [token, fcmToken, registerDeviceToken]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoginBusy(true);
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Invalid email or password');
      localStorage.setItem('ea_token', data.token);
      localStorage.setItem('ea_user', JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      setLoginError(err.message || 'Could not sign in');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('ea_token');
    localStorage.removeItem('ea_user');
    setToken('');
    setUser(null);
    setDigest(null);
    setSelected(null);
  };

  const handleMarkRead = async (alertKey) => {
    try {
      await authFetch('/notifications/ack', {
        method: 'POST',
        body: JSON.stringify({ alertKey }),
      });
      setDigest((prev) =>
        prev
          ? {
              ...prev,
              alerts: prev.alerts.map((a) => (a.alertKey === alertKey ? { ...a, isRead: true } : a)),
              kpis: {
                ...prev.kpis,
                unreadCount: Math.max(0, (prev.kpis?.unreadCount || 1) - 1),
              },
            }
          : prev
      );
      setSelected((prev) => (prev && prev.alertKey === alertKey ? { ...prev, isRead: true } : prev));
      showToast('Marked as read');
    } catch (err) {
      showToast(err.message || 'Could not mark read');
    }
  };

  const alerts = digest?.alerts || [];
  const kpis = digest?.kpis || {};
  const stoppedCount = useMemo(
    () => alerts.filter((a) => a.ruleKey === 'LINE_STOPPAGE').length,
    [alerts]
  );

  const visibleAlerts = useMemo(() => {
    if (filter === 'critical') return alerts.filter((a) => a.severity === 'critical');
    if (filter === 'lines')
      return alerts.filter((a) => ['LINE_STOPPAGE', 'OUTPUT_DROP', 'SEWING_LATE_START'].includes(a.ruleKey));
    if (filter === 'tna')
      return alerts.filter((a) => ['TNA_DELAY', 'CUTTING_STARVATION', 'SHIPMENT_MISS'].includes(a.ruleKey));
    return alerts;
  }, [alerts, filter]);

  // Screen 1: Login
  if (!token) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <div className="brand-badge">EA</div>
          <h2 style={{ margin: '0 0 4px', textAlign: 'center', fontSize: 20 }}>ESSTEE Alerts</h2>
          <p style={{ margin: '0 0 18px', textAlign: 'center', fontSize: 13, color: '#64748B' }}>
            View-only factory notifications &amp; delays
          </p>
          {loginError && <div className="err-box">{loginError}</div>}
          <form onSubmit={handleLogin}>
            <label className="field-label">Email</label>
            <input
              className="field-input"
              type="email"
              required
              placeholder="admin@plantool.local"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <label className="field-label">Password</label>
            <input
              className="field-input"
              type="password"
              required
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="submit" className="btn-primary" style={{ marginTop: 18 }} disabled={loginBusy}>
              {loginBusy ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
          <div style={{ marginTop: 16, display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
            {[
              ['Admin', 'admin@plantool.local'],
              ['Manager', 'manager@plantool.local'],
              ['Supervisor', 'supervisor@plantool.local'],
            ].map(([label, mail]) => (
              <button
                key={mail}
                type="button"
                className="demo-chip"
                onClick={() => {
                  setEmail(mail);
                  setPassword('password123');
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Screen 2: Today & Alerts Feed
  return (
    <div style={{ minHeight: '100vh', paddingBottom: 24 }}>
      <div className="topbar">
        <div>
          <div style={{ fontSize: 16, fontWeight: 800, lineHeight: 1.2 }}>ESSTEE Alerts</div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>
            {user?.name || 'User'} · {kpis.unreadCount ?? 0} unread
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn-secondary" onClick={loadDigest} disabled={loading}>
            {loading ? '...' : 'Refresh'}
          </button>
          <button className="btn-secondary" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </div>

      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {pushStatus !== 'enabled' && (
          <div className="push-banner">
            <div>
              <strong>Enable Push Alerts</strong>
              <div style={{ fontSize: 11, color: '#334155', marginTop: 1 }}>
                {pushStatus === 'denied'
                  ? 'Blocked in phone settings. Allow notifications to receive lock-screen alerts.'
                  : 'Get instant critical alerts even when the app is closed.'}
              </div>
            </div>
            {pushStatus !== 'denied' && (
              <button
                onClick={enablePushNotifications}
                style={{
                  border: 0,
                  borderRadius: 10,
                  padding: '8px 12px',
                  fontSize: 12,
                  fontWeight: 700,
                  background: '#0F4C5C',
                  color: '#FFFFFF',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                Allow
              </button>
            )}
          </div>
        )}

        {/* 4 Big Summary Numbers */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Total Orders</div>
            <div className="kpi-val">{kpis.totalOrders ?? 0}</div>
            <div className="kpi-sub">OTD: {kpis.otdPct ?? 100}%</div>
          </div>
          <div className={`kpi-card ${(kpis.delayedOrders ?? 0) > 0 ? 'alert' : ''}`}>
            <div className="kpi-label">Delayed Orders</div>
            <div className="kpi-val">{kpis.delayedOrders ?? 0}</div>
            <div className="kpi-sub">Past ship date</div>
          </div>
          <div className={`kpi-card ${stoppedCount > 0 ? 'alert' : ''}`}>
            <div className="kpi-label">Lines Stopped</div>
            <div className="kpi-val">{stoppedCount}</div>
            <div className="kpi-sub">IoT 0-output</div>
          </div>
          <div className={`kpi-card ${(kpis.delayedTnaStages ?? 0) > 0 ? 'alert' : ''}`}>
            <div className="kpi-label">T&amp;A Late</div>
            <div className="kpi-val">{kpis.delayedTnaStages ?? 0}</div>
            <div className="kpi-sub">Vendor overdue</div>
          </div>
        </div>

        {/* Simple Filter Pills */}
        <div className="chip-row">
          {[
            ['all', `All (${alerts.length})`],
            ['critical', `Critical (${alerts.filter((a) => a.severity === 'critical').length})`],
            ['lines', 'Lines'],
            ['tna', 'T&A / Delay'],
          ].map(([key, label]) => (
            <button
              key={key}
              className={`chip ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Alert Cards */}
        {loading && !digest ? (
          <div style={{ textAlign: 'center', padding: 40, color: '#64748B', fontSize: 13 }}>
            Loading alerts...
          </div>
        ) : visibleAlerts.length === 0 ? (
          <div
            style={{
              background: '#FFFFFF',
              borderRadius: 14,
              padding: 32,
              textAlign: 'center',
              color: '#64748B',
              fontSize: 13.5,
            }}
          >
            No alerts in this category.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {visibleAlerts.map((a) => (
              <div
                key={a.alertKey}
                className={`alert-card ${a.severity} ${a.isRead ? 'read' : ''}`}
                onClick={() => setSelected(a)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className={`sev-pill sev-${a.severity}`}>
                    {a.severity === 'critical' ? 'Critical' : a.severity === 'warning' ? 'Warning' : 'Info'}
                  </span>
                  <span style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>
                    {a.isRead ? 'Read' : a.moduleLabel}
                  </span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, marginTop: 6, color: '#0F172A' }}>
                  {a.title}
                </div>
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 3, lineHeight: 1.4 }}>
                  {a.message}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Screen 3: Alert Detail Bottom Sheet */}
      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span className={`sev-pill sev-${selected.severity}`}>
                {selected.severity === 'critical' ? 'CRITICAL' : selected.severity.toUpperCase()}
              </span>
              <button className="btn-secondary" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <h3 style={{ margin: '0 0 8px', fontSize: 18, color: '#0F172A' }}>{selected.title}</h3>
            <p style={{ margin: '0 0 14px', fontSize: 14, color: '#334155', lineHeight: 1.5 }}>
              {selected.message}
            </p>
            <div
              style={{
                background: '#F8FAFC',
                borderRadius: 12,
                padding: 12,
                fontSize: 13,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                marginBottom: 16,
              }}
            >
              <div><strong>Order:</strong> {selected.orderNo || '—'}</div>
              <div><strong>Style:</strong> {selected.styleNo || '—'}</div>
              <div><strong>Buyer:</strong> {selected.buyerName || '—'}</div>
              <div><strong>Module:</strong> {selected.moduleLabel || '—'}</div>
              <div><strong>Notify:</strong> {(selected.recipients || []).join(', ') || '—'}</div>
            </div>
            <button
              className="btn-primary"
              disabled={selected.isRead}
              onClick={() => handleMarkRead(selected.alertKey)}
            >
              {selected.isRead ? 'Already Read' : 'Mark As Read'}
            </button>
          </div>
        </div>
      )}

      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}
