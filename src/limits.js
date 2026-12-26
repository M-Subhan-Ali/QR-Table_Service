// Fixed-window counters held in memory. Enough for a single server process.
export function createLimiter({ max, windowMs = 60_000 }) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, windowMs);
  sweep.unref();

  return {
    // Counts one request. Returns false once the key is over its limit.
    allow(key) {
      const now = Date.now();
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= now) hits.set(key, (entry = { count: 0, resetAt: now + windowMs }));
      entry.count += 1;
      return entry.count <= max;
    },
    reset: (key) => hits.delete(key),
    stop: () => clearInterval(sweep),
  };
}

// Diners often share the restaurant's Wi-Fi address, so the IP limit is the looser one.
// guestTable counts taps and messages; guestRead counts page loads, polling and live connections.
export const defaultLimits = { guestIp: 600, guestTable: 60, guestRead: 300, login: 10 };
