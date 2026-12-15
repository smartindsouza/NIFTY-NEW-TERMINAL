const express = require('express');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const scr = require('./screener');
const { analyse } = require('./analysis');

const app = express();
app.use(express.json());

// Allow the NIFTY terminal (or any page) to embed this app in a frame.
app.use((req, res, next) => { res.removeHeader('X-Frame-Options'); next(); });

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(502).json({ error: e.message || 'Something went wrong' });
});

async function load(p) {
  const d = await scr.company(p);
  if (!d) return null;
  const peers = await scr.peers(d.industryPath, d.path.split('/')[2]).catch(() => []);
  const a = analyse(d, peers);
  return { data: d, analysis: a, peers };
}

app.get('/api/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  res.json(await scr.search(q));
}));

app.get('/api/stock', wrap(async (req, res) => {
  const p = String(req.query.path || req.query.symbol || '').trim();
  if (!p) return res.status(400).json({ error: 'Give a stock' });
  const out = await load(p);
  if (!out) return res.status(404).json({ error: 'Stock not found' });
  res.json(out);
}));

const verdictCache = new Map();
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';

function compact(t, n = 6) {
  if (!t) return null;
  const k = t.dates.length;
  const out = { columns: t.dates.slice(-n) };
  for (const name of Object.keys(t.rows)) out[name] = t.rows[name].slice(Math.max(0, k - n));
  return out;
}

app.post('/api/verdict', wrap(async (req, res) => {
  if (!client) return res.status(503).json({ error: 'AI verdict is off: ANTHROPIC_API_KEY is not set on the server.' });
  const p = String(req.body.path || '').trim();
  const hit = verdictCache.get(p);
  if (hit && Date.now() - hit.t < 6 * 3600 * 1000) return res.json(hit.v);
  const out = await load(p);
  if (!out) return res.status(404).json({ error: 'Stock not found' });
  const { data: d, analysis: a, peers } = out;
  const facts = {
    company: d.name, industry: d.industry, broadIndustry: d.broadIndustry, about: d.about,
    keyNumbers: d.top, growthCAGR: d.growth,
    scorecard: a.checks.map((c) => ({ check: c.label, value: c.value, rating: c.status })),
    quarterly: compact(d.quarters, 8), annualPL: compact(d.pl, 7), balanceSheet: compact(d.bs, 5),
    cashFlow: compact(d.cf, 5), ratios: compact(d.ratios, 5), shareholding: compact(d.shareholding, 5),
    peers: peers.slice(0, 8).map((x) => ({ name: x.name, pe: x['Price to Earning'], mcapCr: x['Market Capitalization'], roce: x['Return on capital employed'], qtrSalesGrowth: x['YOY Quarterly sales growth'], qtrProfitGrowth: x['YOY Quarterly profit growth'] })),
    screenerPros: d.pros, screenerCons: d.cons,
  };
  const msg = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: 'You are a careful equity research analyst for Indian listed companies. All money figures are in Rs crore unless noted. Use only the data given; do not invent numbers or news. Write for a smart non-specialist in plain English, short sentences, no jargon without a quick explanation. Do not tell the reader to buy or sell. Reply with JSON only, no code fences.',
    messages: [{
      role: 'user',
      content: `Fundamental data:\n${JSON.stringify(facts)}\n\nReturn JSON with exactly these keys:\n` +
        'Keep every point under 25 words. Plain text inside the strings, no markdown.\n' +
        '{"summary": "2-3 sentence overall picture of the business and its numbers",\n' +
        '"strengths": ["3-5 short points, each citing a number"],\n' +
        '"risks": ["3-5 short points, each citing a number"],\n' +
        '"valuation": "2 sentences: cheap, fair or expensive versus its growth, history and peers, and why",\n' +
        '"watch": ["2-3 things to check in the next results"],\n' +
        '"rating": "one of: Strong, Good, Average, Weak"}',
    }],
  });
  const text = msg.content.map((b) => b.text || '').join('').trim().replace(/^```(json)?|```$/g, '');
  let v;
  try { v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { v = null; }
  if (!v || typeof v.summary !== 'string') {
    console.error('verdict not JSON', msg.stop_reason, text.slice(0, 300));
    return res.status(502).json({ error: 'The AI answer came back garbled. Tap the stock again to retry.' });
  }
  v.model = MODEL;
  verdictCache.set(p, { t: Date.now(), v });
  res.json(v);
}));

app.get('/health', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.use((req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('Fundamentals app on', port));
