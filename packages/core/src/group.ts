import { randomBytes } from 'node:crypto';
import { normalizeAllergen } from './guardrails.js';
import { Diet } from './types.js';

const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

/**
 * Computes the strictest diet across all group order members so every dish
 * added to a shared group order is safe for every participant.
 */
export function strictestDiet(diets: string[]): Diet {
  let strictest: Diet = 'nonveg';
  for (const raw of diets) {
    const d = (raw?.trim().toLowerCase() ?? 'nonveg') as Diet;
    if (d in DIET_STRICTNESS && DIET_STRICTNESS[d] > DIET_STRICTNESS[strictest]) {
      strictest = d;
    }
  }
  return strictest;
}

/**
 * Normalized union of all group members' allergens.
 */
export function combineGroupAllergens(memberAllergens: string[][]): string[] {
  const combined = new Set<string>();
  for (const list of memberAllergens) {
    for (const a of list ?? []) {
      const normalized = normalizeAllergen(a);
      if (normalized) combined.add(normalized);
    }
  }
  return [...combined].sort();
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateGroupCode(length = 6): string {
  const bytes = randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_CHARS[bytes[i]! % CODE_CHARS.length];
  }
  return code;
}
