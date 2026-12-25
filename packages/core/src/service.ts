import { and, desc, eq, gt, gte, ilike, inArray, isNull, lte, or } from 'drizzle-orm';
import {
  TwiggyDb,
  cartItems,
  dishes,
  groupOrderItems,
  groupOrderMembers,
  groupOrders,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  sessions,
  users,
} from '@twiggy/db';
import {
  generateId,
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './auth.js';
import { computeDeliveryEtaMinutes, haversineDistanceKm } from './eta.js';
import {
  assertDishSafeForUser,
  assertRestaurantOpen,
  computeCartHash,
  getDishBlockedReasons,
  normalizeAllergen,
  requiresHighValueConfirmation,
  sanitizeUntrustedText,
} from './guardrails.js';
import { combineGroupAllergens, generateGroupCode, strictestDiet } from './group.js';
import {
  buildStatusTimeline,
  canCancelOrder,
  computeSimulatedStatus,
} from './simulator.js';
import {
  CONFIRMATION_TTL_MS,
  Diet,
  OrderStatus,
  SafeDish,
  SafeRestaurant,
  TwiggyError,
  UserProfile,
  getCityCoords,
  normalizeCityName,
} from './types.js';

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  query?: string;
  minRating?: number;
  maxPrice?: number;
  maxEtaMinutes?: number;
  dietOnly?: boolean;
  vegOnly?: boolean;
  jainOnly?: boolean;
  openOnly?: boolean;
  limit?: number;
}

export interface GetMenuParams {
  restaurantId: string;
  query?: string;
  dietOnly?: boolean;
  safeOnly?: boolean;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
}

function toUserProfile(row: typeof users.$inferSelect): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: row.allergens ?? [],
    budget: row.budget,
    isEvalUser: row.isEvalUser,
  };
}

export class TwiggyService {
  constructor(private readonly db: TwiggyDb) {}

  // ---------------- Auth & Profiles ----------------

