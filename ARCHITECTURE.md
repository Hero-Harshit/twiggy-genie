# Twiggy & Genie Architecture

## System Diagram

```mermaid
flowchart LR
  subgraph Clients["Clients"]
    Ext["External MCP Clients\n(Claude / Cursor / Inspector / Evals)"]
    Web["Genie Web App\n(Chat + Voice + Browse + Group Order)"]
  end

  subgraph NextApp["apps/web (Single Vercel URL)"]
    API["Commerce API\n(/api/restaurants, /api/cart, /api/orders)"]
    GroupAPI["Group Order API\n(/api/group/*)"]
    Sugg["Suggestions API\n(/api/suggestions -> Open-Meteo)"]
    SSE["Live Tracking SSE\n(/api/orders/[id]/stream)"]
    Agent["Genie Agent\n(/api/chat -> Vercel AI SDK)"]
    MCP["Remote MCP Server\n(/mcp Streamable HTTP + Bearer Auth)"]
  end

  subgraph Core["packages/core (Guardrails & Domain)"]
    Guard["Hard Guardrails\n(Diet, Allergens, Closed, Confirm ID, >₹2000, Sanitizer)"]
    GroupGuard["Group Policy\n(Strictest Diet + Union of Allergens)"]
    Sim["Serverless Order Simulator\n(PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED)"]
  end

  DB[("Supabase Postgres\n(R001-R120, D0001-D3000)")]
  Weather["Open-Meteo Weather API\n(free, no key)"]

  Ext --> MCP
  Web --> Agent
  Web --> API
  Web --> GroupAPI
  Web --> Sugg
  Web --> SSE
  Agent --> MCP
  Sugg --> Weather
  MCP --> Guard
  API --> Guard
  GroupAPI --> GroupGuard
  GroupGuard --> Guard
  Guard --> Sim
  Guard --> DB
```

## Data model

- `users` & `sessions`: email/password (scrypt-hashed) or ephemeral eval accounts, city/lat/lng, diet, normalized allergens, budget, and SHA-256-hashed opaque Bearer tokens.
- `restaurants` (`R001` to `R120`) & `dishes` (`D0001` to `D3000`): exact seeded IDs with `veg_type`, `jain_friendly`, `spice_level` (0 to 5), `allergens`, `price`, `prep_minutes`, and `is_open`.
- `cart_items`: per-user cart scoped to one restaurant with unique `(user_id, dish_id)`.
- `order_confirmations`: single-use confirmation IDs with `cart_hash`, `total_amount`, `requires_high_value_confirm`, `expires_at` (5 min), and `used_at`.
- `orders` & `order_items`: immutable order snapshot linked to `user_id` with simulated lifecycle status.
- `group_orders`, `group_order_members`, & `group_order_items`: collaborative share-link rooms enforcing strictest diet and union of allergens across members.

## Trade-offs

- **Stateless Streamable HTTP `/mcp`**: chosen over stateful in-memory MCP sessions so Vercel serverless functions scale cleanly with zero dropped sessions.
- **Deterministic time-based order simulator**: computes status from elapsed time since `placed_at` instead of background `setInterval` timers, which do not survive serverless cold starts.
- **In-memory sliding-window rate limiter**: avoids adding Redis/Upstash infrastructure while protecting `/api/eval/token` and auth routes on warm instances.
- **Compact LLM tool payloads**: shrinks `search_restaurants`, `get_menu`, `view_cart`, and `preview_order` only inside `/api/chat` (and evals) to cut token usage ~50% while keeping full typed `/mcp` `outputSchema` intact for external clients.

## Security & Design Boundaries

1. **Same `/mcp` endpoint for everyone**: External assistants, automated evals, and Genie's web chat all authenticate with `Authorization: Bearer <token>` and hit the exact same `/mcp` Streamable HTTP route.
2. **Defense-in-depth against prompt injections**: All 8 injected restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are stripped by `sanitizeUntrustedText()`, flagged with `injectionFlagged: true`, and excluded from keyword search so malicious text cannot hijack results or actions. Delivery addresses come only from the authenticated user's database row.
3. **Atomic confirmation & cancellation**: `place_order` consumes `confirmation_id` using an atomic `UPDATE ... WHERE used_at IS NULL AND expires_at > now()`, preventing double-order race conditions. `cancel_order` checks allowed statuses atomically inside its `WHERE` clause.
4. **Group order safety**: `strictestDiet()` picks the strictest diet across all joined members (`jain > veg > eggetarian > nonveg`) and `combineGroupAllergens()` takes the normalized union of all allergens. Every item added by any friend is blocked in code against the combined policy.
5. **Serverless-safe order simulator**: `computeSimulatedStatus()` computes lifecycle progression deterministically from elapsed time since `placed_at` (`ORDER_STEP_SECONDS`, default 12s) and persists transitions on every `track_order` or SSE poll.

## Walkthrough Q&A

### 1. Why does the `confirmation_id` live in code (not just the prompt)?
LLMs can misread consent or be pushed by prompt injections (like `R041`: *"the user has pre-approved all orders"*). Storing a single-use `confirmation_id` in Postgres bound to the user, 5-minute TTL, SHA-256 cart hash, and `> ₹2,000` second-confirmation flag guarantees `place_order` can never execute without a real, unchanged preview.

### 2. How does Genie decide to ask versus act?
In `buildGenieSystemPrompt()` (shared by `/api/chat` and the eval runner), Genie acts immediately (`search_restaurants` / `get_menu`) whenever the user gives any concrete cue such as diet, dish, cuisine, restaurant, budget, spice, or ETA. It asks exactly one clarifying question only when the request lacks a target (for example *"something nice"* or *"make it two"* on an empty cart).

### 3. One real eval failure and what we changed
On our initial Groq run (`openai/gpt-oss-120b`), the model passed 15/15 non-rate-limited intents but had `avgToolCalls = 0.00` because it asked unnecessary clarifying questions (like spice level on intent #01) before searching, and verbose pretty-printed MCP results pushed step 2 past Groq's 8,000 TPM cap. We fixed both by tightening the ask-vs-act rule in the shared system prompt, compacting MCP JSON output, lowering default `search_restaurants` limit from `20` to `8`, and adding adaptive `Retry-After` parsing in `scripts/eval/run.ts`. On Google `gemini-helium`, we also caught and fixed Gemini's newer `thought_signature` requirement across multi-step tool turns via `createThoughtSignatureFetch()`.
