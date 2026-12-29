// The site turns a phone away for a while (HTTP 429) when it asks for a lot at
// once, as a state download and the map do together. Asking again straight away
// keeps it that way: the map sent 20 refused requests a second (28 Dec 2026). So
// after one refusal nothing here is asked of it until a pause has passed. What the
// phone holds itself still comes: it was held back too, which left the map blurry
// or bare with NSW on the phone (Lucas, 29 Dec 2026).

const FIRST_MS = 5000;
const MOST_MS = 60000;

/** @param {object} [use]  Clock and fetch, for tests. */
export function easyFetch({ now = () => Date.now(), get = (...a) => fetch(...a) } = {}) {
  let until = 0;
  let pause = 0;
  return async (url, options) => {
    if (now() < until) {
      // Answered by sw.js or the browser's own copies, never by the website.
      const res = await get(url, { ...options, cache: 'only-if-cached', mode: 'same-origin' }).catch((err) => { options?.signal?.throwIfAborted(); return { ok: false, err }; });
      if (res.ok) return res;
      throw new Error(`${url}: the site asked for a pause`);
    }
    const res = await get(url, options);
    if (res.status === 429 || res.status === 503) {
      // Many are on their way at once: they count as one refusal.
      if (now() >= until) {
        pause = Math.min(MOST_MS, Math.max(Number(res.headers.get('retry-after')) * 1000 || 0, pause ? pause * 2 : FIRST_MS));
        until = now() + pause;
      }
    } else if (res.ok && now() >= until) pause = 0;
    return res;
  };
}

/** One pause for everything the map reads on this page, and one in each of its workers. */
export const siteFetch = easyFetch();
