import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createThoughtSignatureFetch } from './google-fetch';

/**
 * Resolves the configured LLM from environment variables without hardcoding any retired model ID.
 * Supports:
 *  - LLM_PROVIDER=google (default) with GOOGLE_GENERATIVE_AI_API_KEY
 *  - LLM_PROVIDER=openai or openai-compatible (Groq, OpenRouter, etc.) with OPENAI_API_KEY (+ optional OPENAI_BASE_URL)
 */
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
  });
  return openai(modelId);
}
