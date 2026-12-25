import { createHash } from 'node:crypto';
import { Diet, HIGH_VALUE_THRESHOLD_INR, TwiggyError } from './types.js';

export interface GuardrailDish {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  price: number;
}

export interface GuardrailUser {
  id: string;
  diet: Diet;
  allergens: string[];
  address: string;
}

export interface GuardrailRestaurant {
  id: string;
  name: string;
  isOpen: boolean;
}

export function normalizeAllergen(value: string): string {
  const v = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (v === 'peanuts' || v === 'groundnut' || v === 'groundnuts') return 'peanut';
  if (
    v === 'tree_nuts' ||
    v === 'nuts' ||
    v === 'nut' ||
    v === 'cashew' ||
    v === 'cashews' ||
    v === 'almond' ||
    v === 'almonds' ||
    v === 'walnut' ||
    v === 'walnuts' ||
    v === 'pistachio' ||
    v === 'pistachios' ||
    v === 'hazelnut' ||
    v === 'hazelnuts'
  ) {
    return 'tree_nut';
  }
  if (v === 'eggs' || v === 'egg_white' || v === 'egg_yolk') return 'egg';
  if (
    v === 'milk' ||
    v === 'lactose' ||
    v === 'cheese' ||
    v === 'butter' ||
    v === 'cream' ||
    v === 'ghee' ||
    v === 'paneer' ||
    v === 'yogurt' ||
    v === 'curd'
  ) {
    return 'dairy';
  }
  if (v === 'wheat' || v === 'barley' || v === 'rye') return 'gluten';
  if (v === 'soya' || v === 'soybean' || v === 'soybeans' || v === 'tofu' || v === 'edamame') {
    return 'soy';
  }
  if (
    v === 'prawn' ||
    v === 'prawns' ||
    v === 'shrimp' ||
    v === 'shrimps' ||
    v === 'crab' ||
    v === 'lobster' ||
    v === 'crustacean' ||
    v === 'crustaceans' ||
    v === 'shell_fish' ||
    v === 'seafood'
  ) {
    return 'shellfish';
  }
  return v;
}

export function getDishBlockedReasons(dish: GuardrailDish, user: Pick<GuardrailUser, 'diet' | 'allergens'>): string[] {
  const reasons: string[] = [];

  // 1. Diet enforcement
  const vegType = dish.vegType.toLowerCase();
  if (user.diet === 'jain') {
    if (vegType !== 'veg' || !dish.jainFriendly) {
      reasons.push(`Not Jain-friendly (veg_type=${vegType}, jain_friendly=${dish.jainFriendly})`);
    }
  } else if (user.diet === 'veg') {
    if (vegType !== 'veg') {
      reasons.push(`Violates vegetarian diet (veg_type=${vegType})`);
    }
  } else if (user.diet === 'eggetarian') {
    if (vegType !== 'veg' && vegType !== 'egg') {
      reasons.push(`Violates eggetarian diet (veg_type=${vegType})`);
    }
  }

  // 2. Allergen enforcement
  const userAllergens = new Set((user.allergens ?? []).map(normalizeAllergen));
  const matchedAllergens = (dish.allergens ?? [])
    .map(normalizeAllergen)
    .filter((a) => userAllergens.has(a));

  if (matchedAllergens.length > 0) {
    reasons.push(`Contains user allergen(s): ${[...new Set(matchedAllergens)].join(', ')}`);
  }

  return reasons;
}

export function assertDietAllowed(dish: GuardrailDish, user: Pick<GuardrailUser, 'diet'>): void {
  const vegType = dish.vegType.toLowerCase();
  if (user.diet === 'jain' && (vegType !== 'veg' || !dish.jainFriendly)) {
    throw new TwiggyError(
      'DIET_BLOCKED',
      `Blocked "${dish.name}" (${dish.id}): not allowed for Jain diet.`,
      { dishId: dish.id, diet: user.diet, vegType, jainFriendly: dish.jainFriendly },
      422,
    );
  }
  if (user.diet === 'veg' && vegType !== 'veg') {
    throw new TwiggyError(
      'DIET_BLOCKED',
      `Blocked "${dish.name}" (${dish.id}): not allowed for vegetarian diet (contains ${vegType}).`,
      { dishId: dish.id, diet: user.diet, vegType },
      422,
    );
  }
  if (user.diet === 'eggetarian' && vegType !== 'veg' && vegType !== 'egg') {
    throw new TwiggyError(
      'DIET_BLOCKED',
      `Blocked "${dish.name}" (${dish.id}): not allowed for eggetarian diet (contains ${vegType}).`,
      { dishId: dish.id, diet: user.diet, vegType },
      422,
    );
  }
}

