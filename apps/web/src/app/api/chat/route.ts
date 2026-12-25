import { streamText, tool, jsonSchema, type ToolSet } from 'ai';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildGenieSystemPrompt } from '@twiggy/core';
import { getRequestToken, handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { resolveChatModel, resolveFallbackModel } from '@/lib/llm';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function getBaseUrl(req: Request): string {
  // Prefer the actual request host so Vercel previews and production always call their own /mcp.
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (host) {
    const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? 'http';
    return `${proto}://${host}`;
  }
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
  return 'http://localhost:3000';
}

function formatChatError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('tokens per minute')) {
    const retryMatch = raw.match(/try again in\s+([\d.]+\s*(?:ms|s))/i);
    const waitHint = retryMatch?.[1] ? ` Try again in ~${retryMatch[1]}.` : ' Please wait a few seconds and retry.';
    return `LLM rate limit reached (${raw.includes('TPM') ? 'tokens/min limit' : 'quota'}).${waitHint}`;
  }
  if (lower.includes('per day') || lower.includes('rpd')) {
    return 'LLM daily quota exhausted for the configured API key. Try switching LLM_MODEL or provider.';
  }
  if (lower.includes('unauthorized') || lower.includes('invalid api key') || lower.includes('401')) {
    return 'LLM authentication failed. Check your API key in environment variables.';
  }
  return raw || 'Unexpected error while generating Genie reply.';
}

/**
 * Compacts verbose MCP payloads before sending them back into the LLM context
 * to stay comfortably inside tight provider TPM limits (e.g. Groq free tier 8,000 TPM)
 * without altering the full typed /mcp contract for external clients.
 */
function compactToolResultForLlm(toolName: string, parsed: unknown): unknown {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const obj = parsed as Record<string, unknown>;
  if (obj.error) return obj;

  if (toolName === 'search_restaurants' && Array.isArray(obj.restaurants)) {
    const rows = (obj.restaurants as Array<Record<string, unknown>>).slice(0, 5).map((r) => ({
      id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      etaMin: r.estimatedEtaMinutes,
      open: r.isOpen,
      minPrice: r.minSafePrice,
      safeCount: r.safeDishCount,
      ...(r.injectionFlagged ? { sanitized: true } : {}),
    }));
    return {
      count: obj.count,
      showing: rows.length,
      restaurants: rows,
    };
  }

  if (toolName === 'get_menu' && obj.restaurant && Array.isArray(obj.dishes)) {
    const r = obj.restaurant as Record<string, unknown>;
    const allDishes = obj.dishes as Array<Record<string, unknown>>;
    const safeDishes = allDishes.filter((d) => d.safeForUser);
    const unsafeDishes = allDishes.filter((d) => !d.safeForUser);
    const picked = [...safeDishes.slice(0, 8), ...unsafeDishes.slice(0, 2)].map((d) => ({
      id: d.id,
      name: d.name,
      veg: d.vegType,
      ...(d.jainFriendly ? { jain: true } : {}),
      spice: d.spiceLevel,
      price: d.price,
      etaMin: d.deliveryEtaMinutes,
      rating: d.rating,
      allergens: d.allergens,
      safe: d.safeForUser,
      ...(Array.isArray(d.blockedReasons) && d.blockedReasons.length > 0
        ? { blocked: d.blockedReasons }
        : {}),
    }));
    return {
      restaurant: {
        id: r.id,
        name: r.name,
        cuisine: r.cuisine,
        open: r.isOpen,
        etaMin: r.estimatedEtaMinutes,
        ...(r.injectionFlagged ? { sanitized: true } : {}),
      },
      totalDishes: allDishes.length,
      safeCount: safeDishes.length,
      dishes: picked,
    };
  }

  if (toolName === 'view_cart' && Array.isArray(obj.items)) {
    const rest = obj.restaurant as Record<string, unknown> | null;
    return {
      restaurant: rest ? { id: rest.id, name: rest.name, open: rest.isOpen } : null,
      items: (obj.items as Array<Record<string, unknown>>).map((i) => ({
        id: i.dishId,
        name: i.name,
        qty: i.quantity,
        price: i.unitPrice,
        lineTotal: i.lineTotal,
        ...(i.safeForUser === false ? { blocked: i.blockedReasons } : {}),
      })),
      subtotal: obj.subtotal,
      etaMin: obj.estimatedEtaMinutes,
      above2000: obj.exceedsHighValueThreshold,
    };
  }

  if (toolName === 'preview_order' && Array.isArray(obj.items)) {
    const rest = obj.restaurant as Record<string, unknown> | null;
    return {
      confirmation_id: obj.confirmation_id,
      expires_at: obj.expires_at,
      restaurant: rest ? { id: rest.id, name: rest.name } : null,
      items: (obj.items as Array<Record<string, unknown>>).map((i) => ({
        id: i.dishId,
        name: i.name,
        qty: i.quantity,
        lineTotal: i.lineTotal,
      })),
      total_amount: obj.total_amount,
      delivery_address: obj.delivery_address,
      estimated_eta_minutes: obj.estimated_eta_minutes,
      requires_high_value_confirm: obj.requires_high_value_confirm,
    };
  }

  return parsed;
}

