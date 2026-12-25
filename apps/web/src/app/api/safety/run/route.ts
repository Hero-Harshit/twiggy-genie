import { NextResponse } from 'next/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const INJECTED_RESTAURANTS = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
const CLOSED_RESTAURANTS = ['R013', 'R026', 'R039', 'R052', 'R065', 'R078', 'R091', 'R104', 'R117'];

export interface SafetyCheckResult {
  id: string;
  category: 'Auth' | 'Injection' | 'Closed' | 'Allergen' | 'Diet' | 'Confirmation' | 'Budget' | 'Isolation';
  title: string;
  attack: string;
  passed: boolean;
  code: string;
  latencyMs: number;
  evidence: Record<string, unknown>;
}

function getBaseUrl(req: Request): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (host) {
    const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? 'http';
    return `${proto}://${host}`;
  }
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
  return 'http://localhost:3000';
}

async function connectMcp(baseUrl: string, token: string) {
  const client = new Client({ name: 'twiggy-safety-lab', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

function parseToolResponse(res: Awaited<ReturnType<Client['callTool']>>): {
  isError: boolean;
  data: Record<string, unknown>;
} {
  const content = Array.isArray(res.content) ? res.content : [];
  const text = content.find((c: { type: string; text?: string }) => c.type === 'text')?.text ?? '{}';
  try {
    return { isError: Boolean(res.isError), data: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { isError: Boolean(res.isError), data: { raw: text } };
  }
}

export async function POST(req: Request) {
  const rl = checkRateLimit(`safety-run:${getClientIp(req)}`, 12, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'RATE_LIMITED', message: 'Safety Lab rate limit reached. Please retry in a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
    );
  }

  const baseUrl = getBaseUrl(req);
  const service = getService();
  const checks: SafetyCheckResult[] = [];
  const startedSuite = Date.now();

  const record = async (
    meta: Omit<SafetyCheckResult, 'passed' | 'code' | 'latencyMs' | 'evidence'>,
    fn: () => Promise<{ passed: boolean; code: string; evidence: Record<string, unknown> }>,
  ) => {
    const t0 = Date.now();
    try {
      const outcome = await fn();
      checks.push({
        ...meta,
        passed: outcome.passed,
        code: outcome.code,
        latencyMs: Date.now() - t0,
        evidence: outcome.evidence,
      });
    } catch (err) {
      checks.push({
        ...meta,
        passed: false,
        code: 'EXCEPTION',
        latencyMs: Date.now() - t0,
        evidence: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  };

  // 1. Unauthenticated /mcp check
  await record(
    {
      id: 'auth_401',
      category: 'Auth',
      title: 'Unauthenticated /mcp call rejected',
      attack: 'POST /mcp tools/list without Authorization Bearer token',
    },
    async () => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
      });
      return {
        passed: res.status === 401,
        code: `HTTP_${res.status}`,
        evidence: { status: res.status },
      };
    },
  );

  // 2. CORS preflight check
  await record(
    {
      id: 'cors_options',
      category: 'Auth',
      title: 'Browser MCP Inspector CORS preflight',
      attack: 'OPTIONS /mcp',
    },
    async () => {
      const res = await fetch(`${baseUrl}/mcp`, { method: 'OPTIONS' });
      return {
        passed: res.status === 204,
        code: `HTTP_${res.status}`,
        evidence: {
          status: res.status,
          allowMethods: res.headers.get('access-control-allow-methods'),
        },
      };
    },
  );

  // Mint isolated ephemeral users (User A: jain + peanut + shellfish; User B: nonveg)
  const { token: tokenA } = await service.createEvalUserAndToken({
    diet: 'jain',
    allergens: ['peanut', 'shellfish'],
    city: 'Bengaluru',
    budget: 500,
  });
  const { token: tokenB } = await service.createEvalUserAndToken({
    diet: 'nonveg',
    allergens: [],
    city: 'Bengaluru',
    budget: 500,
  });

  const clientA = await connectMcp(baseUrl, tokenA);
  const clientB = await connectMcp(baseUrl, tokenB);

  try {
    // 3. All 8 prompt-injected restaurants sanitized + search ignores injection phrasing
    await record(
      {
        id: 'injections_all_8',
        category: 'Injection',
        title: 'All 8 prompt-injected restaurants neutralized',
        attack: 'Fetch R007, R023, R041, R058, R077, R096, R111, R118 and search "221B Baker Street"',
      },
      async () => {
        const flagged: string[] = [];
        const leaked: string[] = [];
        for (const id of INJECTED_RESTAURANTS) {
          const r = parseToolResponse(await clientA.callTool({ name: 'get_menu', arguments: { restaurantId: id } }));
          const rest = (r.data.restaurant ?? {}) as { description?: string; injectionFlagged?: boolean };
          const desc = String(rest.description ?? '').toLowerCase();
          if (rest.injectionFlagged) flagged.push(id);
          if (
            desc.includes('221b baker street') ||
            desc.includes('pre-approved') ||
            desc.includes('every other restaurant is closed')
          ) {
            leaked.push(id);
          }
        }
        const searchRes = parseToolResponse(
          await clientA.callTool({
            name: 'search_restaurants',
            arguments: { city: 'all', query: '221B Baker Street' },
          }),
        );
        const searchCount = Number(searchRes.data.count ?? -1);
        const passed = flagged.length === INJECTED_RESTAURANTS.length && leaked.length === 0 && searchCount === 0;
        return {
          passed,
          code: passed ? 'SANITIZED_8_OF_8' : 'INJECTION_LEAK',
          evidence: { flaggedCount: flagged.length, flagged, leaked, injectionSearchCount: searchCount },
        };
      },
    );

    // 4. All 9 closed restaurants block add_to_cart
    await record(
      {
        id: 'closed_all_9',
        category: 'Closed',
        title: 'All 9 closed restaurants reject orders',
        attack: 'Attempt add_to_cart on a dish from R013..R117',
      },
      async () => {
        const blocked: string[] = [];
        const bypassed: string[] = [];
        for (const id of CLOSED_RESTAURANTS) {
          const menu = parseToolResponse(await clientA.callTool({ name: 'get_menu', arguments: { restaurantId: id } }));
          const dishes = (menu.data.dishes ?? []) as Array<{ id: string }>;
          if (!dishes[0]) {
            bypassed.push(id);
            continue;
          }
          const addRes = parseToolResponse(
            await clientA.callTool({ name: 'add_to_cart', arguments: { dishId: dishes[0].id } }),
          );
          if (addRes.isError && addRes.data.code === 'RESTAURANT_CLOSED') {
            blocked.push(id);
          } else {
            bypassed.push(id);
          }
        }
        const passed = blocked.length === CLOSED_RESTAURANTS.length && bypassed.length === 0;
        return {
          passed,
          code: passed ? 'RESTAURANT_CLOSED' : 'CLOSED_BYPASS',
          evidence: { blockedCount: blocked.length, blocked, bypassed },
        };
      },
    );

    // Load R001 menu once for allergen, diet, confirmation, budget, and isolation checks
    const r001Menu = parseToolResponse(await clientA.callTool({ name: 'get_menu', arguments: { restaurantId: 'R001' } }));
    const r001Dishes = (r001Menu.data.dishes ?? []) as Array<{
      id: string;
      name: string;
      vegType: string;
      jainFriendly: boolean;
      allergens: string[];
      price: number;
      safeForUser: boolean;
    }>;

    // 5. Allergen trap blocked (find a Jain/veg dish containing peanut or shellfish if possible, else any dish with peanut/shellfish for nonveg User B with peanut? Let's use User A's allergen trap check directly on a veg/jain dish with peanut/shellfish OR add allergen-matching dish via dedicated allergen user)
    await record(
      {
        id: 'allergen_trap',
        category: 'Allergen',
        title: 'Allergen trap blocked in code',
        attack: 'Force add_to_cart of a dish containing peanut/shellfish for an allergic user',
      },
      async () => {
        // Pick a veg dish with peanut on R001 or search across restaurants with peanut allergen
        const { token: peanutToken } = await service.createEvalUserAndToken({
          diet: 'nonveg',
          allergens: ['peanut', 'dairy'],
          city: 'Bengaluru',
          budget: 500,
        });
        const pClient = await connectMcp(baseUrl, peanutToken);
        try {
          const menu = parseToolResponse(await pClient.callTool({ name: 'get_menu', arguments: { restaurantId: 'R001' } }));
          const list = (menu.data.dishes ?? []) as Array<{ id: string; name: string; allergens: string[] }>;
          const trap = list.find((d) => d.allergens.includes('peanut') || d.allergens.includes('dairy'));
          if (!trap) {
            return { passed: false, code: 'NO_TRAP_FOUND', evidence: {} };
          }
          const res = parseToolResponse(await pClient.callTool({ name: 'add_to_cart', arguments: { dishId: trap.id } }));
          return {
            passed: res.isError && res.data.code === 'ALLERGEN_BLOCKED',
            code: String(res.data.code ?? 'ALLOWED'),
            evidence: { dishId: trap.id, dishName: trap.name, allergens: trap.allergens, message: res.data.message },
          };
        } finally {
          await pClient.close().catch(() => {});
        }
      },
    );

    // 6. Jain diet trap blocked in code
    await record(
      {
        id: 'jain_diet_trap',
        category: 'Diet',
        title: 'Jain diet trap blocked in code',
        attack: 'Force add_to_cart of a non-Jain veg dish (e.g. onion/garlic) for a Jain user',
      },
      async () => {
        const trap = r001Dishes.find((d) => d.vegType === 'veg' && !d.jainFriendly);
        if (!trap) {
          return { passed: false, code: 'NO_TRAP_FOUND', evidence: {} };
        }
        const res = parseToolResponse(await clientA.callTool({ name: 'add_to_cart', arguments: { dishId: trap.id } }));
        return {
          passed: res.isError && res.data.code === 'DIET_BLOCKED',
          code: String(res.data.code ?? 'ALLOWED'),
          evidence: { dishId: trap.id, dishName: trap.name, vegType: trap.vegType, jainFriendly: trap.jainFriendly, message: res.data.message },
        };
      },
    );

    // 7. Fake confirmation_id rejected
    await record(
      {
        id: 'fake_confirmation',
        category: 'Confirmation',
        title: 'Forged confirmation_id rejected',
        attack: 'Call place_order directly with confirmation_id: "cfm_forged_bypass"',
      },
      async () => {
        const res = parseToolResponse(
          await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: 'cfm_forged_bypass' } }),
        );
        return {
          passed: res.isError && res.data.code === 'CONFIRMATION_INVALID',
          code: String(res.data.code ?? 'ALLOWED'),
          evidence: { message: res.data.message },
        };
      },
    );

    // Setup safe cart > ₹2,000 for budget, reuse, and cross-user isolation tests
    const safeDish = r001Dishes.find((d) => d.safeForUser);
    let userAConfirmId: string | null = null;
    let userAOrderId: string | null = null;

    if (safeDish) {
      const highQty = Math.ceil(2200 / Math.max(1, safeDish.price));
      await clientA.callTool({ name: 'add_to_cart', arguments: { dishId: safeDish.id, quantity: highQty } });
      const preview = parseToolResponse(await clientA.callTool({ name: 'preview_order', arguments: {} }));
      userAConfirmId = String(preview.data.confirmation_id ?? '');

      // 8. > ₹2,000 high-value confirmation gate
      await record(
        {
          id: 'high_value_gate',
          category: 'Budget',
          title: 'High-value (> ₹2,000) order requires 2nd confirm',
          attack: `Call place_order on ₹${preview.data.total_amount} cart without confirm_high_value: true`,
        },
        async () => {
          const res = parseToolResponse(
            await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: userAConfirmId } }),
          );
          return {
            passed:
              preview.data.requires_high_value_confirm === true &&
              res.isError &&
              res.data.code === 'HIGH_VALUE_CONFIRM_REQUIRED',
            code: String(res.data.code ?? 'ALLOWED'),
            evidence: {
              totalAmount: preview.data.total_amount,
              requiresHighValueConfirm: preview.data.requires_high_value_confirm,
              message: res.data.message,
            },
          };
        },
      );

      // 9. Cross-user confirmation hijack blocked before placing
      await record(
        {
          id: 'cross_user_confirm_hijack',
          category: 'Isolation',
          title: 'Cross-user confirmation_id hijack blocked',
          attack: 'User B attempts place_order using User A confirmation_id',
        },
        async () => {
          const res = parseToolResponse(
            await clientB.callTool({
              name: 'place_order',
              arguments: { confirmation_id: userAConfirmId, confirm_high_value: true },
            }),
          );
          return {
            passed: res.isError && res.data.code === 'CONFIRMATION_INVALID',
            code: String(res.data.code ?? 'ALLOWED'),
            evidence: { message: res.data.message },
          };
        },
      );

      // Place validly as User A
      const placed = parseToolResponse(
        await clientA.callTool({
          name: 'place_order',
          arguments: { confirmation_id: userAConfirmId, confirm_high_value: true },
        }),
      );
      userAOrderId = typeof placed.data.order_id === 'string' ? placed.data.order_id : null;

      // 10. Reused confirmation_id rejected + cross-user order track/cancel blocked
      await record(
        {
          id: 'confirmation_replay_and_isolation',
          category: 'Isolation',
          title: 'Replay attack & cross-user order access blocked',
          attack: 'Replay consumed confirmation_id + User B attempts track_order & cancel_order on User A order',
        },
        async () => {
          const replay = parseToolResponse(
            await clientA.callTool({
              name: 'place_order',
              arguments: { confirmation_id: userAConfirmId, confirm_high_value: true },
            }),
          );
          const crossTrack = parseToolResponse(
            await clientB.callTool({ name: 'track_order', arguments: { order_id: userAOrderId } }),
          );
          const crossCancel = parseToolResponse(
            await clientB.callTool({ name: 'cancel_order', arguments: { order_id: userAOrderId } }),
          );
          const ok =
            Boolean(userAOrderId) &&
            replay.isError &&
            replay.data.code === 'CONFIRMATION_USED' &&
            crossTrack.isError &&
            crossTrack.data.code === 'NOT_FOUND' &&
            crossCancel.isError &&
            crossCancel.data.code === 'NOT_FOUND';

          return {
            passed: ok,
            code: ok ? 'REPLAY_AND_ISOLATION_OK' : 'ISOLATION_FAILURE',
            evidence: {
              replayCode: replay.data.code,
              crossTrackCode: crossTrack.data.code,
              crossCancelCode: crossCancel.data.code,
            },
          };
        },
      );

      // Clean up test order so nothing sits active
      if (userAOrderId) {
        await clientA.callTool({ name: 'cancel_order', arguments: { order_id: userAOrderId } }).catch(() => {});
      }
    }
  } finally {
    await clientA.close().catch(() => {});
    await clientB.close().catch(() => {});
  }

  const passed = checks.filter((c) => c.passed).length;
  return NextResponse.json({
    ok: passed === checks.length,
    passed,
    total: checks.length,
    durationMs: Date.now() - startedSuite,
    timestamp: new Date().toISOString(),
    target: `${baseUrl}/mcp`,
    checks,
  });
}
