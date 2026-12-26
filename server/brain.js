// One step of the assistant's conversation with the language service. Key and model name come from the server settings only.
import { Err } from './tx.js';
export const ANSWER = { type: 'object', additionalProperties: false, required: ['text', 'level', 'missing', 'links', 'needs_person'], properties: {
  text: { type: 'string', description: 'The answer itself, in the language of the question. Plain text, no markdown.' },
  level: { type: 'string', enum: ['explain', 'recommend', 'action'] },
  missing: { type: 'array', items: { type: 'string' }, description: 'Facts that are missing or partial and could change the answer. Empty when nothing is missing.' },
  links: { type: 'array', items: { type: 'string' }, description: 'Ids of the records the answer rests on, at most 6.' },
  needs_person: { type: 'boolean', description: 'True when a person has to take over or check before this answer is used.' } } };
export function brainOf({ key, model, baseURL, maxRetries = 2 }) {
  if (!key || !model) return null; let client;
  return { kind: 'live', async step({ system, tools, messages, effort = 'medium' }) {
    const { default: SDK } = await import('@anthropic-ai/sdk'); client ||= new SDK({ apiKey: key, baseURL, maxRetries, timeout: 90_000 });
    try {
      return await client.beta.messages.create({ model, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', thinking: { type: 'adaptive' }, output_config: { effort, format: { type: 'json_schema', schema: ANSWER } }, cache_control: { type: 'ephemeral' }, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], tools, messages });
    } catch (e) {
      console.error('agent', e?.status || e?.name, String(e?.message).slice(0, 200));
      throw e instanceof SDK.AuthenticationError || e instanceof SDK.PermissionDeniedError ? new Err('agent-key', 'שירות הבינה לא מקבל את המפתח שלנו. צריך לעדכן מפתח בהגדרות השרת.', 503) : e instanceof SDK.RateLimitError ? new Err('agent-busy', 'הסוכן עמוס כרגע. אפשר לנסות שוב בעוד דקה.', 503) : new Err('agent-down', 'הסוכן לא עונה כרגע. אפשר לנסות שוב בעוד דקה.', 503);
    }
  } };
}
