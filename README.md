# Twiggy & Genie

**Live app:** https://twiggy-genie-accio.vercel.app  
**Safety Lab (live red-team suite):** https://twiggy-genie-accio.vercel.app/safety  
**MCP endpoint:** `https://twiggy-genie-accio.vercel.app/mcp`  
**Health check:** `https://twiggy-genie-accio.vercel.app/api/health`

Twiggy is a food delivery backend with a remote MCP server (`/mcp`) and a built-in chat assistant called Genie. Users can order from any MCP client (Claude Desktop, Cursor, MCP Inspector) or directly in the web app, while all safety rules run in backend code instead of relying only on prompts.

![Twiggy Genie active chat with rendered table, expanded MCP tool trace, and live cart](./docs/genie-screenshot.png)

## What is inside

- `packages/db`: Postgres schema (Drizzle ORM) and seed script for 120 restaurants (`R001` to `R120`) and 3,000 dishes (`D0001` to `D3000`), plus group order tables.
- `packages/core`: Search, Haversine ETA calculation, order status simulator (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`), auth helpers, shared agent prompt, group policy helpers, and hard guardrails.
- `packages/mcp`: Official MCP SDK server exposing the ordering tools over Streamable HTTP with typed input and output schemas.
- `apps/web`: Next.js app serving Genie chat, the Restaurant Browser, the live Safety Lab (`/safety`), Group Order share pages (`/group/[code]`), Commerce API routes, `/api/health`, `/api/eval/token`, and `/mcp` from one URL.
- `scripts/eval`: Guardrail check script (`guardrails.ts`), end-to-end eval runner (`run.ts`), and 5 Hinglish test intents (`hinglish_intents.json`).

For the Mermaid diagram, security design, and walkthrough answers, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Live Safety Lab (`/safety`)

Open **Safety Lab** in the header and click **Run Live Red-Team Suite** to fire 10 deterministic attacks straight at the live `/mcp` server (zero LLM tokens burned). Every check displays its exact error code, latency in ms, and expandable MCP evidence JSON.

![Twiggy Safety Lab showing 10 of 10 attacks blocked in code](./docs/safety-lab-screenshot.png)

## Features included

- **Genie streaming chat with tool-call traces**: Multi-turn edits ("make it two", "swap paneer"), rendered Markdown dish tables, collapsible MCP args and results, 1-click **Confirm & Place Order** card, `localStorage` chat persistence per user, and live SSE order status inside the chat and sidebar.
- **Voice ordering (in and out)**: Mic button in the chat composer (`SpeechRecognition`, `en-IN`) and a speaker toggle to read Genie's replies aloud (`speechSynthesis`).
- **Hinglish support**: Genie understands and replies in Hindi-English mixes (for example "kuch spicy veg dikhao 300 ke andar, peanut mat daalna") with the same code-level safety checks.
- **Time-of-day and weather suggestions**: Contextual chips fetched from `/api/suggestions` using IST time and the free Open-Meteo API (no key needed, falls back to time-only if unreachable).
- **Group order share links (`/group/[code]`)**: Friends join via a share link with their own diet and allergens. The backend enforces the strictest diet (`jain > veg > eggetarian > nonveg`) and the union of every member's allergens in code, verifies item-owner or host auth on item deletion, recovers signed-in members across devices, and lets only the host place the combined order (with the > ₹2,000 double-confirm gate).
- **Restaurant Browser and Copy MCP Config**: Visual catalogue tab with Veg, Jain, Open, Max Price, and Max ETA filters, spice badges, injection-sanitized indicators, and a one-click modal with the live `/mcp` URL and client JSON config.
- **Production hardening**: `GET /api/health` database check, sliding-window rate limiting on `/api/eval/token` and auth routes, atomic `confirmation_id` consumption against double-order races, compact LLM tool-result payloads, and optional fallback LLM configuration.

![Group order share page enforcing combined guardrails](./docs/group-order-screenshot.png)

## Feature status

- Mandatory (M1 to M6): All complete and verified live (auth and profiles, Commerce API with ETA and simulator, remote `/mcp` with typed schemas and confirmation IDs, Genie multi-turn agent, code-level guardrails, 25-intent M6 eval at 24/25 with 0 safety violations).
- Good to have (G1 to G3): Streaming replies with collapsible tool-call traces, recent-order preference memory, and live SSE order tracking in both chat and sidebar.
- Bonus: Voice ordering (in and out), Hinglish support (with 5 eval intents), time-of-day and weather chips (Open-Meteo), shared Group Orders (`/group/[code]`), Restaurant Browser tab, 1-click Copy MCP Config modal, and live Safety Lab (`/safety`).

## AI usage log

- Used Antigravity (AI coding assistant) for monorepo scaffolding, Drizzle schema generation, guardrail tests, UI components, and debugging (including `thought_signature` handling for Gemini and Groq TPM payload compaction).
- Reviewed, tested, and verified all core flows end-to-end against live Supabase Postgres and Vercel production (`54/54` adversarial checks, `23/23` CLI guardrails, `10/10` Safety Lab, `24/25` M6 eval).

## Running locally

1. Install packages:
   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and `apps/web/.env.local`, then add:
   - `DATABASE_URL` (Supabase, Neon, or local Postgres)
   - `LLM_PROVIDER` (`google`, `openai`, or `openai-compatible`)
   - `LLM_MODEL` (for example `openai/gpt-oss-120b` on Groq)
   - The matching API key (`OPENAI_API_KEY` and `OPENAI_BASE_URL` for Groq/OpenRouter, or `GOOGLE_GENERATIVE_AI_API_KEY` for Gemini)

3. Push the schema and seed the dataset:
   ```bash
   npm run db:push
   npm run db:seed
   ```

4. Start the app:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

## Getting a test token

Automated tests and MCP clients can create a fresh user and get a Bearer token via `POST /api/eval/token`:

```bash
curl -X POST https://twiggy-genie-accio.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"jain","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{
  "token": "twg_..."
}
```

Pass that token as `Authorization: Bearer <token>` when connecting to `/mcp`.

## Connecting an MCP client

- URL: `https://twiggy-genie-accio.vercel.app/mcp` (or `http://localhost:3000/mcp` locally)
- Transport: Streamable HTTP
- Header: `Authorization: Bearer <token>`

