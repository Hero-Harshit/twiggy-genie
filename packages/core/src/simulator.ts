import { OrderStatus } from './types.js';

export const ACTIVE_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const CANCELLABLE_STATUSES = new Set<OrderStatus>(['PLACED', 'ACCEPTED', 'PREPARING']);

export function getOrderStepSeconds(): number {
  const raw = Number(process.env.ORDER_STEP_SECONDS ?? 12);
  return Number.isFinite(raw) && raw > 0 ? raw : 12;
}

/**
 * Deterministic serverless-safe simulator: computes the order's current lifecycle
 * stage from elapsed time since `placedAt` so status advances reliably without
 * needing background timers on Vercel.
 */
export function computeSimulatedStatus(
  currentStatus: string,
  placedAt: Date,
  now: Date = new Date(),
  stepSeconds: number = getOrderStepSeconds(),
): OrderStatus {
  if (currentStatus === 'CANCELLED' || currentStatus === 'DELIVERED') {
    return currentStatus as OrderStatus;
  }

  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  const stepIndex = Math.min(ACTIVE_LIFECYCLE.length - 1, Math.floor(elapsedSec / stepSeconds));
  const currentIndex = ACTIVE_LIFECYCLE.indexOf(currentStatus as OrderStatus);

  if (currentIndex === -1) return 'PLACED';
  return ACTIVE_LIFECYCLE[Math.max(currentIndex, stepIndex)]!;
}

export function canCancelOrder(status: string): boolean {
  return CANCELLABLE_STATUSES.has(status as OrderStatus);
}

export function buildStatusTimeline(status: OrderStatus, placedAt: Date, etaMinutes: number) {
  const stepSec = getOrderStepSeconds();
  const activeIdx = ACTIVE_LIFECYCLE.indexOf(status);
  return {
    currentStatus: status,
    isCancelled: status === 'CANCELLED',
    isDelivered: status === 'DELIVERED',
    etaRemainingMinutes:
      status === 'DELIVERED' || status === 'CANCELLED'
        ? 0
        : Math.max(1, Math.round(etaMinutes * (1 - Math.max(0, activeIdx) / (ACTIVE_LIFECYCLE.length - 1)))),
    steps: ACTIVE_LIFECYCLE.map((step, idx) => ({
      status: step,
      completed: status !== 'CANCELLED' && idx <= activeIdx,
      current: step === status,
      estimatedAt: new Date(placedAt.getTime() + idx * stepSec * 1000).toISOString(),
    })),
  };
}