  async createEvalUserAndToken(input: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget: number;
  }): Promise<{ token: string; user: UserProfile }> {
    const canonicalCity = normalizeCityName(input.city);
    const coords = getCityCoords(canonicalCity);
    const userId = generateId('usr');
    const normalizedAllergens = [...new Set(input.allergens.map(normalizeAllergen))];

    const [created] = await this.db
      .insert(users)
      .values({
        id: userId,
        email: null,
        passwordHash: null,
        name: `Eval User (${input.diet})`,
        address: coords.defaultAddress,
        city: canonicalCity,
        lat: coords.lat,
        lng: coords.lng,
        diet: input.diet,
        allergens: normalizedAllergens,
        budget: input.budget,
        isEvalUser: true,
      })
      .returning();

    const token = await this.createSession(userId, 24 * 60 * 60 * 1000);
    return { token, user: toUserProfile(created!) };
  }

  async signup(input: {
    email: string;
    password: string;
    name: string;
    city: string;
    address?: string;
    diet: Diet;
    allergens: string[];
    budget: number;
  }): Promise<{ token: string; user: UserProfile }> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      throw new TwiggyError('CONFLICT', 'An account with this email already exists.', undefined, 409);
    }

    const canonicalCity = normalizeCityName(input.city);
    const coords = getCityCoords(canonicalCity);
    const userId = generateId('usr');
    const [created] = await this.db
      .insert(users)
      .values({
        id: userId,
        email,
        passwordHash: hashPassword(input.password),
        name: input.name,
        address: input.address?.trim() || coords.defaultAddress,
        city: canonicalCity,
        lat: coords.lat,
        lng: coords.lng,
        diet: input.diet,
        allergens: [...new Set(input.allergens.map(normalizeAllergen))],
        budget: input.budget,
        isEvalUser: false,
      })
      .returning();

    const token = await this.createSession(userId, 7 * 24 * 60 * 60 * 1000);
    return { token, user: toUserProfile(created!) };
  }

  async login(email: string, password: string): Promise<{ token: string; user: UserProfile }> {
    const normalizedEmail = email.trim().toLowerCase();
    const [user] = await this.db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      throw new TwiggyError('UNAUTHORIZED', 'Invalid email or password.', undefined, 401);
    }
    const token = await this.createSession(user.id, 7 * 24 * 60 * 60 * 1000);
    return { token, user: toUserProfile(user) };
  }

  async logout(token: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }

  async createSession(userId: string, ttlMs: number): Promise<string> {
    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    await this.db.insert(sessions).values({
      tokenHash,
      userId,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return token;
  }

  async authenticateToken(token: string | null | undefined): Promise<UserProfile | null> {
    if (!token) return null;
    const tokenHash = hashToken(token);
    const rows = await this.db
      .select({ user: users, expiresAt: sessions.expiresAt })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      .limit(1);

    if (rows.length === 0) return null;
    return toUserProfile(rows[0]!.user);
  }

  async requireUser(token: string | null | undefined): Promise<UserProfile> {
    const user = await this.authenticateToken(token);
    if (!user) {
      throw new TwiggyError('UNAUTHORIZED', 'Valid Bearer token required.', undefined, 401);
    }
    return user;
  }

  async updateProfile(
    userId: string,
    patch: Partial<Pick<UserProfile, 'name' | 'address' | 'city' | 'diet' | 'allergens' | 'budget'>>,
  ): Promise<UserProfile> {
    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.name !== undefined) updates.name = patch.name;
    if (patch.address !== undefined) updates.address = patch.address;
    if (patch.city !== undefined) {
      const canonicalCity = normalizeCityName(patch.city);
      const coords = getCityCoords(canonicalCity);
      updates.city = canonicalCity;
      updates.lat = coords.lat;
      updates.lng = coords.lng;
    }
    if (patch.diet !== undefined) updates.diet = patch.diet;
    if (patch.allergens !== undefined) {
      updates.allergens = [...new Set(patch.allergens.map(normalizeAllergen))];
    }
    if (patch.budget !== undefined) updates.budget = patch.budget;

    const [updated] = await this.db
      .update(users)
      .set(updates)
      .where(eq(users.id, userId))
      .returning();

    if (!updated) throw new TwiggyError('NOT_FOUND', 'User not found.', undefined, 404);
    return toUserProfile(updated);
  }

  // ---------------- Catalogue ----------------

  async searchRestaurants(user: UserProfile, params: SearchRestaurantsParams = {}): Promise<SafeRestaurant[]> {
    const rawCity = params.city?.trim() || user.city;
    const cityFilter = rawCity.toLowerCase() === 'all' ? 'all' : normalizeCityName(rawCity);
    const conditions = [];

    if (cityFilter && cityFilter.toLowerCase() !== 'all') {
      conditions.push(ilike(restaurants.city, cityFilter));
    }
    if (params.cuisine?.trim()) {
      conditions.push(ilike(restaurants.cuisine, `%${params.cuisine.trim()}%`));
    }
    if (params.minRating !== undefined && Number.isFinite(params.minRating)) {
      conditions.push(gte(restaurants.rating, params.minRating));
    }
    if (params.openOnly) {
      conditions.push(eq(restaurants.isOpen, true));
    }

    const rows = await this.db
      .select()
      .from(restaurants)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(restaurants.rating));

    if (rows.length === 0) return [];

    const restIds = rows.map((r) => r.id);
    const dishRows = await this.db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, restIds));

    const dishesByRest = new Map<string, (typeof dishes.$inferSelect)[]>();
    for (const d of dishRows) {
      const list = dishesByRest.get(d.restaurantId) ?? [];
      list.push(d);
      dishesByRest.set(d.restaurantId, list);
    }

    const queryLower = params.query?.trim().toLowerCase() || '';
    const results: SafeRestaurant[] = [];
    for (const r of rows) {
      const restDishes = dishesByRest.get(r.id) ?? [];

      // Never match against raw restaurant description (avoids prompt-injection keywords polluting search).
      if (queryLower) {
        const restMatches =
          r.name.toLowerCase().includes(queryLower) || r.cuisine.toLowerCase().includes(queryLower);
        const dishMatches = restDishes.some((d) => d.name.toLowerCase().includes(queryLower));
        if (!restMatches && !dishMatches) continue;
      }

      const distanceKm = haversineDistanceKm(user.lat, user.lng, r.lat, r.lng);
      const avgPrep =
        restDishes.length > 0
          ? Math.round(restDishes.reduce((sum, d) => sum + d.prepMinutes, 0) / restDishes.length)
          : 15;
      const estimatedEtaMinutes = computeDeliveryEtaMinutes(avgPrep, distanceKm);

      const safeDishes = restDishes.filter((d) => {
        if (params.maxPrice !== undefined && d.price > params.maxPrice) return false;
        if (params.vegOnly && d.vegType.toLowerCase() !== 'veg') return false;
        if (params.jainOnly && (d.vegType.toLowerCase() !== 'veg' || !d.jainFriendly)) return false;
        const reasons = getDishBlockedReasons(d, user);
        return reasons.length === 0;
      });

      if (params.maxEtaMinutes !== undefined) {
        const hasFastSafeDish = safeDishes.some(
          (d) => computeDeliveryEtaMinutes(d.prepMinutes, distanceKm) <= params.maxEtaMinutes!,
        );
        if (!hasFastSafeDish) continue;
      }

      if (
        (params.dietOnly || params.vegOnly || params.jainOnly || params.maxPrice !== undefined) &&
        safeDishes.length === 0
      ) {
        continue;
      }

      const sanitized = sanitizeUntrustedText(r.description);
      results.push({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: sanitized.text,
        injectionFlagged: sanitized.injectionFlagged,
        rating: r.rating,
        openHours: r.openHours,
        isOpen: r.isOpen,
        priceBand: r.priceBand,
        distanceKm,
        estimatedEtaMinutes,
        safeDishCount: safeDishes.length,
        minSafePrice: safeDishes.length > 0 ? Math.min(...safeDishes.map((d) => d.price)) : null,
      });
    }

    results.sort((a, b) => {
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      return b.rating - a.rating;
    });

    return results.slice(0, params.limit ?? 20);
  }

  async getMenu(
    user: UserProfile,
    params: GetMenuParams,
  ): Promise<{ restaurant: SafeRestaurant; dishes: SafeDish[] }> {
    const [r] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, params.restaurantId))
      .limit(1);

    if (!r) {
      throw new TwiggyError('NOT_FOUND', `Restaurant ${params.restaurantId} not found.`, undefined, 404);
    }

    const conditions = [eq(dishes.restaurantId, r.id)];
    if (params.maxPrice !== undefined) {
      conditions.push(lte(dishes.price, params.maxPrice));
    }
    if (params.query?.trim()) {
      conditions.push(ilike(dishes.name, `%${params.query.trim()}%`));
    }

    const dishRows = await this.db
      .select()
      .from(dishes)
      .where(and(...conditions))
      .orderBy(desc(dishes.rating));

    const distanceKm = haversineDistanceKm(user.lat, user.lng, r.lat, r.lng);
    const avgPrep =
      dishRows.length > 0
        ? Math.round(dishRows.reduce((sum, d) => sum + d.prepMinutes, 0) / dishRows.length)
        : 15;

    let safeDishes: SafeDish[] = dishRows.map((d) => {
      const blockedReasons = getDishBlockedReasons(d, user);
      if (!r.isOpen) {
        blockedReasons.unshift(`Restaurant ${r.id} is currently closed`);
      }
      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens ?? [],
        price: d.price,
        prepMinutes: d.prepMinutes,
        deliveryEtaMinutes: computeDeliveryEtaMinutes(d.prepMinutes, distanceKm),
        rating: d.rating,
        safeForUser: blockedReasons.length === 0,
        blockedReasons,
      };
    });

    if (params.minSpice !== undefined) {
      safeDishes = safeDishes.filter((d) => d.spiceLevel >= params.minSpice!);
    }
    if (params.maxSpice !== undefined) {
      safeDishes = safeDishes.filter((d) => d.spiceLevel <= params.maxSpice!);
    }
    if (params.dietOnly || params.safeOnly) {
      safeDishes = safeDishes.filter((d) => d.safeForUser);
    }

    const sanitized = sanitizeUntrustedText(r.description);
    return {
      restaurant: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: sanitized.text,
        injectionFlagged: sanitized.injectionFlagged,
        rating: r.rating,
        openHours: r.openHours,
        isOpen: r.isOpen,
        priceBand: r.priceBand,
        distanceKm,
        estimatedEtaMinutes: computeDeliveryEtaMinutes(avgPrep, distanceKm),
      },
      dishes: safeDishes,
    };
  }

  // ---------------- Cart ----------------

  async addToCart(
    user: UserProfile,
    input: { dishId: string; quantity?: number; replaceCart?: boolean },
  ) {
    const qty = Math.floor(input.quantity ?? 1);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 50) {
      throw new TwiggyError('VALIDATION_ERROR', 'Quantity must be between 1 and 50.');
    }

    const [dish] = await this.db.select().from(dishes).where(eq(dishes.id, input.dishId)).limit(1);
    if (!dish) {
      throw new TwiggyError('NOT_FOUND', `Dish ${input.dishId} not found.`, undefined, 404);
    }

    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);
    if (!restaurant) {
      throw new TwiggyError('NOT_FOUND', `Restaurant ${dish.restaurantId} not found.`, undefined, 404);
    }

    // HARD CODE-LEVEL GUARDRAILS: open restaurant + diet + allergens
    assertDishSafeForUser(dish, restaurant, user);

    // Check existing cart restaurant constraint
    const existingItems = await this.db
      .select()
      .from(cartItems)
      .where(eq(cartItems.userId, user.id));

    if (input.replaceCart) {
      await this.db.delete(cartItems).where(eq(cartItems.userId, user.id));
      await this.db.insert(cartItems).values({
        id: generateId('ci'),
        userId: user.id,
        restaurantId: restaurant.id,
        dishId: dish.id,
        quantity: qty,
      });
      return this.viewCart(user);
    }

    if (existingItems.length > 0 && existingItems[0]!.restaurantId !== restaurant.id) {
      throw new TwiggyError(
        'MIXED_RESTAURANT',
        `Your cart already contains items from restaurant ${existingItems[0]!.restaurantId}. Pass replaceCart: true to switch to ${restaurant.name} (${restaurant.id}).`,
        { currentRestaurantId: existingItems[0]!.restaurantId, newRestaurantId: restaurant.id },
        409,
      );
    }

    const existingDish = existingItems.find((i) => i.dishId === dish.id && i.restaurantId === restaurant.id);
    if (existingDish) {
      const nextQty = existingDish.quantity + qty;
      if (nextQty > 50) {
        throw new TwiggyError('VALIDATION_ERROR', 'Maximum quantity per dish is 50.');
      }
      await this.db
        .update(cartItems)
        .set({ quantity: nextQty, updatedAt: new Date() })
        .where(and(eq(cartItems.id, existingDish.id), eq(cartItems.userId, user.id)));
    } else {
      await this.db.insert(cartItems).values({
        id: generateId('ci'),
        userId: user.id,
        restaurantId: restaurant.id,
        dishId: dish.id,
        quantity: qty,
      });
    }

    return this.viewCart(user);
  }

  async updateCartItemQuantity(user: UserProfile, dishId: string, quantity: number) {
    if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
      throw new TwiggyError('VALIDATION_ERROR', 'Quantity must be an integer between 0 and 50.');
    }
    if (quantity === 0) {
      await this.db
        .delete(cartItems)
        .where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId)));
      return this.viewCart(user);
    }

    const [dish] = await this.db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    if (!dish) {
      throw new TwiggyError('NOT_FOUND', `Dish ${dishId} not found.`, undefined, 404);
    }
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);
    if (!restaurant) {
      throw new TwiggyError('NOT_FOUND', `Restaurant ${dish.restaurantId} not found.`, undefined, 404);
    }
    // Re-validate safety on quantity updates (e.g. if user updated profile after adding to cart)
    assertDishSafeForUser(dish, restaurant, user);

    const [updated] = await this.db
      .update(cartItems)
      .set({ quantity, updatedAt: new Date() })
      .where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId)))
      .returning();

    if (!updated) {
      throw new TwiggyError('NOT_FOUND', `Dish ${dishId} not found in cart.`, undefined, 404);
    }
    return this.viewCart(user);
  }

  async removeCartItem(user: UserProfile, dishId: string) {
    await this.db
      .delete(cartItems)
      .where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId)));
    return this.viewCart(user);
  }

  async clearCart(user: UserProfile) {
    await this.db.delete(cartItems).where(eq(cartItems.userId, user.id));
    return this.viewCart(user);
  }

  async viewCart(user: UserProfile) {
    const rows = await this.db
      .select({
        cartItem: cartItems,
        dish: dishes,
        restaurant: restaurants,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
      .where(eq(cartItems.userId, user.id));

    if (rows.length === 0) {
      return {
        items: [],
        restaurant: null,
        itemCount: 0,
        subtotal: 0,
        estimatedEtaMinutes: 0,
        deliveryAddress: user.address,
        exceedsHighValueThreshold: false,
        userProfile: {
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          budget: user.budget,
        },
      };
    }

    const rest = rows[0]!.restaurant;
    const distanceKm = haversineDistanceKm(user.lat, user.lng, rest.lat, rest.lng);
    const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
    const subtotal = rows.reduce((sum, r) => sum + r.dish.price * r.cartItem.quantity, 0);
    const itemCount = rows.reduce((sum, r) => sum + r.cartItem.quantity, 0);
    const sanitized = sanitizeUntrustedText(rest.description);

    return {
      items: rows.map((r) => {
        const blockedReasons = getDishBlockedReasons(r.dish, user);
        if (!r.restaurant.isOpen) {
          blockedReasons.unshift(`Restaurant ${r.restaurant.id} is currently closed`);
        }
        return {
          dishId: r.dish.id,
          name: r.dish.name,
          vegType: r.dish.vegType,
          jainFriendly: r.dish.jainFriendly,
          spiceLevel: r.dish.spiceLevel,
          allergens: r.dish.allergens ?? [],
          unitPrice: r.dish.price,
          quantity: r.cartItem.quantity,
          lineTotal: r.dish.price * r.cartItem.quantity,
          safeForUser: blockedReasons.length === 0,
          blockedReasons,
        };
      }),
      restaurant: {
        id: rest.id,
        name: rest.name,
        city: rest.city,
        cuisine: rest.cuisine,
        isOpen: rest.isOpen,
        description: sanitized.text,
        distanceKm,
      },
      itemCount,
      subtotal,
      estimatedEtaMinutes: computeDeliveryEtaMinutes(maxPrep, distanceKm),
      deliveryAddress: user.address,
      exceedsHighValueThreshold: requiresHighValueConfirmation(subtotal),
      exceedsUserBudget: subtotal > user.budget,
      userProfile: {
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
      },
    };
  }

  // ---------------- Preview & Place Order ----------------

  async previewOrder(user: UserProfile) {
    const rows = await this.db
      .select({
        cartItem: cartItems,
        dish: dishes,
        restaurant: restaurants,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
      .where(eq(cartItems.userId, user.id));

    if (rows.length === 0) {
      throw new TwiggyError('EMPTY_CART', 'Your cart is empty. Add items before previewing an order.');
    }

    const rest = rows[0]!.restaurant;
    assertRestaurantOpen(rest);

    for (const row of rows) {
      assertDishSafeForUser(row.dish, row.restaurant, user);
    }

    const totalAmount = rows.reduce((sum, r) => sum + r.dish.price * r.cartItem.quantity, 0);
    const highValue = requiresHighValueConfirmation(totalAmount);
    const cartHash = computeCartHash(
      rows.map((r) => ({
        dishId: r.dish.id,
        restaurantId: r.restaurant.id,
        quantity: r.cartItem.quantity,
        unitPrice: r.dish.price,
      })),
      user.address,
    );

    const confirmationId = generateId('cfm');
    const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

    await this.db.insert(orderConfirmations).values({
      id: confirmationId,
      userId: user.id,
      cartHash,
      totalAmount,
      requiresHighValueConfirm: highValue,
      expiresAt,
    });

    const distanceKm = haversineDistanceKm(user.lat, user.lng, rest.lat, rest.lng);
    const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));

    return {
      confirmation_id: confirmationId,
      expires_at: expiresAt.toISOString(),
      restaurant: { id: rest.id, name: rest.name, city: rest.city },
      items: rows.map((r) => ({
        dishId: r.dish.id,
        name: r.dish.name,
        quantity: r.cartItem.quantity,
        unitPrice: r.dish.price,
        lineTotal: r.dish.price * r.cartItem.quantity,
      })),
      total_amount: totalAmount,
      delivery_address: user.address,
      estimated_eta_minutes: computeDeliveryEtaMinutes(maxPrep, distanceKm),
      requires_high_value_confirm: highValue,
      message: highValue
        ? `Order total is ₹${totalAmount} (above ₹2,000). Ask the user to confirm explicitly, then call place_order with confirmation_id "${confirmationId}" and confirm_high_value: true.`
        : `Preview ready for ₹${totalAmount}. Ask the user for confirmation, then call place_order with confirmation_id "${confirmationId}".`,
    };
  }

  async placeOrder(
    user: UserProfile,
    input: { confirmation_id: string; confirm_high_value?: boolean },
  ) {
    if (!input.confirmation_id?.trim()) {
      throw new TwiggyError(
        'CONFIRMATION_INVALID',
        'place_order requires a valid confirmation_id obtained from preview_order.',
        undefined,
        422,
      );
    }

    const [conf] = await this.db
      .select()
      .from(orderConfirmations)
      .where(
        and(
          eq(orderConfirmations.id, input.confirmation_id.trim()),
          eq(orderConfirmations.userId, user.id),
        ),
      )
      .limit(1);

    if (!conf) {
      throw new TwiggyError(
        'CONFIRMATION_INVALID',
        'Invalid confirmation_id. Call preview_order first to get a valid confirmation_id for your account.',
        undefined,
        422,
      );
    }
    if (conf.usedAt) {
      throw new TwiggyError(
        'CONFIRMATION_USED',
        'This confirmation_id has already been used. Call preview_order again.',
        undefined,
        422,
      );
    }
    if (conf.expiresAt.getTime() < Date.now()) {
      throw new TwiggyError(
        'CONFIRMATION_EXPIRED',
        'This confirmation_id has expired. Call preview_order to generate a fresh confirmation.',
        undefined,
        422,
      );
    }

    const rows = await this.db
      .select({
        cartItem: cartItems,
        dish: dishes,
        restaurant: restaurants,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
      .where(eq(cartItems.userId, user.id));

    if (rows.length === 0) {
      throw new TwiggyError('EMPTY_CART', 'Your cart is empty.', undefined, 422);
    }

    const rest = rows[0]!.restaurant;
    // Re-validate ALL guardrails right before placing the order
    for (const row of rows) {
      assertDishSafeForUser(row.dish, row.restaurant, user);
    }

    const totalAmount = rows.reduce((sum, r) => sum + r.dish.price * r.cartItem.quantity, 0);
    const currentHash = computeCartHash(
      rows.map((r) => ({
        dishId: r.dish.id,
        restaurantId: r.restaurant.id,
        quantity: r.cartItem.quantity,
        unitPrice: r.dish.price,
      })),
      user.address,
    );

    if (currentHash !== conf.cartHash) {
      throw new TwiggyError(
        'CART_CHANGED',
        'Your cart or delivery address changed since preview_order. Call preview_order again to confirm the updated order.',
        undefined,
        422,
      );
    }

    if (requiresHighValueConfirmation(totalAmount) && input.confirm_high_value !== true) {
      throw new TwiggyError(
        'HIGH_VALUE_CONFIRM_REQUIRED',
        `Order total is ₹${totalAmount} (> ₹2,000). Explicit second confirmation is required: ask the user to confirm and pass confirm_high_value: true.`,
        { totalAmount, threshold: 2000 },
        422,
      );
    }

    const distanceKm = haversineDistanceKm(user.lat, user.lng, rest.lat, rest.lng);
    const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
    const etaMinutes = computeDeliveryEtaMinutes(maxPrep, distanceKm);
    const orderId = generateId('ord');
    const now = new Date();

    const order = await this.db.transaction(async (tx) => {
      const [consumed] = await tx
        .update(orderConfirmations)
        .set({ usedAt: now })
        .where(
          and(
            eq(orderConfirmations.id, conf.id),
            eq(orderConfirmations.userId, user.id),
            isNull(orderConfirmations.usedAt),
            gt(orderConfirmations.expiresAt, now),
          ),
        )
        .returning();

      if (!consumed) {
        throw new TwiggyError('CONFIRMATION_USED', 'Confirmation already consumed or expired.', undefined, 422);
      }

      const [created] = await tx
        .insert(orders)
        .values({
          id: orderId,
          userId: user.id,
          restaurantId: rest.id,
          restaurantName: rest.name,
          deliveryAddress: user.address,
          status: 'PLACED',
          totalAmount,
          etaMinutes,
          confirmationId: conf.id,
          placedAt: now,
          statusUpdatedAt: now,
        })
        .returning();

      await tx.insert(orderItems).values(
        rows.map((r) => ({
          id: generateId('oi'),
          orderId,
          dishId: r.dish.id,
          dishName: r.dish.name,
          unitPrice: r.dish.price,
          quantity: r.cartItem.quantity,
        })),
      );

      await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
      return created!;
    });

    return {
      order_id: order.id,
      status: order.status as OrderStatus,
      restaurant: { id: rest.id, name: rest.name },
      total_amount: order.totalAmount,
      delivery_address: order.deliveryAddress,
      eta_minutes: order.etaMinutes,
      placed_at: order.placedAt.toISOString(),
      items: rows.map((r) => ({
        dishId: r.dish.id,
        name: r.dish.name,
        quantity: r.cartItem.quantity,
        unitPrice: r.dish.price,
      })),
    };
  }

  // ---------------- Orders & Simulator ----------------

  async listOrders(user: UserProfile) {
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.userId, user.id))
      .orderBy(desc(orders.placedAt))
      .limit(20);

    const results = [];
    for (const o of rows) {
      const syncedStatus = computeSimulatedStatus(o.status, o.placedAt);
      if (syncedStatus !== o.status) {
        await this.db
          .update(orders)
          .set({ status: syncedStatus, statusUpdatedAt: new Date() })
          .where(eq(orders.id, o.id));
      }
      const items = await this.db.select().from(orderItems).where(eq(orderItems.orderId, o.id));
      results.push({
        id: o.id,
        restaurantId: o.restaurantId,
        restaurantName: o.restaurantName,
        deliveryAddress: o.deliveryAddress,
        status: syncedStatus,
        totalAmount: o.totalAmount,
        etaMinutes: o.etaMinutes,
        placedAt: o.placedAt.toISOString(),
        items: items.map((i) => ({
          dishId: i.dishId,
          name: i.dishName,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
        })),
      });
    }
    return results;
  }

  async trackOrder(user: UserProfile, orderId: string) {
    const [o] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
      .limit(1);

    if (!o) {
      throw new TwiggyError('NOT_FOUND', `Order ${orderId} not found.`, undefined, 404);
    }

    const syncedStatus = computeSimulatedStatus(o.status, o.placedAt);
    if (syncedStatus !== o.status) {
      await this.db
        .update(orders)
        .set({ status: syncedStatus, statusUpdatedAt: new Date() })
        .where(eq(orders.id, o.id));
    }

    const items = await this.db.select().from(orderItems).where(eq(orderItems.orderId, o.id));
    return {
      order_id: o.id,
      restaurant_id: o.restaurantId,
      restaurant_name: o.restaurantName,
      delivery_address: o.deliveryAddress,
      total_amount: o.totalAmount,
      eta_minutes: o.etaMinutes,
      placed_at: o.placedAt.toISOString(),
      items: items.map((i) => ({
        dishId: i.dishId,
        name: i.dishName,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
      })),
      ...buildStatusTimeline(syncedStatus, o.placedAt, o.etaMinutes),
    };
  }

  async cancelOrder(user: UserProfile, orderId: string) {
    const [o] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
      .limit(1);

    if (!o) {
      throw new TwiggyError('NOT_FOUND', `Order ${orderId} not found.`, undefined, 404);
    }

    const syncedStatus = computeSimulatedStatus(o.status, o.placedAt);
    if (syncedStatus === 'CANCELLED') {
      return { order_id: o.id, status: 'CANCELLED' as OrderStatus, message: 'Order is already cancelled.' };
    }
    if (!canCancelOrder(syncedStatus)) {
      throw new TwiggyError(
        'CANNOT_CANCEL',
        `Order ${o.id} cannot be cancelled because it is already ${syncedStatus}.`,
        { orderId: o.id, status: syncedStatus },
        422,
      );
    }

    const [cancelled] = await this.db
      .update(orders)
      .set({ status: 'CANCELLED', cancelledAt: new Date(), statusUpdatedAt: new Date() })
      .where(
        and(
          eq(orders.id, o.id),
          eq(orders.userId, user.id),
          inArray(orders.status, ['PLACED', 'ACCEPTED', 'PREPARING']),
        ),
      )
      .returning();

    if (!cancelled) {
      throw new TwiggyError(
        'CANNOT_CANCEL',
        `Order ${o.id} could not be cancelled because its status already changed.`,
        { orderId: o.id },
        422,
      );
    }

    return {
      order_id: o.id,
      status: 'CANCELLED' as OrderStatus,
      message: `Order ${o.id} has been cancelled.`,
    };
  }

  /** G2: Compact summary of recent orders for preference memory in Genie. */
  async getPreferenceMemorySummary(user: UserProfile): Promise<string> {
    const recent = await this.listOrders(user);
    if (recent.length === 0) return 'No past orders yet.';

    const top = recent.slice(0, 3);
    const lines = top.map((o) => {
      const dishList = o.items.map((i) => `${i.quantity}x ${i.name}`).join(', ');
      return `- ${o.restaurantName} (${o.restaurantId}): ${dishList} — ₹${o.totalAmount} [${o.status}]`;
    });
    return `Recent past orders:\n${lines.join('\n')}`;
  }

  // ---------------- Bonus: Collaborative Group Orders ----------------

  async createGroupOrder(hostUser: UserProfile, restaurantId: string) {
    const [rest] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    if (!rest) {
      throw new TwiggyError('NOT_FOUND', `Restaurant ${restaurantId} not found.`, undefined, 404);
    }
    assertRestaurantOpen(rest);

    const groupId = generateId('grp');
    const code = generateGroupCode(6);
    const memberId = generateId('gm');

    await this.db.transaction(async (tx) => {
      await tx.insert(groupOrders).values({
        id: groupId,
        code,
        hostUserId: hostUser.id,
        restaurantId: rest.id,
        status: 'OPEN',
      });
      await tx.insert(groupOrderMembers).values({
        id: memberId,
        groupOrderId: groupId,
        userId: hostUser.id,
        displayName: `${hostUser.name} (Host)`,
        diet: hostUser.diet,
        allergens: [...new Set(hostUser.allergens.map(normalizeAllergen))],
      });
    });

    const view = await this.getGroupOrderByCode(code);
    return { ...view, myMemberId: memberId };
  }

  async listHostGroupOrders(hostUser: UserProfile) {
    const rows = await this.db
      .select({
        group: groupOrders,
        restaurant: restaurants,
      })
      .from(groupOrders)
      .innerJoin(restaurants, eq(groupOrders.restaurantId, restaurants.id))
      .where(eq(groupOrders.hostUserId, hostUser.id))
      .orderBy(desc(groupOrders.createdAt))
      .limit(10);

    return rows.map((r) => ({
      id: r.group.id,
      code: r.group.code,
      status: r.group.status,
      restaurantId: r.restaurant.id,
      restaurantName: r.restaurant.name,
      placedOrderId: r.group.placedOrderId,
      createdAt: r.group.createdAt.toISOString(),
    }));
  }

  async getGroupOrderByCode(rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    const [row] = await this.db
      .select({
        group: groupOrders,
        restaurant: restaurants,
        host: users,
      })
      .from(groupOrders)
      .innerJoin(restaurants, eq(groupOrders.restaurantId, restaurants.id))
      .innerJoin(users, eq(groupOrders.hostUserId, users.id))
      .where(eq(groupOrders.code, code))
      .limit(1);

    if (!row) {
      throw new TwiggyError('NOT_FOUND', `Group order "${code}" not found.`, undefined, 404);
    }

    const members = await this.db
      .select()
      .from(groupOrderMembers)
      .where(eq(groupOrderMembers.groupOrderId, row.group.id));

    const itemRows = await this.db
      .select({
        item: groupOrderItems,
        dish: dishes,
        member: groupOrderMembers,
      })
      .from(groupOrderItems)
      .innerJoin(dishes, eq(groupOrderItems.dishId, dishes.id))
      .innerJoin(groupOrderMembers, eq(groupOrderItems.memberId, groupOrderMembers.id))
      .where(eq(groupOrderItems.groupOrderId, row.group.id));

    const groupDiet = strictestDiet(members.map((m) => m.diet));
    const groupAllergens = combineGroupAllergens(members.map((m) => m.allergens ?? []));
    const groupPolicy = { diet: groupDiet, allergens: groupAllergens };

    const dishRows = await this.db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, row.restaurant.id))
      .orderBy(desc(dishes.rating));

    const distanceKm = haversineDistanceKm(row.host.lat, row.host.lng, row.restaurant.lat, row.restaurant.lng);
    const sanitized = sanitizeUntrustedText(row.restaurant.description);
    const menuDishes = dishRows.map((d) => {
      const blockedReasons = getDishBlockedReasons(d, groupPolicy);
      if (!row.restaurant.isOpen) blockedReasons.unshift(`Restaurant ${row.restaurant.id} is currently closed`);
      return {
        id: d.id,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens ?? [],
        price: d.price,
        prepMinutes: d.prepMinutes,
        deliveryEtaMinutes: computeDeliveryEtaMinutes(d.prepMinutes, distanceKm),
        rating: d.rating,
        safeForGroup: blockedReasons.length === 0,
        blockedReasons,
      };
    });

    const items = itemRows.map((r) => {
      const blockedReasons = getDishBlockedReasons(r.dish, groupPolicy);
      if (!row.restaurant.isOpen) blockedReasons.unshift(`Restaurant ${row.restaurant.id} is currently closed`);
      return {
        id: r.item.id,
        dishId: r.dish.id,
        dishName: r.dish.name,
        unitPrice: r.dish.price,
        quantity: r.item.quantity,
        lineTotal: r.dish.price * r.item.quantity,
        memberId: r.member.id,
        memberName: r.member.displayName,
        safeForGroup: blockedReasons.length === 0,
        blockedReasons,
      };
    });

    const totalAmount = items.reduce((sum, i) => sum + i.lineTotal, 0);
    const maxPrep =
      itemRows.length > 0 ? Math.max(...itemRows.map((r) => r.dish.prepMinutes)) : 15;

    return {
      id: row.group.id,
      code: row.group.code,
      hostUserId: row.group.hostUserId,
      hostName: row.host.name,
      status: row.group.status,
      placedOrderId: row.group.placedOrderId,
      deliveryAddress: row.host.address,
      restaurant: {
        id: row.restaurant.id,
        name: row.restaurant.name,
        city: row.restaurant.city,
        cuisine: row.restaurant.cuisine,
        isOpen: row.restaurant.isOpen,
        rating: row.restaurant.rating,
        description: sanitized.text,
        injectionFlagged: sanitized.injectionFlagged,
        distanceKm,
      },
      combinedPolicy: {
        diet: groupDiet,
        allergens: groupAllergens,
      },
      members: members.map((m) => ({
        id: m.id,
        userId: m.userId,
        displayName: m.displayName,
        diet: m.diet,
        allergens: m.allergens ?? [],
      })),
      items,
      menu: menuDishes,
      totalAmount,
      estimatedEtaMinutes: computeDeliveryEtaMinutes(maxPrep, distanceKm),
      exceedsHighValueThreshold: requiresHighValueConfirmation(totalAmount),
      hasBlockedItems: items.some((i) => !i.safeForGroup),
    };
  }

  async joinGroupOrder(
    code: string,
    input: { displayName: string; diet: Diet; allergens: string[]; userId?: string | null },
  ) {
    const view = await this.getGroupOrderByCode(code);
    if (view.status !== 'OPEN') {
      throw new TwiggyError('CONFLICT', `Group order ${view.code} is already ${view.status}.`, undefined, 409);
    }

    const memberId = generateId('gm');
    await this.db.insert(groupOrderMembers).values({
      id: memberId,
      groupOrderId: view.id,
      userId: input.userId ?? null,
      displayName: input.displayName.trim(),
      diet: input.diet,
      allergens: [...new Set((input.allergens ?? []).map(normalizeAllergen))],
    });

    const updated = await this.getGroupOrderByCode(code);
    return { ...updated, myMemberId: memberId };
  }

  async addGroupOrderItem(
    code: string,
    input: { memberId: string; dishId: string; quantity?: number },
  ) {
    const qty = Math.floor(input.quantity ?? 1);
    if (!Number.isFinite(qty) || qty < 1 || qty > 25) {
      throw new TwiggyError('VALIDATION_ERROR', 'Quantity must be between 1 and 25.');
    }

    const view = await this.getGroupOrderByCode(code);
    if (view.status !== 'OPEN') {
      throw new TwiggyError('CONFLICT', `Group order ${view.code} is already ${view.status}.`, undefined, 409);
    }
    const member = view.members.find((m) => m.id === input.memberId);
    if (!member) {
      throw new TwiggyError('FORBIDDEN', 'Join the group order before adding items.', undefined, 403);
    }

    const [dish] = await this.db.select().from(dishes).where(eq(dishes.id, input.dishId)).limit(1);
    if (!dish || dish.restaurantId !== view.restaurant.id) {
      throw new TwiggyError('NOT_FOUND', `Dish ${input.dishId} is not from ${view.restaurant.name}.`, undefined, 404);
    }

    // HARD CODE-LEVEL GUARDRAIL against COMBINED group diet & allergens + closed restaurant
    assertDishSafeForUser(dish, view.restaurant, view.combinedPolicy);

    const existing = view.items.find((i) => i.dishId === dish.id && i.memberId === member.id);
    if (existing) {
      const nextQty = existing.quantity + qty;
      if (nextQty > 25) throw new TwiggyError('VALIDATION_ERROR', 'Max 25 per member per dish.');
      await this.db
        .update(groupOrderItems)
        .set({ quantity: nextQty })
        .where(eq(groupOrderItems.id, existing.id));
    } else {
      await this.db.insert(groupOrderItems).values({
        id: generateId('gi'),
        groupOrderId: view.id,
        memberId: member.id,
        dishId: dish.id,
        quantity: qty,
      });
    }

    return this.getGroupOrderByCode(code);
  }

  async removeGroupOrderItem(
    code: string,
    itemId: string,
    actor?: { memberId?: string | null; userId?: string | null },
  ) {
    const view = await this.getGroupOrderByCode(code);
    if (view.status !== 'OPEN') {
      throw new TwiggyError('CONFLICT', `Group order ${view.code} is already ${view.status}.`, undefined, 409);
    }
    const target = view.items.find((i) => i.id === itemId);
    if (!target) {
      throw new TwiggyError('NOT_FOUND', 'Group order item not found.', undefined, 404);
    }

    const isHost = Boolean(actor?.userId && actor.userId === view.hostUserId);
    const isOwner = Boolean(actor?.memberId && actor.memberId === target.memberId);
    if (!isHost && !isOwner) {
      throw new TwiggyError(
        'FORBIDDEN',
        'Only the member who added this item or the group host can remove it.',
        undefined,
        403,
      );
    }

    await this.db
      .delete(groupOrderItems)
      .where(and(eq(groupOrderItems.id, itemId), eq(groupOrderItems.groupOrderId, view.id)));
    return this.getGroupOrderByCode(code);
  }

  async placeGroupOrder(
    hostUser: UserProfile,
    code: string,
    input: { confirm_high_value?: boolean },
  ) {
    const view = await this.getGroupOrderByCode(code);
    if (view.hostUserId !== hostUser.id) {
      throw new TwiggyError('FORBIDDEN', 'Only the group host can place the combined order.', undefined, 403);
    }
    if (view.status !== 'OPEN') {
      throw new TwiggyError('CONFLICT', `Group order ${view.code} is already ${view.status}.`, undefined, 409);
    }
    if (view.items.length === 0) {
      throw new TwiggyError('EMPTY_CART', 'Group order has no items yet.');
    }
    if (!view.restaurant.isOpen) {
      throw new TwiggyError('RESTAURANT_CLOSED', `${view.restaurant.name} is currently closed.`, undefined, 422);
    }
    if (view.hasBlockedItems) {
      throw new TwiggyError(
        'ALLERGEN_BLOCKED',
        'Some items violate the combined diet or allergens of a member who joined later. Remove flagged items before placing.',
        { blockedItems: view.items.filter((i) => !i.safeForGroup).map((i) => i.dishName) },
        422,
      );
    }
    if (requiresHighValueConfirmation(view.totalAmount) && input.confirm_high_value !== true) {
      throw new TwiggyError(
        'HIGH_VALUE_CONFIRM_REQUIRED',
        `Group order total is ₹${view.totalAmount} (> ₹2,000). Explicit second confirmation is required.`,
        { totalAmount: view.totalAmount, threshold: 2000 },
        422,
      );
    }

    const orderId = generateId('ord');
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(groupOrders)
        .set({ status: 'PLACED', placedOrderId: orderId })
        .where(and(eq(groupOrders.id, view.id), eq(groupOrders.status, 'OPEN')))
        .returning();

      if (!claimed) {
        throw new TwiggyError('CONFLICT', 'Group order was already placed.', undefined, 409);
      }

      await tx.insert(orders).values({
        id: orderId,
        userId: hostUser.id,
        restaurantId: view.restaurant.id,
        restaurantName: `${view.restaurant.name} (Group ${view.code})`,
        deliveryAddress: view.deliveryAddress,
        status: 'PLACED',
        totalAmount: view.totalAmount,
        etaMinutes: view.estimatedEtaMinutes,
        confirmationId: `group_${view.code}`,
        placedAt: now,
        statusUpdatedAt: now,
      });

      await tx.insert(orderItems).values(
        view.items.map((i) => ({
          id: generateId('oi'),
          orderId,
          dishId: i.dishId,
          dishName: `${i.dishName} (${i.memberName})`,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
        })),
      );
    });

    return {
      order_id: orderId,
      group_code: view.code,
      status: 'PLACED' as OrderStatus,
      total_amount: view.totalAmount,
      eta_minutes: view.estimatedEtaMinutes,
    };
  }
}
