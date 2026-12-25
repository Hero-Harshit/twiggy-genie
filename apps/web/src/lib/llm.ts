import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createThoughtSignatureFetch } from './google-fetch';

/**
 * Resolves the configured LLM from environment variables without hardcoding any retired model ID.
 * Supports:
 *  - LLM_PROVIDER=google (default) with GOOGLE_GENERATIVE_AI_API_KEY
 *  - LLM_PROVIDER=openai or openai-compatible (Groq, OpenRouter, etc.) with OPENAI_API_KEY (+ optional OPENAI_BASE_URL)
 */
/**
 * Retries transient 429 TPM rate-limit responses (e.g. Groq free tier 8,000 TPM)
 * by honoring the provider's Retry-After / "try again in Xs" hint up to 2 times.
 */
function createRateLimitRetryFetch(): typeof fetch {
  return async (input, init) => {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(input, init);
      if (res.status !== 429 || attempt === maxAttempts) {
        return res;
      }
      const cloned = res.clone();
      const bodyText = await cloned.text().catch(() => '');
      // Do not retry daily quota exhaustion (RPD)
      if (/per day|rpd/i.test(bodyText)) {
        return res;
      }
      let waitMs = 2500 * attempt;
      const retryHeader = res.headers.get('retry-after');
      if (retryHeader && Number.isFinite(Number(retryHeader))) {
        waitMs = Math.ceil(Number(retryHeader) * 1000) + 400;
      } else {
        const matchSec = bodyText.match(/try again in\s+([\d.]+)\s*s\b/i);
        const matchMs = bodyText.match(/try again in\s+([\d.]+)\s*ms\b/i);
        if (matchSec?.[1]) waitMs = Math.ceil(Number(matchSec[1]) * 1000) + 500;
        else if (matchMs?.[1]) waitMs = Math.ceil(Number(matchMs[1])) + 500;
      }
      waitMs = Math.min(waitMs, 20_000);
      console.log(`[llm:retry] 429 TPM limit hit (attempt ${attempt}/${maxAttempts}), waiting ${waitMs}ms...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
    return fetch(input, init);
  };
}

export function resolveChatModel() {
  const provider = (process.env.LLM_PROVIDER ?? 'google').toLowerCase();
  const modelId = process.env.LLM_MODEL?.trim();

  if (!modelId) {
    throw new Error(
      'LLM_MODEL is not set. Please set LLM_MODEL (and the matching provider API key) in .env.',
    );
  }

  if (provider === 'google') {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) {
      throw new Error('GOOGLE_GENERATIVE_AI_API_KEY is not set.');
    }
    const google = createGoogleGenerativeAI({
      apiKey,
      fetch: createThoughtSignatureFetch(),
    });
    return google(modelId);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(`OPENAI_API_KEY is not set for provider "${provider}".`);
  }
  const openai = createOpenAI({
    apiKey,
    baseURL: process.env.OPENAI_BASE_URL || undefined,
    fetch: createRateLimitRetryFetch(),
  });
  return openai(modelId);
}

/**
 * Optional fallback model used automatically if the primary model exhausts quota (429/RPD).
 * Configure via FALLBACK_LLM_PROVIDER + FALLBACK_LLM_MODEL (reuses existing API keys).
 */
export function resolveFallbackModel() {
  const fallbackModelId = process.env.FALLBACK_LLM_MODEL?.trim();
  if (!fallbackModelId) return null;

  const fallbackProvider = (process.env.FALLBACK_LLM_PROVIDER ?? 'google').toLowerCase();
  if (fallbackProvider === 'google') {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) return null;
    return createGoogleGenerativeAI({
      apiKey,
      fetch: createThoughtSignatureFetch(),
    })(fallbackModelId);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return createOpenAI({
    apiKey,
    baseURL: process.env.OPENAI_BASE_URL || undefined,
    fetch: createRateLimitRetryFetch(),
  })(fallbackModelId);
}
