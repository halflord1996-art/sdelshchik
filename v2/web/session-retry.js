const jwtRejected = new Set(['PGRST301','PGRST303']);

export function sessionRetry(client) {
 const pending = new Map();
 async function refreshFor(owner) {
  const prior = await client.auth.getSession();
  if (prior.error || prior.data.session?.user.id !== owner) return false;
  const refreshed = await client.auth.refreshSession();
  return !refreshed.error && refreshed.data.session?.user.id === owner;
 }
 return async function run(owner,operation) {
  const result = await operation();
  if (!owner || result.status !== 401 || !jwtRejected.has(result.error?.code)) return result;
  let refresh = pending.get(owner);
  if (!refresh) {
   refresh = refreshFor(owner).catch(()=>false).finally(()=>pending.delete(owner));
   pending.set(owner,refresh);
  }
  if (!await refresh) return result;
  const current = await client.auth.getSession();
  if (current.error || current.data.session?.user.id !== owner) return result;
  // Only retry a rejection before the server ran the operation. Never retry an
  // unconfirmed write after a network error, since it may already be committed.
  return operation();
 };
}

export function needsSession(result) {
 return result.status === 401 && jwtRejected.has(result.error?.code);
}