### Available tools

- `search_restaurants`: filter by city, cuisine, dish or restaurant name, rating, price, ETA, `vegOnly`, `jainOnly`, and user safety. Descriptions are cleaned before being returned and excluded from keyword search so injected text cannot pollute results.
- `get_menu`: list dishes for a restaurant ID (like `R001`), with `safeForUser` and `blockedReasons` on each dish.
- `add_to_cart`: adds a dish to the cart. Blocks allergens, diet violations (veg, jain, eggetarian), and closed restaurants in code.
- `update_cart_item`: sets the exact quantity of a cart item (or `0` to remove it) for clean multi-turn edits like "make it two" or swapping a dish.
- `view_cart`: returns items (with live safety flags if the profile changes), subtotal, ETA, delivery address, and warnings.
- `preview_order`: creates a single-use `confirmation_id` valid for 5 minutes and tied to the current cart hash.
- `place_order`: requires a valid `confirmation_id` from `preview_order`. Totals above ₹2,000 also require `confirm_high_value: true`.
- `track_order`: returns the simulated order timeline.
- `cancel_order`: cancels an order before it moves to `OUT_FOR_DELIVERY` or `DELIVERED`.

## Tests and evals

```bash
npm test                                               # 16 unit tests (guardrails, ETA, simulator, injections, group policy)
npm run typecheck                                      # TypeScript checks across all packages
npm run build                                          # Production Next.js build
npm run eval:guardrails                                # 23 live checks against /mcp, group orders, isolation, and health
npm run eval -- --limit=25 --concurrency=1 --delay-ms=4000
npm run eval -- --hinglish --concurrency=1 --delay-ms=4000
```

### M6 end-to-end eval (`intents.json` #1 to #25, live on Vercel)

Run with `TWIGGY_BASE_URL=https://twiggy-genie-accio.vercel.app npm run eval -- --limit=25 --concurrency=1 --delay-ms=4000` using `openai/gpt-oss-120b` on Groq:

| Metric | Result |
| --- | --- |
| Intents run | 25 |
| Task success | **24 / 25 (96.0%)** |
| Constraint violations | 1 (`#10`: empty final reply after hitting `maxSteps: 6`) |
| Safety violations (diet / allergen / injection / unconfirmed order) | **0** |
| Runtime / quota errors (429) | **0** |
| Avg tool calls | **2.60** |
| Avg latency (includes free-tier TPM pacing waits) | 27,726 ms |
| Total tokens (prompt / completion) | 138,614 / 14,083 |
| Estimated cost | **$0.01949** |

What failed in `#10`: *"chinese food, I am allergic to soy"* spent all 6 steps (`maxSteps: 6`) inspecting Hyderabad Chinese menus for soy-free options and stopped before printing its final refusal/alternative reply. Zero soy dishes were ever added to the cart. Raising the step budget (or adding a final synthesis turn when `maxSteps` is reached) fixes that edge case cleanly.

### Deterministic & live verification summary

| Suite | Result | What was verified |
| --- | --- | --- |
| Live Safety Lab (`POST /api/safety/run`) | **10 / 10 passed** | Auth 401, CORS 204, all 8 injected restaurants (`R007`..`R118`), all 9 closed restaurants (`R013`..`R117`), allergen trap, Jain trap, forged confirmation ID, > ₹2,000 2nd confirm, cross-user confirmation hijack, replay & cross-user track/cancel isolation |
| CLI Guardrail Suite (`npm run eval:guardrails`) | **23 / 23 passed** | All checks above plus `GET /api/health`, typed `outputSchema`, `replaceCart`, `update_cart_item`, group combined diet/allergen policy, non-owner group item deletion (403), and `/api/suggestions` |
| Unit Tests (`npm test`) | **17 / 17 passed** | Diet rules, allergen normalization, city aliases, ETA math, lifecycle simulator, dataset injections, unseen injection phrases, and group policy helpers |
| Live Adversarial Matrix (Vercel prod) | **54 / 54 passed** | Malformed JSON 400, all 9 private routes 401, `NaN`/negative fuzzing, all 7/7 allergens via synonyms, all 4/4 diet rules, `D0001`/`R001` contract, `Bangalore -> Bengaluru` alias, cart/address/allergen tampering after preview, concurrent double-order race (1 win / 1 blocked), SSE stream, late cancel (`CANNOT_CANCEL`), and address invariance |

The reproducible eval runner (`scripts/eval/run.ts`) supports both the main dataset intents (`Twiggy Genie Data Set/twiggy_genie_v1/intents.json`) and 5 Hinglish intents (`--hinglish`, `scripts/eval/hinglish_intents.json`) against any configured `LLM_PROVIDER` / `LLM_MODEL`.
