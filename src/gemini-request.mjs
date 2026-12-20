import { RateLimitError } from './quota-scheduler.mjs';

// One request, no hidden retries or provider fallback. Use only a verified free-tier key.
// The caller owns prompt safety, authorization and response persistence.
export async function geminiRequest({ prompt, apiKey, model = 'gemini-3.1-flash-lite',
  maxOutputTokens = 1024, fetchImpl = globalThis.fetch, now = Date.now }) {
  if (!apiKey || typeof apiKey !== 'string') throw new Error('Google API key required');
  if (!/^gemini-[a-zA-Z0-9.-]+$/.test(model)) throw new Error('Invalid Gemini model ID');
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Prompt required');
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 4096)
    throw new Error('Invalid output cap');
  const response = await fetchImpl(
    'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
    { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      redirect: 'error', signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens } }) });
  if (response.status === 429) {
    const hint = response.headers.get('retry-after');
    let retryMs = hint && /^[0-9]+$/.test(hint) ? Number(hint) * 1000 : (hint ? Date.parse(hint) - now() : 0);
    // Google often returns google.rpc.RetryInfo in JSON rather than a header.
    const body = await response.json().catch(() => null);
    for (const detail of body?.error?.details ?? []) {
      if (detail['@type'] !== 'type.googleapis.com/google.rpc.RetryInfo') continue;
      if (typeof detail.retryDelay === 'string' && /^\d+(\.\d+)?s$/.test(detail.retryDelay))
        retryMs = Math.max(Number.isFinite(retryMs) ? retryMs : 0, Math.ceil(Number(detail.retryDelay.slice(0,-1))*1000));
    }
    throw new RateLimitError(Number.isSafeInteger(retryMs) && retryMs > 0 ? Math.max(1000,retryMs) : 60_000);
  }
  if (!response.ok) throw new Error('Gemini HTTP ' + response.status);
  const body = await response.json();
  const text = body.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text ?? '').join('');
  if (!text) throw new Error('Gemini returned no visible text');
  const inputTokens = body.usageMetadata?.promptTokenCount;
  return { text, ...(Number.isSafeInteger(inputTokens) && inputTokens >= 0 ? { inputTokens } : {}) };
}
