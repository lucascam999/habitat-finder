// Two cancelled requests are the app working as meant, though the browser reports them as failed:
// map tiles no longer needed after a zoom or move, and a route line slower than 4 seconds, which
// src/route-lines.js drops for the saved copy and then asks for again. Only a cancel is ignored:
// any other failure of these, and any failure of anything else, still counts.
const TILES = /^https:\/\/(tile\.openstreetmap\.org|[a-z.]*basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au)\//;

// A line is a file of its own, or on the built site a slice of its area's part.
const ROUTE_LINE = /\/(records\/routes\/[a-z0-9-]+\.json(\.gz)?|packs\/[0-9a-f]+\.bin)$/;

export function recordFailedRequests(page, errors) {
  page.on('requestfailed', (req) => {
    const why = req.failure()?.errorText;
    if (why === 'net::ERR_ABORTED' && (TILES.test(req.url()) || ROUTE_LINE.test(req.url()))) return;
    errors.push(`request failed: ${req.url()} (${why})`);
  });
}
