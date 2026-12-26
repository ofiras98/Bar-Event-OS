// Sends a photographed supplier document to the reading service and returns plain data. Key and model name come from the server settings only.
import { SCHEMA, PROMPT } from './scan.js';
import { Err } from './tx.js';
const b64 = m => ({ type: 'base64', media_type: m.mime, data: m.data });
export function docReader({ key, model, baseURL, maxRetries = 2 }) {
  if (!key || !model) return null; let client;
  return async files => {
    const { default: SDK } = await import('@anthropic-ai/sdk'); client ||= new SDK({ apiKey: key, baseURL, maxRetries, timeout: 120_000 }); const use = { in: 0, out: 0 };
    const ask = async () => { const r = await client.beta.messages.create({
      model, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', thinking: { type: 'adaptive' }, output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } }, system: PROMPT,
      messages: [{ role: 'user', content: [...files.map(f => ({ type: f.mime === 'application/pdf' ? 'document' : 'image', source: b64(f) })), { type: 'text', text: files.length > 1 ? 'These are the pages of one document, in order. Read it.' : 'Read this document.' }] }],
    }); const u = r.usage; use.in += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); use.out += u.output_tokens || 0; return r; };
    try {
      let r = await ask(); if (r.stop_reason === 'schema_enforcement_failed') r = await ask();
      if (r.stop_reason === 'max_tokens') throw new Err('scan-long', 'המסמך ארוך מדי לקריאה אחת. אפשר לצלם אותו בשני חלקים.', 422);
      const t = r.stop_reason === 'end_turn' && r.content.filter(b => b.type === 'text').at(-1)?.text; if (!t) throw new Err('scan-failed', 'לא הצלחנו לקרוא את המסמך. כדאי לצלם שוב, או למלא ידנית.', 422);
      return { data: JSON.parse(t), use };
    } catch (e) {
      const out = e instanceof Err ? e : e instanceof SyntaxError ? new Err('scan-failed', 'לא הצלחנו לקרוא את המסמך. כדאי לצלם שוב, או למלא ידנית.', 422)
        : e instanceof SDK.AuthenticationError || e instanceof SDK.PermissionDeniedError ? new Err('scan-key', 'שירות הקריאה לא מקבל את המפתח שלנו. צריך לעדכן מפתח בהגדרות השרת.', 503)
        : e instanceof SDK.RateLimitError ? new Err('scan-busy', 'שירות הקריאה עמוס כרגע. אפשר לנסות שוב בעוד דקה.', 503)
        : e instanceof SDK.BadRequestError ? new Err('scan-refused', 'שירות הקריאה לא קיבל את הקובץ. כדאי לצלם שוב, או למלא ידנית.', 422)
        : new Err('scan-down', 'שירות הקריאה לא עונה כרגע. הצילום נשמר, ואפשר לנסות שוב או למלא ידנית.', 503);
      if (!(e instanceof Err)) console.error('reader', e?.status || e?.name, String(e?.message).slice(0, 200)); out.use = use; throw out;
    }
  };
}
