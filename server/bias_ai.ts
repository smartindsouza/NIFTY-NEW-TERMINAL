// WHICH AI WRITES THE BIAS, CHOSEN BY MARTIN ON THE CARD (16 Dec 2026).
//
// Martin, the same day the morning note was moved to ChatGPT to check its
// accuracy: "I need an option to switch between models such as Claude/ChatGPt/
// Gemini myself from today's bias card. The same model must be used in the
// bias button in the chart screen as well." And then: "Add KIMI AI to the list
// as well which was used in my CRM app."
//
// So the choice is ONE setting kept on the server (app_settings, key
// "bias_ai"), not one per screen or per device: the 9:32 morning note
// (server/bias_morning.ts), the card's refresh button and the chart's bias
// button (server/bias.cjs) all ask the AI named there, and every stored note
// records which one wrote it, so the track record on the card keeps them apart.
//
// An AI whose key is not on the server cannot be asked. It can still be chosen
// (the key may be on its way), and until the key is there Claude answers
// instead and the card says so, rather than the bias button failing all day.
//
// Each AI is asked for the same thing in its own dialect: a system text, a
// user text and a JSON Schema the answer must fit.
//   Claude   Messages API, output_config.format json_schema.
//   ChatGPT  Responses API, text.format json_schema, strict.
//   Gemini   generateContent, responseJsonSchema.
//   Kimi     Moonshot's chat completions (OpenAI's shape). It has no schema
//            mode, only json_object, so the schema is given in words and the
//            answer is checked by the caller. Its reasoning models accept
//            temperature 1 only (learnt in the CRM: "invalid temperature: only
//            1 is allowed for this model"). They also think at full strength
//            unless told otherwise (reasoning_effort defaults to "max"), and
//            thinking cannot be turned off on the K3 models: the first real
//            morning note ran past 100 seconds unanswered (16 Dec 2026). So
//            "low" is asked for and Kimi is given longer than the others.
//
// Railway variables: ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY,
// KIMI_API_KEY (or MOONSHOT_API_KEY). Optional model names: BIAS_MODEL,
// BIAS_OPENAI_MODEL, BIAS_GEMINI_MODEL, BIAS_KIMI_MODEL. For Kimi alone:
// BIAS_KIMI_EFFORT (low | high | max, default low) and BIAS_KIMI_TIMEOUT_S
// (the least it is given to answer, default 170).

export type BiasAi = 'claude' | 'chatgpt' | 'gemini' | 'kimi';
export const BIAS_AIS: BiasAi[] = ['claude', 'chatgpt', 'gemini', 'kimi'];
export const AI_LABEL: Record<BiasAi, string> = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', kimi: 'Kimi' };
/** ChatGPT, because that is what Martin asked to test first; Claude answers until its key is on the server. */
export const DEFAULT_BIAS_AI: BiasAi = 'chatgpt';
const SETTING_KEY = 'bias_ai';

const KIMI_BASE = () => (process.env.KIMI_BASE_URL || 'https://api.moonshot.ai/v1').replace(/\/+$/, '');
export const aiKey = (ai: BiasAi): string => (ai === 'claude' ? process.env.ANTHROPIC_API_KEY
  : ai === 'chatgpt' ? process.env.OPENAI_API_KEY
  : ai === 'gemini' ? process.env.GEMINI_API_KEY
  : process.env.KIMI_API_KEY || process.env.MOONSHOT_API_KEY) || '';
