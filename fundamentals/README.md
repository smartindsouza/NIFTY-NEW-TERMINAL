# Fundamentals

Fundamental analysis for any NSE/BSE stock: health scorecard, 10-year charts,
peers, and an AI written view (Claude). Data from public Screener.in pages,
cached 6 hours. Deployed as its own Railway service with root directory
`/fundamentals`; the terminal's Fundamentals page shows it in a frame.

Env: `ANTHROPIC_API_KEY` (AI view; referenced from the terminal service),
optional `AI_MODEL` (default claude-haiku-5-5), `PORT`.

## Screener (15 Dec 2026)

`crawl.js` reads Screener's industry lists and every company page each night at
01:30 IST: the lists nightly, each company page every third night, at 20
requests a minute (Screener refuses an address that asks for much more over a night),
never in market hours because it shares the terminal's Bangalore proxy.
`metrics.js` turns a company page into figures, each with its period, source and
kind (reported / calculated / end-of-day price / approximate); a missing figure
is null with a reason, never a guess. `db.js` keeps one record per stock in a JSON
file on the service's volume (`DATA_DIR=/data`); no native modules. `/api/universe` serves the list and
the page filters and sorts it in the browser.

## Score and valuation (Phase 2, 16 Dec 2026)

`scoring.js` marks six categories 0-100 (weights 20/20/20/15/15/10, changeable
on the page and kept in the browser) from the same flat record the screener
stores, so a change to the rules needs no re-crawl. Each measure is a straight
line between a printed "0" level and "100" level. Caps: governance red flags,
very heavy debt, negative equity, illiquidity and missing key figures hold the
total at 49 or 64 whatever the rest says. `valuation()` reads P/E against the
industry, the closest competitors and the stock's own 5-year median, PEG, and a
labelled value estimate; "Undervalued" is never given on P/E alone. A new raw
field means bumping `FLAT_V` in metrics.js, which makes the crawl re-read all.

## Compare (Phase 3, 16 Dec 2026)

`/api/compare?paths=` returns the same flat record and score for up to six
companies (from the nightly store when it has them, read on demand otherwise).
The page's Compare card starts with the four nearest competitors by market cap,
lets up to five be chosen (kept per stock in the browser), marks the strongest
figure in each row and writes the five-line assessment from the category marks
by fixed rules. It warns when bases differ: standalone vs consolidated,
different year-ends or latest quarters, lenders mixed with others.

## Penny risk (Phase 4, 16 Dec 2026)

`surveillance.js` reads NSE's ASM, GSM, ESM, suspension and series/price-band
lists once a day (08:40 IST and at start-up if stale; direct, falling back to
the proxy). `risk.js` turns a flat record plus those flags into a risk level
(Low / Moderate / High / Reject) kept apart from the score; hard findings
(GSM, IBC, suspension, Z series, no liquidity, promoters selling out, negative
equity, heavy pledge) set the level whatever the points. The stock page adds a
live bid-ask spread and circuit limits from the terminal's read-only
`/api/equity-depth` (TERMINAL_URL, TERMINAL_KEY) in market hours. BSE's lists
refuse automated reads, so BSE-only shares show "not available".

## Technicals (Phase 5, 16 Dec 2026)

`technical.js` + `/api/technical?path=`: trend from price against its 50- and
200-day averages, RSI(14) (Wilder), MACD(12,26,9), volume trend, support and
resistance from turning points in the closes, and returns against the Nifty 50
(Screener id 1272594). Daily closes for one year, weekly for five; end of day,
not live. On the stock's page it is a separate "Technicals" view with period
pills (1M to 5Y); nothing in it feeds the valuation.

## Watchlists, history, alerts (Phase 6, 16 Dec 2026)

`watch.js`: named watchlists, a daily snapshot of each watched stock, a light
(date, score) history for every scored stock, and alerts, all in the same JSON
store so every device shows the same. Watched stocks are re-read first every
night and checked at 08:50 and 19:30 IST; a change in results quarter, score
(5+ points or band), valuation verdict, promoter holding or pledge, a new cap,
or NSE surveillance status raises an alert in the app and one Telegram message
a stock through the terminal's bot (`/api/fundamentals-notify`, same key, 30 an
hour at most). No login: like the terminal, anyone with the address can edit.

## Top opportunities (16 Dec 2026)

`top.js` + `/api/top?micro=`: for every company in the store, a bear / base /
bull return estimate (`project`), a 0-100 risk score in eight parts (`riskOf`),
mandatory exclusions (`excluded`, stricter for small and micro caps) and an
Investment Attractiveness score (`attract`) that weighs valuation and the
model's expected return alongside the existing category marks. The top 40 of
each size band (AMFI's rank method on latest market cap; micro = small cap
under a threshold) and eight style lists go to the page, which filters, sorts,
shows ten, and runs the sample portfolio. The day's top 20 per band are kept in
`topHist` for rank changes. The fundamental score is the app's one score; no
second scoring method. No back-test: there are no past fundamentals to test on.