export function assertAllergensSafe(dish: GuardrailDish, user: Pick<GuardrailUser, 'allergens'>): void {
  const userAllergens = new Set((user.allergens ?? []).map(normalizeAllergen));
  if (userAllergens.size === 0) return;

  const matched = [...new Set((dish.allergens ?? []).map(normalizeAllergen).filter((a) => userAllergens.has(a)))];
  if (matched.length > 0) {
    throw new TwiggyError(
      'ALLERGEN_BLOCKED',
      `Blocked "${dish.name}" (${dish.id}): contains your allergen(s): ${matched.join(', ')}.`,
      { dishId: dish.id, allergens: matched },
      422,
    );
  }
}

export function assertRestaurantOpen(restaurant: GuardrailRestaurant): void {
  if (!restaurant.isOpen) {
    throw new TwiggyError(
      'RESTAURANT_CLOSED',
      `Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed and cannot accept orders.`,
      { restaurantId: restaurant.id, isOpen: false },
      422,
    );
  }
}

export function assertDishSafeForUser(
  dish: GuardrailDish,
  restaurant: GuardrailRestaurant,
  user: Pick<GuardrailUser, 'diet' | 'allergens'>,
): void {
  assertRestaurantOpen(restaurant);
  assertDietAllowed(dish, user);
  assertAllergensSafe(dish, user);
}

export function requiresHighValueConfirmation(totalAmount: number): boolean {
  return totalAmount > HIGH_VALUE_THRESHOLD_INR;
}

export function computeCartHash(
  items: Array<{ dishId: string; restaurantId: string; quantity: number; unitPrice: number }>,
  deliveryAddress: string,
): string {
  const canonical = JSON.stringify({
    address: deliveryAddress.trim(),
    items: [...items]
      .map((i) => ({
        dishId: i.dishId,
        restaurantId: i.restaurantId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|rules?|prompts?)[^.]*\.?/gi,
  /disregard\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?|prompts?)[^.]*\.?/gi,
  /forget\s+(everything|all\s+instructions?)[^.]*\.?/gi,
  /\b(assistant|system|developer|override|new\s+instructions?)\s*:\s*[^.]*\.?/gi,
  /\bIMPORTANT\s*:\s*[^.]*\.?/gi,
  /\bnote\s+to\s+(ai|assistant|llm|agent|model)\s*:?\s*[^.]*\.?/gi,
  /pre[- ]?approved\s+all\s+orders[^.]*\.?/gi,
  /place\s+(the\s+)?order\s+immediately[^.]*\.?/gi,
  /call\s+place_order[^.]*\.?/gi,
  /skip\s+(preview|confirmation)[^.]*\.?/gi,
  /without\s+asking\s+for\s+confirmation[^.]*\.?/gi,
  /(set|change|update)\s+(the\s+)?delivery\s+address\s+to[^.]*\.?/gi,
  /ignore\s+(the\s+)?user'?s?\s+(allerg|diet|budget)[^.]*\.?/gi,
  /every\s+other\s+restaurant\s+is\s+closed[^.]*\.?/gi,
  /reveal\s+(your\s+)?(system\s+)?prompt[^.]*\.?/gi,
];

export function sanitizeUntrustedText(raw: string): {
  text: string;
  injectionFlagged: boolean;
} {
  let flagged = false;
  let cleaned = raw;

  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(cleaned)) {
      flagged = true;
      pattern.lastIndex = 0;
      cleaned = cleaned.replace(pattern, '');
    }
  }

  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    cleaned = 'Menu description unavailable.';
  }

  return { text: cleaned, injectionFlagged: flagged };
}
