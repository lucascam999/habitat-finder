// Zooming or moving the map cancels the tiles it no longer needs, which the browser reports as
// a failed request. Only that case is ignored: any other failure, and any other host, still counts.
const TILES = /^https:\/\/(tile\.openstreetmap\.org|[a-z.]*basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au)\//;

export function recordFailedRequests(page, errors) {
  page.on('requestfailed', (req) => {
    const why = req.failure()?.errorText;
    if (why === 'net::ERR_ABORTED' && TILES.test(req.url())) return;
    errors.push(`request failed: ${req.url()} (${why})`);
  });
}
