'use strict';

/**
 * Unified AI entry point for Job Application Agent (Architecture Rule #3).
 * Supports OpenAI, Anthropic, and Gemini via a single switch statement.
 */

function settings() {
  const provider = String(process.env.AI_PROVIDER || 'gemini').toLowerCase();
  const keys = {
    openai: process.env.OPENAI_API_KEY || '',
    anthropic: process.env.ANTHROPIC_API_KEY || '',
    gemini: process.env.GEMINI_API_KEY || '',
  };
  return { provider, configured: Boolean(keys[provider]), keys };
}

async function complete({ system, prompt, provider = settings().provider, fetchImpl = (...args) => fetch(...args) } = {}) {
  const cleanPrompt = String(prompt || '').trim().slice(0, 4000);
  if (!cleanPrompt) throw Object.assign(new Error('Prompt is required.'), { status: 400 });

  const cfg = settings();
  const active = String(provider || cfg.provider).toLowerCase();

  switch (active) {
    case 'openai': {
      if (!cfg.keys.openai) break;
      const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.keys.openai}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          messages: [{ role: 'system', content: system }, { role: 'user', content: cleanPrompt }],
        }),
      });
      const data = await res.json();
      if (res.ok && data?.choices?.[0]?.message?.content) {
        return { provider: 'openai', text: data.choices[0].message.content.trim() };
      }
      break;
    }
    case 'anthropic': {
      if (!cfg.keys.anthropic) break;
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': cfg.keys.anthropic, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest',
          max_tokens: 600,
          system,
          messages: [{ role: 'user', content: cleanPrompt }],
        }),
      });
      const data = await res.json();
      if (res.ok && data?.content?.[0]?.text) {
        return { provider: 'anthropic', text: data.content[0].text.trim() };
      }
      break;
    }
    case 'gemini': {
      if (!cfg.keys.gemini) break;
      const model = process.env.GEMINI_MODEL || process.env.AI_MODEL || 'gemini-flash-latest';
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.keys.gemini)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: `${system}\n\n${cleanPrompt}` }] }] }),
        }
      );
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (res.ok && text) return { provider: 'gemini', text: text.trim() };
      break;
    }
    default:
      break;
  }

  return { provider: 'fallback', text: null };
}

module.exports = { settings, complete };
