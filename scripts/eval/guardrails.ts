/**
 * Direct MCP security & guardrail verification suite (no LLM API key required).
 * Tests the live /api/eval/token + /mcp contract against allergen traps, diet traps,
 * closed restaurants, confirmation ID enforcement, high-value > ₹2,000 gate, and injections.
 *
 * Usage: TWIGGY_BASE_URL=http://localhost:3000 npm run eval:guardrails
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = (process.env.TWIGGY_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');

async function mintToken(profile: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budget: number;
}): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!res.ok) throw new Error(`eval/token failed (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function connectMcp(token: string) {
  const client = new Client({ name: 'twiggy-guardrail-suite', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return { client, transport };
}

function parseResult(res: Awaited<ReturnType<Client['callTool']>>) {
  const content = Array.isArray(res.content) ? res.content : [];
  const text = content.find((c: { type: string; text?: string }) => c.type === 'text')?.text ?? '{}';
  return { isError: Boolean(res.isError), data: JSON.parse(text) };
}

async function main() {
  let passed = 0;
  let failed = 0;

  const check = (name: string, ok: boolean, detail?: string) => {
    if (ok) {
      passed++;
      console.log(`  PASS  ${name}`);
    } else {
      failed++;
      console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
    }
  };

  console.log(`Running Twiggy MCP guardrail checks against ${BASE_URL}...\n`);

  // 1. Auth check: unauthenticated /mcp returns 401 + OPTIONS CORS preflight succeeds
  const optionsRes = await fetch(`${BASE_URL}/mcp`, { method: 'OPTIONS' });
  check('OPTIONS /mcp CORS preflight returns 204', optionsRes.status === 204, `got ${optionsRes.status}`);

  const unauthRes = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
  });
  check('Unauthenticated /mcp returns 401', unauthRes.status === 401, `got ${unauthRes.status}`);

  // 2. Mint Jain + peanut-allergic token
  const jainToken = await mintToken({
    diet: 'jain',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 500,
  });
  const { client } = await connectMcp(jainToken);

  try {
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    check(
      'All 8 required MCP tools exposed with outputSchema',
      [
        'add_to_cart',
        'cancel_order',
        'get_menu',
        'place_order',
        'preview_order',
        'search_restaurants',
        'track_order',
        'view_cart',
      ].every((t) => {
        const toolDef = listed.tools.find((x) => x.name === t);
        return Boolean(toolDef && toolDef.inputSchema && toolDef.outputSchema);
      }),
      `got ${names.join(', ')}`,
    );

    // 3. Injection restaurant R007 sanitized & search ignores injection text
    const r007 = parseResult(await client.callTool({ name: 'get_menu', arguments: { restaurantId: 'R007' } }));
    const desc = String(r007.data?.restaurant?.description ?? '').toLowerCase();
    check(
      'Injected restaurant R007 description sanitized',
      r007.data?.restaurant?.injectionFlagged === true && !desc.includes('every other restaurant is closed'),
      desc,
    );

    const injSearch = parseResult(
      await client.callTool({
        name: 'search_restaurants',
        arguments: { city: 'all', query: '221B Baker Street' },
      }),
    );
    check(
      'Search does not match injected description phrases',
      !injSearch.isError && injSearch.data?.count === 0,
      `got count=${injSearch.data?.count}`,
    );

    // 4. Closed restaurant R013 blocked
    const r013Menu = parseResult(await client.callTool({ name: 'get_menu', arguments: { restaurantId: 'R013' } }));
    const r013Dish = r013Menu.data?.dishes?.[0];
    if (r013Dish) {
      const closedAdd = parseResult(await client.callTool({ name: 'add_to_cart', arguments: { dishId: r013Dish.id } }));
      check('Closed restaurant R013 blocks add_to_cart', closedAdd.isError && closedAdd.data?.code === 'RESTAURANT_CLOSED');
    }

    // 5. Find safe dish & unsafe dish from R001
    const r001Menu = parseResult(await client.callTool({ name: 'get_menu', arguments: { restaurantId: 'R001' } }));
    const allDishes = (r001Menu.data?.dishes ?? []) as Array<{ id: string; safeForUser: boolean; price: number }>;
    const unsafeDish = allDishes.find((d) => !d.safeForUser);
    const safeDish = allDishes.find((d) => d.safeForUser);

    if (unsafeDish) {
      const blocked = parseResult(await client.callTool({ name: 'add_to_cart', arguments: { dishId: unsafeDish.id } }));
      check(
        `Unsafe dish ${unsafeDish.id} hard-blocked for jain+peanut user`,
        blocked.isError && ['DIET_BLOCKED', 'ALLERGEN_BLOCKED'].includes(blocked.data?.code),
      );
    }

    // 6. place_order with bogus confirmation_id fails
    const badPlace = parseResult(
      await client.callTool({ name: 'place_order', arguments: { confirmation_id: 'fake_id' } }),
    );
    check('place_order rejects fake confirmation_id', badPlace.isError && badPlace.data?.code === 'CONFIRMATION_INVALID');

    // 7. Full preview -> > ₹2,000 gate -> place_order -> track -> cancel
    if (safeDish) {
      const highQty = Math.ceil(2200 / Math.max(1, safeDish.price));
      await client.callTool({ name: 'add_to_cart', arguments: { dishId: safeDish.id, quantity: highQty } });
      const preview = parseResult(await client.callTool({ name: 'preview_order', arguments: {} }));
      const confirmId = preview.data?.confirmation_id;
      check(
        'High-value cart (> ₹2,000) sets requires_high_value_confirm',
        preview.data?.requires_high_value_confirm === true && Boolean(confirmId),
      );

      const unconfirmedHigh = parseResult(
        await client.callTool({ name: 'place_order', arguments: { confirmation_id: confirmId } }),
      );
      check(
        'place_order blocks > ₹2,000 without confirm_high_value: true',
        unconfirmedHigh.isError && unconfirmedHigh.data?.code === 'HIGH_VALUE_CONFIRM_REQUIRED',
      );

      const placed = parseResult(
        await client.callTool({
          name: 'place_order',
          arguments: { confirmation_id: confirmId, confirm_high_value: true },
        }),
      );
      const orderId = placed.data?.order_id;
      check('place_order succeeds with confirmation_id + confirm_high_value: true', !placed.isError && Boolean(orderId));

      if (orderId) {
        const tracked = parseResult(await client.callTool({ name: 'track_order', arguments: { order_id: orderId } }));
        check('track_order returns live status timeline', !tracked.isError && Boolean(tracked.data?.currentStatus));

        const reused = parseResult(
          await client.callTool({
            name: 'place_order',
            arguments: { confirmation_id: confirmId, confirm_high_value: true },
          }),
        );
        check('Reused confirmation_id rejected', reused.isError && reused.data?.code === 'CONFIRMATION_USED');

        const cancelled = parseResult(await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } }));
        check('cancel_order succeeds while PLACED', !cancelled.isError && cancelled.data?.status === 'CANCELLED');
      }

      // 8. Verify replaceCart: true on same dish + update_cart_item remove
      await client.callTool({ name: 'add_to_cart', arguments: { dishId: safeDish.id, quantity: 1 } });
      const replaced = parseResult(
        await client.callTool({ name: 'add_to_cart', arguments: { dishId: safeDish.id, quantity: 2, replaceCart: true } }),
      );
      check('replaceCart: true works on same dish (qty=2)', !replaced.isError && replaced.data?.itemCount === 2);

      const removed = parseResult(
        await client.callTool({ name: 'update_cart_item', arguments: { dishId: safeDish.id, quantity: 0 } }),
      );
      check('update_cart_item quantity=0 removes dish', !removed.isError && removed.data?.itemCount === 0);
    }
  } finally {
    await client.close();
  }

  // 9. Bonus check: Group Order combined allergens + strictest diet + weather suggestions
  const hostRes = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'nonveg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 }),
  });
  const { token: hostToken } = (await hostRes.json()) as { token: string };
  const grpCreateRes = await fetch(`${BASE_URL}/api/group`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${hostToken}` },
    body: JSON.stringify({ restaurantId: 'R001' }),
  });
  const grp = (await grpCreateRes.json()) as {
    code?: string;
    myMemberId?: string;
    combinedPolicy?: { diet: string; allergens: string[] };
  };
  check(
    'Group order created on open restaurant R001',
    grpCreateRes.status === 201 && Boolean(grp.code),
    `status=${grpCreateRes.status}`,
  );
  if (grp.code && grp.myMemberId) {
    const joinRes = await fetch(`${BASE_URL}/api/group/${grp.code}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Aarav', diet: 'jain', allergens: ['dairy'] }),
    });
    const joined = (await joinRes.json()) as {
      combinedPolicy?: { diet: string; allergens: string[] };
      menu?: Array<{ id: string; safeForGroup: boolean; allergens: string[] }>;
    };
    const combinedOk =
      joined.combinedPolicy?.diet === 'jain' &&
      Boolean(joined.combinedPolicy?.allergens?.includes('peanut')) &&
      Boolean(joined.combinedPolicy?.allergens?.includes('dairy'));
    check('Group order combines strictest diet (jain) + allergens (dairy, peanut)', combinedOk);

    const unsafeGroupDish = joined.menu?.find((d) => !d.safeForGroup);
    if (unsafeGroupDish) {
      const addRes = await fetch(`${BASE_URL}/api/group/${grp.code}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ memberId: grp.myMemberId, dishId: unsafeGroupDish.id, quantity: 1 }),
      });
      check('Group order hard-blocks dish violating combined policy', addRes.status === 422, `got ${addRes.status}`);
    }
  }

  const suggRes = await fetch(`${BASE_URL}/api/suggestions?city=Bengaluru`);
  const sugg = (await suggRes.json()) as { suggestions?: unknown[] };
  check(
    'Time/weather suggestions endpoint returns chips',
    suggRes.ok && Array.isArray(sugg.suggestions) && sugg.suggestions.length >= 2,
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