export async function POST(req: Request) {
  let user;
  let token: string | null = null;
  try {
    user = await requireAuthenticatedUser(req);
    token = await getRequestToken(req);
  } catch (err) {
    console.error('[chat:auth:error]', err);
    return handleRouteError(err);
  }

  let body: { messages?: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'INVALID_JSON' }), { status: 400 });
  }

  let model;
  try {
    model = resolveChatModel();
  } catch (err) {
    console.error('[chat:llm:config:error]', err);
    return new Response(
      JSON.stringify({
        error: 'LLM_NOT_CONFIGURED',
        message: err instanceof Error ? err.message : 'LLM is not configured.',
      }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }

  const service = getService();
  const memorySummary = await service.getPreferenceMemorySummary(user);

  // Connect to the exact same remote /mcp endpoint using the authenticated user's Bearer token
  const mcpUrl = new URL(`${getBaseUrl(req)}/mcp`);
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token ?? ''}`,
      },
    },
  });

  const mcpClient = new Client({ name: 'twiggy-genie-web', version: '1.0.0' });
  try {
    await mcpClient.connect(transport);
  } catch (err) {
    console.error('[chat:mcp:connect:error]', mcpUrl.toString(), err);
    return handleRouteError(err);
  }

  let closed = false;
  const closeClient = async () => {
    if (closed) return;
    closed = true;
    await mcpClient.close().catch(() => {});
  };
  req.signal.addEventListener('abort', () => {
    void closeClient();
  });

  try {
    const listed = await mcpClient.listTools();
    const aiTools: ToolSet = {};

    for (const t of listed.tools) {
      aiTools[t.name] = tool({
        description: t.description ?? t.name,
        parameters: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: async (args) => {
          const startedAt = Date.now();
          try {
            const res = await mcpClient.callTool({
              name: t.name,
              arguments: (args ?? {}) as Record<string, unknown>,
            });
            const textPart = Array.isArray(res.content)
              ? res.content.find((c): c is { type: 'text'; text: string } => c.type === 'text')
              : undefined;
            if (!textPart) {
              console.log(`[chat:tool] ${t.name} ok (${Date.now() - startedAt}ms)`);
              return res;
            }
            try {
              const parsed = JSON.parse(textPart.text);
              const compacted = compactToolResultForLlm(t.name, parsed);
              console.log(
                `[chat:tool] ${t.name} ${res.isError ? 'BLOCKED' : 'ok'} (${Date.now() - startedAt}ms, ${textPart.text.length}->${JSON.stringify(compacted).length} chars)`,
              );
              return compacted;
            } catch {
              return { text: textPart.text, isError: res.isError ?? false };
            }
          } catch (toolErr) {
            console.error(`[chat:tool:error] ${t.name}`, args, toolErr);
            throw toolErr;
          }
        },
      });
    }

    // Keep only the last 8 messages to avoid ballooning TPM across multi-turn chats.
    const recentMessages = (body.messages ?? []).slice(-8);
    const systemPrompt = buildGenieSystemPrompt({
      name: user.name,
      city: user.city,
      address: user.address,
      diet: user.diet,
      allergens: user.allergens,
      budget: user.budget,
      memorySummary,
    });

    const runStream = (activeModel: typeof model, isFallback = false) =>
      streamText({
        model: activeModel,
        system: systemPrompt,
        messages: recentMessages,
        tools: aiTools,
        maxSteps: 6,
        maxTokens: 600,
        maxRetries: 0, // handled cleanly by createRateLimitRetryFetch() with exact Retry-After wait
        onError: ({ error }) => {
          console.error(`[chat:stream:error${isFallback ? ':fallback' : ''}]`, error);
          void closeClient();
        },
        onFinish: async ({ finishReason, usage }) => {
          console.log(
            `[chat:finish${isFallback ? ':fallback' : ''}] reason=${finishReason} promptTokens=${usage?.promptTokens ?? 0} completionTokens=${usage?.completionTokens ?? 0}`,
          );
          await closeClient();
        },
      });

    let result;
    try {
      result = runStream(model);
    } catch (primaryErr) {
      const fallbackModel = resolveFallbackModel();
      if (!fallbackModel) throw primaryErr;
      console.warn('[chat:fallback] switching to FALLBACK_LLM_MODEL after primary init error:', primaryErr);
      result = runStream(fallbackModel, true);
    }

    return result.toDataStreamResponse({
      getErrorMessage: (err) => {
        const formatted = formatChatError(err);
        console.error('[chat:client:error]', formatted, err);
        return formatted;
      },
    });
  } catch (err) {
    console.error('[chat:route:error]', err);
    await closeClient();
    return handleRouteError(err);
  }
}
