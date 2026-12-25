import { streamText, tool, jsonSchema, type ToolSet } from 'ai';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildGenieSystemPrompt } from '@twiggy/core';
import { getRequestToken, handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { resolveChatModel } from '@/lib/llm';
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

export async function POST(req: Request) {
  let user;
  let token: string | null = null;
  try {
    user = await requireAuthenticatedUser(req);
    token = await getRequestToken(req);
  } catch (err) {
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
  await mcpClient.connect(transport);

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
          const res = await mcpClient.callTool({
            name: t.name,
            arguments: (args ?? {}) as Record<string, unknown>,
          });
          const textPart = Array.isArray(res.content)
            ? res.content.find((c): c is { type: 'text'; text: string } => c.type === 'text')
            : undefined;
          if (!textPart) return res;
          try {
            return JSON.parse(textPart.text);
          } catch {
            return { text: textPart.text, isError: res.isError ?? false };
          }
        },
      });
    }

    const result = streamText({
      model,
      system: buildGenieSystemPrompt({
        name: user.name,
        city: user.city,
        address: user.address,
        diet: user.diet,
        allergens: user.allergens,
        budget: user.budget,
        memorySummary,
      }),
      messages: body.messages ?? [],
      tools: aiTools,
      maxSteps: 8,
      onFinish: async () => {
        await closeClient();
      },
    });

    return result.toDataStreamResponse();
  } catch (err) {
    await closeClient();
    return handleRouteError(err);
  }
}