export const aiKeyName = (ai: BiasAi) => ({ claude: 'ANTHROPIC_API_KEY', chatgpt: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', kimi: 'KIMI_API_KEY' }[ai]);
export const aiModel = (ai: BiasAi): string => (ai === 'claude' ? process.env.BIAS_MODEL || 'claude-sonnet-5-5'
  : ai === 'chatgpt' ? process.env.BIAS_OPENAI_MODEL || 'gpt-6.3-astra'
  : ai === 'gemini' ? process.env.BIAS_GEMINI_MODEL || 'gemini-pro-latest'
  : process.env.BIAS_KIMI_MODEL || 'kimi-k3.1-pro');

/** Which AI a stored note's model name belongs to. No model = a note from before 16 Dec 2026: Claude's. */
export function biasAuthor(model: string | null | undefined): string {
  const m = String(model || '');
  if (/^(gpt|o\d|chatgpt)/i.test(m)) return 'ChatGPT';
  if (/^gemini/i.test(m)) return 'Gemini';
  if (/^(kimi|moonshot)/i.test(m)) return 'Kimi';
  return 'Claude';
}

export function chosenBiasAi(db: any): BiasAi {
  try {
    const r: any = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING_KEY);
    const v = r ? JSON.parse(r.value) : null;
    return BIAS_AIS.includes(v) ? v : DEFAULT_BIAS_AI;
  } catch (e) { return DEFAULT_BIAS_AI; }
}
/** The AI that will actually be asked: the chosen one, or Claude while the chosen one has no key. */
export function effectiveBiasAi(db: any): BiasAi {
  const c = chosenBiasAi(db);
  return aiKey(c) ? c : 'claude';
}
export function biasAiState(db: any) {
  const chosen = chosenBiasAi(db), effective = effectiveBiasAi(db);
  return { chosen, effective, options: BIAS_AIS.map((id) => ({ id, label: AI_LABEL[id], model: aiModel(id), ready: !!aiKey(id), key_name: aiKeyName(id) })) };
}

/** THE SCHEMA AS CLAUDE TAKES IT. Claude's structured outputs have no
 *  `type: [x, "null"]`; a nullable field is `anyOf` with null. And it allows
 *  only 16 such fields in one schema: the first real morning run answered "400:
 *  Schemas contains too many parameters with union types (19 ... limit: 16)"
 *  (the note has 13 levels, 2 gap figures and 4 US figures that may be
 *  unknown). So the first 12 nullable fields become anyOf and the rest become
 *  optional instead (plain type, taken out of `required`): a field Claude
 *  leaves out reads as null everywhere downstream, which is what null meant. */
export function schemaForClaude(schema: any, maxUnions = 12): any {
  let unions = 0;
  const walk = (s: any): any => {
    if (Array.isArray(s)) return s.map(walk);
    if (!s || typeof s !== 'object') return s;
    const out: any = {};
    const optional: string[] = [];
    for (const [k, v] of Object.entries(s)) {
      if (k !== 'properties' || !v || typeof v !== 'object') { out[k] = walk(v); continue; }
      out.properties = {};
      for (const [name, prop] of Object.entries(v as Record<string, any>)) {
        if (prop && Array.isArray(prop.type) && prop.type.includes('null')) {
          const { type, ...rest } = prop;
          const real = type.filter((t: string) => t !== 'null');
          if (unions < maxUnions) { unions++; out.properties[name] = { ...rest, anyOf: [...real.map((t: string) => ({ type: t })), { type: 'null' }] }; }
          else { optional.push(name); out.properties[name] = { ...rest, type: real.length === 1 ? real[0] : real }; }
        } else out.properties[name] = walk(prop);
      }
    }
    if (optional.length && Array.isArray(out.required)) out.required = out.required.filter((r: string) => !optional.includes(r));
    return out;
  };
  return walk(schema);
}

/** The first JSON object in a reply that may be fenced or prefaced (Kimi has no schema mode). */
export function lenientJson(text: string): any {
  const t = String(text || '').trim();
  try { return JSON.parse(t); } catch (e) { /* fenced or prefaced */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('the reply was not JSON');
  return JSON.parse(t.slice(a, b + 1));
}

export type AskResult = { out: any; usage: any; model: string };
export type AskOpts = { system: string; user: string; schema: any; name: string; timeoutMs: number; effort?: string };

async function post(url: string, headers: Record<string, string>, body: any, timeoutMs: number, who: string): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${who} ${res.status}: ${j?.error?.message || j?.message || res.statusText}`);
    return j;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error(`${who} took longer than ${Math.round(timeoutMs / 1000)}s`);
    throw e;
  } finally { clearTimeout(timer); }
}

export async function askBiasAi(ai: BiasAi, o: AskOpts): Promise<AskResult> {
  const key = aiKey(ai), model = aiModel(ai), who = AI_LABEL[ai];
  if (!key) throw new Error(`${aiKeyName(ai)} is not set on the server`);

  if (ai === 'claude') {
    const j = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
      model, max_tokens: 16000, system: o.system,
      output_config: { effort: o.effort || process.env.BIAS_EFFORT || 'medium', format: { type: 'json_schema', schema: schemaForClaude(o.schema) } },
      messages: [{ role: 'user', content: o.user }],
    }, o.timeoutMs, who);
    if (j.stop_reason === 'refusal' || j.stop_reason === 'max_tokens') throw new Error(`Claude stopped early (${j.stop_reason})`);
    const text = (j.content || []).find((b: any) => b.type === 'text')?.text;
    if (!text) throw new Error('Claude returned no text');
    return { out: JSON.parse(text), usage: j.usage ?? null, model: String(j.model || model) };
  }

  if (ai === 'chatgpt') {
    const j = await post('https://api.openai.com/v1/responses', { authorization: `Bearer ${key}` }, {
      model, instructions: o.system, input: o.user,
      // THINKING SET TO HIGH (16 Dec 2026; Martin: "Use thinking to high for
      // ChatGPT"). With no effort sent, the first real morning note used 32
      // thinking tokens against Claude's 1,201 and Kimi's 2,206: ChatGPT was
      // barely thinking, which is no way to judge its accuracy.
      // BIAS_OPENAI_EFFORT can still change it.
      reasoning: { effort: process.env.BIAS_OPENAI_EFFORT || 'high' },
      text: { format: { type: 'json_schema', name: o.name, schema: o.schema, strict: true } },
      store: false,
    }, o.timeoutMs, who);
    if (j.status && j.status !== 'completed') throw new Error(`ChatGPT stopped early (${j.status}${j.incomplete_details?.reason ? `: ${j.incomplete_details.reason}` : ''})`);
    // The REST body has no output_text field: the text is inside the message item.
    let text: string | null = typeof j.output_text === 'string' ? j.output_text : null;
    for (const item of j.output || []) {
      if (text !== null || item?.type !== 'message') continue;
      for (const c of item.content || []) {
        if (c?.type === 'refusal') throw new Error(`ChatGPT refused: ${c.refusal || ''}`.trim());
        if (c?.type === 'output_text' && typeof c.text === 'string') { text = c.text; break; }
      }
    }
    if (!text) throw new Error('ChatGPT returned no text');
    return { out: JSON.parse(text), usage: j.usage ?? null, model: String(j.model || model) };
  }

  if (ai === 'gemini') {
    const j = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, {
      systemInstruction: { parts: [{ text: o.system }] },
      contents: [{ role: 'user', parts: [{ text: o.user }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: o.schema },
    }, o.timeoutMs, who);
    const cand = j.candidates?.[0];
    const text = (cand?.content?.parts || []).filter((p: any) => !p.thought && typeof p.text === 'string').map((p: any) => p.text).join('');
    if (!text) throw new Error(`Gemini returned no text${cand?.finishReason ? ` (${cand.finishReason})` : j.promptFeedback?.blockReason ? ` (${j.promptFeedback.blockReason})` : ''}`);
    return { out: lenientJson(text), usage: j.usageMetadata ?? null, model: String(j.modelVersion || model) };
  }

  // reasoning_effort is the K3 models' own field (low | high | max); the K2
  // ones take a different one, so it is sent only to a K3 name.
  const kimiEffort = /k3/i.test(model) ? { reasoning_effort: process.env.BIAS_KIMI_EFFORT || 'low' } : {};
  const kimiWait = Math.max(o.timeoutMs, Number(process.env.BIAS_KIMI_TIMEOUT_S || 170) * 1000);
  const j = await post(`${KIMI_BASE()}/chat/completions`, { authorization: `Bearer ${key}` }, {
    model, temperature: 1, ...kimiEffort, response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: `${o.system}\n\nReply with ONE JSON object and nothing else (no code fence, no words before or after). It must fit this JSON Schema exactly, every listed field present, null where a value is unknown:\n${JSON.stringify(o.schema)}` },
      { role: 'user', content: o.user },
    ],
  }, kimiWait, who);
  const text = String(j?.choices?.[0]?.message?.content || '');
  if (!text) throw new Error('Kimi returned no text');
  // The model name is the one asked for: Moonshot may echo an internal name
  // that does not begin with "kimi", and the author is read from this.
  return { out: lenientJson(text), usage: j.usage ?? null, model };
}

/** Is the key in place and the model's name accepted? One small GET per AI, nothing written. */
export async function checkBiasAi(ai: BiasAi): Promise<{ id: BiasAi; label: string; model: string; ok: boolean; error?: string }> {
  const key = aiKey(ai), model = aiModel(ai), base = { id: ai, label: AI_LABEL[ai], model };
  if (!key) return { ...base, ok: false, error: `${aiKeyName(ai)} is not set on the server` };
  try {
    const [url, headers]: [string, Record<string, string>] = ai === 'claude'
      ? [`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }]
      : ai === 'chatgpt' ? [`https://api.openai.com/v1/models/${encodeURIComponent(model)}`, { authorization: `Bearer ${key}` }]
      : ai === 'gemini' ? [`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, { 'x-goog-api-key': key }]
      : [`${KIMI_BASE()}/models`, { authorization: `Bearer ${key}` }];
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return { ...base, ok: false, error: `${AI_LABEL[ai]} ${r.status}: ${j?.error?.message || r.statusText}` };
    if (ai === 'kimi' && Array.isArray(j.data) && !j.data.some((m: any) => m.id === model)) {
      return { ...base, ok: false, error: `Kimi does not offer "${model}" to this key (it offers ${j.data.map((m: any) => m.id).slice(0, 12).join(', ')})` };
    }
    return { ...base, ok: true };
  } catch (e: any) { return { ...base, ok: false, error: String(e?.message || e) }; }
}

/** GET / PUT /api/bias/ai (the card's dropdown) and GET /api/bias/ai/check. */
export function registerBiasAi(app: any, db: any, jsonBody: any) {
  app.get('/api/bias/ai', (_req: any, res: any) => { res.setHeader('Cache-Control', 'no-store'); res.json(biasAiState(db)); });
  app.put('/api/bias/ai', jsonBody, (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const ai = req.body?.ai;
    if (!BIAS_AIS.includes(ai)) return res.status(400).json({ ok: false, error: `ai must be one of ${BIAS_AIS.join(', ')}` });
    db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(SETTING_KEY, JSON.stringify(ai), Date.now());
    console.log(`[bias] the AI is now ${AI_LABEL[ai as BiasAi]}${aiKey(ai) ? '' : ' (no key on the server yet: Claude answers)'}`);
    res.json({ ok: true, ...biasAiState(db) });
  });
  app.get('/api/bias/ai/check', async (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...biasAiState(db), checks: await Promise.all(BIAS_AIS.map(checkBiasAi)) });
  });
}
