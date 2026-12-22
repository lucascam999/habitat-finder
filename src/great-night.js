// Great-night alert: turns tonight's scored spots into the GitHub issue that
// emails Lucas. Pure functions, tested in Node. The repo is public, so nothing
// personal goes in here: spot names, scores and species only.

export const APP_URL = 'https://lucascam999.github.io/habitat-finder/';

const dayLabel = (date) =>
  new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)).replace(',', '');

/**
 * Issue payload for the GitHub API, or null when no spot reaches the threshold.
 * @param {{date: string, threshold: number, great: object[]}} result  From scripts/great-night.mjs.
 * @param {{owner: string, test?: boolean}} opts  owner: GitHub login to notify.
 */
export function alertIssue({ date, threshold, great }, { owner, test = false }) {
  if (!great.length) return null;
  const [best] = great;
  const ten = (n) => Number(n).toFixed(1);
  const spots = great.map((r) => [
    `### [${r.name}](${APP_URL}#spot=${r.id}): ${ten(r.score)}/10`,
    `- About ${Math.round(r.km)} km away in a straight line`,
    `- Estimated chance tonight: snakes ${r.snakes}%, frogs ${r.frogs}%, geckos ${r.geckos}%, dusk lizards ${r.dusk}%`,
    `- Most likely: ${r.likely.join(', ')}`,
    ...(r.vetoes.length ? [`- Watch out: ${r.vetoes.join(', ')}`] : [])
  ].join('\n'));
  return {
    title: `${test ? 'Test alert' : 'Great night tonight'}: ${best.name} ${ten(best.score)}/10 (${dayLabel(date)})`,
    body: [
      test
        ? `@${owner} this is a test of the great-night alert, with the bar lowered to ${threshold}/10. It is not a great night.`
        : `@${owner} ${great.length === 1 ? '1 spot scores' : `${great.length} spots score`} ${threshold}/10 or better tonight.`,
      ...spots,
      `[Open Habitat Finder](${APP_URL})`,
      'Potential, never a guarantee. Scores are estimates from the afternoon forecast. Check access and weather before you go.'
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
