// Great-night alert: turns tonight's scored spots into the GitHub issue that
// emails Lucas. Pure functions, tested in Node. The repo is public, so nothing
// personal goes in here: spot names, scores and species only.

export const APP_URL = 'https://lucascam999.github.io/habitat-finder/';

const dayLabel = (date) =>
  new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)).replace(',', '');

/** Night rating that sends the alert: the "Definitely go" band. About 15 nights a year (2023 to 2026 weather). */
export const GREAT = 9;

/**
 * Issue payload for the GitHub API, or null when tonight is not a great night.
 * @param {{date: string, rating: number, great: boolean, best: object[]}} result  From scripts/great-night.mjs.
 * @param {{owner: string, test?: boolean}} opts  owner: GitHub login to notify.
 */
export function alertIssue({ date, rating, great, best }, { owner, test = false }) {
  if (!great) return null;
  const ten = (n) => Math.round(Number(n) * 10);
  const spots = best.map((r) => [
    `### [${r.name}](${APP_URL}#spot=${r.id}): ${ten(r.score)}/100`,
    `- About ${Math.round(r.km)} km away in a straight line`,
    `- Estimated chance tonight: snakes ${r.snakes}%, frogs ${r.frogs}%, geckos ${r.geckos}%`,
    `- Most likely: ${r.likely.join(', ')}`,
    ...(r.vetoes.length ? [`- Watch out: ${r.vetoes.join(', ')}`] : [])
  ].join('\n'));
  return {
    title: `${test ? 'Test alert' : 'Great night tonight'}: better than ${Math.floor(rating)} in 10 nights (${dayLabel(date)})`,
    body: [
      test
        ? `@${owner} this is a test of the great-night alert, with the bar lowered. Tonight is better than about ${Math.floor(rating)} in 10 nights.`
        : `@${owner} tonight is one of the best nights of the year for the animals near you, better than about ${Math.floor(rating)} in 10.`,
      ...(spots.length ? ['The best spots tonight, with their scores:'] : []),
      ...spots,
      `[Open Herp Finder](${APP_URL})`,
      'Potential, never a guarantee. Ratings and scores are estimates from the afternoon forecast. Check access and weather before you go.'
    ].join('\n\n'),
    // The mention alone notifies the owner. Assigning them too sends a second email.
    labels: ['great-night']
  };
}

/**
 * fetch with retries that also remembers if a request never succeeded. Live
 * scoring treats missing weather as perfect weather, which is fine on screen
 * (the app says so) but would send a false alert.
 */
export function strictFetcher({ fetcher = fetch, tries = 3, waitMs = 5000 } = {}) {
  const state = { failed: null };
  const run = async (url, opts) => {
    let why;
    for (let i = 0; i < tries; i++) {
      if (i) await new Promise((r) => setTimeout(r, waitMs * i));
      try {
        const res = await fetcher(url, opts);
        if (res.ok) return res;
        why = `HTTP ${res.status}`;
        if (res.status < 500 && res.status !== 429) break;
      } catch (err) {
        why = String(err.message || err);
      }
    }
    state.failed = `${new URL(url).hostname}: ${why}`;
    throw new Error(state.failed);
  };
  return { run, state };
}
