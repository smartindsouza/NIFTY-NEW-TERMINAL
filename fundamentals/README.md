# Fundamentals

Fundamental analysis for any NSE/BSE stock: health scorecard, 10-year charts,
peers, and an AI written view (Claude). Data from public Screener.in pages,
cached 6 hours. Deployed as its own Railway service with root directory
`/fundamentals`; the terminal's Fundamentals page shows it in a frame.

Env: `ANTHROPIC_API_KEY` (AI view; referenced from the terminal service),
optional `AI_MODEL` (default claude-haiku-5-5), `PORT`.

## Screener (15 Dec 2026)

`crawl.js` reads Screener's industry lists and every company page each night at
01:30 IST (about 2 hours at ~1.3 requests a second; Screener answers 429 near 3),
never in market hours because it shares the terminal's Bangalore proxy.
`metrics.js` turns a company page into figures, each with its period, source and
kind (reported / calculated / end-of-day price / approximate); a missing figure
is null with a reason, never a guess. `db.js` keeps one record per stock in a JSON
file on the service's volume (`DATA_DIR=/data`); no native modules. `/api/universe` serves the list and
the page filters and sorts it in the browser.
