// One question to Claude with an answer in a fixed form, for the features that need judgment. Uses the same key as the
// other AI features, counts what it costs, and is never called without someone having set that key. Mixed into the Manager.
import { UserError } from './errors.js';
import { Scout } from './scout.js';

export const askai = {
  async askAi({ system, schema, content, effort = 'medium' }) {
    const { Anthropic, client } = await this.scout.client();
    let r;
    try {
      r = await client.beta.messages.create({ model: 'claude-opus-5-5', max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', system,
        output_config: { effort, format: { type: 'json_schema', schema } }, messages: [{ role: 'user', content }] });
    } catch (e) { throw Scout.failure(e, Anthropic); }
    const cost = Math.round(Scout.price(r.usage) * 1000) / 1000;
    this.scout.keep({ spent: Math.round(((this.scout.conf().spent || 0) + cost) * 100) / 100 });
    if (r.stop_reason === 'refusal') throw new UserError('The AI would not answer this one.');
    if (r.stop_reason === 'max_tokens') throw new UserError('The answer was too long. Try it with something simpler.');
    try { return { data: JSON.parse(r.content.find(b => b.type === 'text')?.text || ''), cost }; } catch { throw new UserError('The AI gave an answer that could not be read. Try again.', { status: 502 }); }
  },
};
export const jpegBlock = buf => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buf.toString('base64') } });
