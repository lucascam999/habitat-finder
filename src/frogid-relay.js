// Where the relay in relay/ runs, for example 'https://herp-finder-frogid.someone.workers.dev'.
// FrogID does not let websites ask it directly. With no address here, the FrogID
// link does not show in Settings and nothing is asked.
export const RELAY = '';

/** Ask the relay for one user's public recordings: { captures, frogs }. Null while there is no relay. */
export const askRelay = !RELAY ? null : async (user) => {
  // Plain text keeps it one request. The number is in the body, so no address holds it.
  const res = await fetch(RELAY, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: user, signal: AbortSignal.timeout(40000) });
  if (!res.ok) throw Object.assign(new Error(`relay ${res.status}`), { status: res.status });
  return res.json();
};
