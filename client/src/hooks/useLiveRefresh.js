import { useEffect } from 'react';
import { BASE } from '../api.js';

// How often to check when signals are arriving, and when they are not.
const BACKUP_MS = 15000;
const RECONNECT_MS = 10000;
const STUCK_MS = 10000;

// Keeps a staff screen up to date. The server signals when anything changes;
// a regular check covers signals lost to bad WiFi, and does all the work, every
// `pollMs`, whenever the live connection is down.
export function useLiveRefresh({ token, load, enabled, pollMs }) {
  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;
    let socket = null;
    let timer;
    let retry;
    let loading = false;
    let again = false;

    // One check at a time. A signal during a check runs one more afterwards, so
    // a burst of orders can't pile up requests or show an older answer last.
    async function refresh() {
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      clearTimeout(timer);
      do {
        again = false;
        // A request stuck on bad WiFi must not block every later one.
        await Promise.race([load(), new Promise((done) => setTimeout(done, STUCK_MS))]);
      } while (again && !stopped);
      loading = false;
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(refresh, socket?.connected ? BACKUP_MS : pollMs);
    }

    // Loaded separately, so guests' phones never download it.
    import('socket.io-client')
      .then(({ io }) => {
        if (stopped) return;
        socket = io(`${BASE}/admin`, { auth: { token }, transports: ['websocket'] });
        socket.on('connect', refresh); // catches up on anything missed
        socket.on('changed', refresh);
        // After being refused or cut off it doesn't reconnect by itself. The
        // refresh goes to the login page if this login has ended.
        const retryLater = () => {
          clearTimeout(retry);
          if (!socket.active) retry = setTimeout(() => socket.connect(), RECONNECT_MS);
        };
        socket.on('connect_error', retryLater);
        socket.on('disconnect', () => {
          refresh();
          retryLater();
        });
      })
      .catch(() => {}); // the regular check carries on without it

    refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(retry);
      if (socket) {
        socket.off();
        socket.disconnect();
      }
    };
  }, [token, load, enabled, pollMs]);
}
