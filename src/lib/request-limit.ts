// Per process only. Keep the upstream limits on Auth and the deployment gateway enabled.
const counters = new Map<string, { count: number; until: number }>();
export function allowedRequest(key: string, max: number, now = Date.now()) {
  const entry = counters.get(key);
  if (entry && entry.until > now) return ++entry.count <= max;
  if (counters.size >= 5000) {
    for (const [k, v] of counters) if (v.until <= now) counters.delete(k);
    if (counters.size >= 5000) return false;
  }
  counters.set(key, { count: 1, until: now + 60000 });
  return true;
}
