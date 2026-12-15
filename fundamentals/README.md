# Fundamentals

Fundamental analysis for any NSE/BSE stock: health scorecard, 10-year charts,
peers, and an AI written view (Claude). Data from public Screener.in pages,
cached 6 hours. Deployed as its own Railway service with root directory
`/fundamentals`; the terminal's Fundamentals page shows it in a frame.

Env: `ANTHROPIC_API_KEY` (AI view; referenced from the terminal service),
optional `AI_MODEL` (default claude-haiku-5-5), `PORT`.
