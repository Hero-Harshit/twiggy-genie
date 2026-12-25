import { z } from 'zod';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export const CITY_CENTROIDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: 'MG Road, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: 'Bandra West, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: 'Connaught Place, Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, defaultAddress: 'Jubilee Hills, Hyderabad' },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: 'T. Nagar, Chennai' },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: 'Koregaon Park, Pune' },
};

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

export const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().trim().min(1)).default([]),
  city: z.string().trim().min(1),
  budget: z.number().int().positive().max(100_000).default(500),
});

export const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80).default('Twiggy User'),
  city: z.string().trim().min(1).default('Bengaluru'),
  address: z.string().trim().min(3).max(200).optional(),
  diet: z.enum(DIETS).default('veg'),
  allergens: z.array(z.string().trim().min(1)).default([]),
  budget: z.number().int().positive().max(100_000).default(500),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(3).max(200).optional(),
  city: z.string().trim().min(1).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().trim().min(1)).optional(),
  budget: z.number().int().positive().max(100_000).optional(),
});

export interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  isEvalUser: boolean;
}

export interface SafeRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  injectionFlagged: boolean;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm: number;
  estimatedEtaMinutes: number;
  safeDishCount?: number;
  minSafePrice?: number | null;
}

export interface SafeDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  deliveryEtaMinutes: number;
  rating: number;
  safeForUser: boolean;
  blockedReasons: string[];
}

export class TwiggyError extends Error {
  constructor(
    public readonly code:
      | 'UNAUTHORIZED'
      | 'NOT_FOUND'
      | 'FORBIDDEN'
      | 'VALIDATION_ERROR'
      | 'ALLERGEN_BLOCKED'
      | 'DIET_BLOCKED'
      | 'RESTAURANT_CLOSED'
      | 'MIXED_RESTAURANT'
      | 'EMPTY_CART'
      | 'CONFIRMATION_INVALID'
      | 'CONFIRMATION_EXPIRED'
      | 'CONFIRMATION_USED'
      | 'CART_CHANGED'
      | 'HIGH_VALUE_CONFIRM_REQUIRED'
      | 'CANNOT_CANCEL'
      | 'CONFLICT',
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly httpStatus: number = 400,
  ) {
    super(message);
    this.name = 'TwiggyError';
  }
}

export function normalizeCityName(city: string): string {
  const c = city.trim().toLowerCase();
  if (c === 'bangalore' || c === 'bengaluru' || c === 'blr') return 'Bengaluru';
  if (c === 'bombay' || c === 'mumbai' || c === 'bom') return 'Mumbai';
  if (c === 'new delhi' || c === 'delhi' || c === 'delhi ncr' || c === 'ncr') return 'Delhi';
  if (c === 'hyderabad' || c === 'hyd') return 'Hyderabad';
  if (c === 'madras' || c === 'chennai' || c === 'maa') return 'Chennai';
  if (c === 'poona' || c === 'pune' || c === 'pnq') return 'Pune';
  return city.trim();
}

export function getCityCoords(city: string): { lat: number; lng: number; defaultAddress: string } {
  const normalized = normalizeCityName(city);
  const key = Object.keys(CITY_CENTROIDS).find((c) => c.toLowerCase() === normalized.toLowerCase());
  return key ? CITY_CENTROIDS[key]! : CITY_CENTROIDS.Bengaluru!;
}
