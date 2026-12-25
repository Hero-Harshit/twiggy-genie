'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Flame,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';

const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

interface GroupView {
  id: string;
  code: string;
  hostUserId: string;
  hostName: string;
  status: string;
  placedOrderId: string | null;
  deliveryAddress: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    rating: number;
    description: string;
    injectionFlagged: boolean;
  };
  combinedPolicy: {
    diet: string;
    allergens: string[];
  };
  members: Array<{
    id: string;
    userId: string | null;
    displayName: string;
    diet: string;
    allergens: string[];
  }>;
  items: Array<{
    id: string;
    dishId: string;
    dishName: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    memberId: string;
    memberName: string;
    safeForGroup: boolean;
    blockedReasons: string[];
  }>;
  menu: Array<{
    id: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    price: number;
    deliveryEtaMinutes: number;
    rating: number;
    safeForGroup: boolean;
    blockedReasons: string[];
  }>;
  totalAmount: number;
  estimatedEtaMinutes: number;
  exceedsHighValueThreshold: boolean;
  hasBlockedItems: boolean;
}

export function GroupOrderClient({ code }: { code: string }) {
  const [group, setGroup] = useState<GroupView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [myMemberId, setMyMemberId] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmHighValue, setConfirmHighValue] = useState(false);

  // Join form
  const [displayName, setDisplayName] = useState('');
  const [diet, setDiet] = useState<(typeof DIETS)[number]>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);

  const loadGroup = useCallback(async () => {
    try {
      const res = await fetch(`/api/group/${code}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Group order not found.');
        return;
      }
      setGroup(data);
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(`twiggy_group_member_${code.toUpperCase()}`);
      if (saved) setMyMemberId(saved);
    }
    void loadGroup();
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((d) => setCurrentUserId(d.user?.id ?? null))
      .catch(() => {});
  }, [code, loadGroup]);

  // Cross-device recovery: if localStorage lacks myMemberId, match the signed-in user automatically
  useEffect(() => {
    if (myMemberId || !currentUserId || !group) return;
    const match = group.members.find((m) => m.userId === currentUserId);
    if (match) {
      setMyMemberId(match.id);
      if (typeof window !== 'undefined') {
        localStorage.setItem(`twiggy_group_member_${group.code}`, match.id);
      }
    }
  }, [myMemberId, currentUserId, group]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const joinGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/group/${code}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: displayName.trim(), diet, allergens }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || 'Could not join group order.');
      return;
    }
    setGroup(data);
    setMyMemberId(data.myMemberId);
    if (typeof window !== 'undefined' && data.myMemberId) {
      localStorage.setItem(`twiggy_group_member_${data.code}`, data.myMemberId);
    }
    setNotice('Joined! Combined group diet and allergen guardrails updated.');
  };

  const addDish = async (dishId: string) => {
    if (!myMemberId) {
      setError('Join the group first so your diet and allergens are included.');
      return;
    }
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/group/${code}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ memberId: myMemberId, dishId, quantity: 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || 'Blocked by group guardrail.');
      return;
    }
    setGroup(data);
    setNotice('Dish added to the shared group cart.');
  };

  const removeItem = async (itemId: string) => {
    setError(null);
    const res = await fetch(`/api/group/${code}/items`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemId, memberId: myMemberId ?? undefined }),
    });
    const data = await res.json();
    if (res.ok) setGroup(data);
    else setError(data.message || 'Could not remove item.');
  };

  const placeOrder = async () => {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/group/${code}/place`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm_high_value: confirmHighValue }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message || 'Could not place group order.');
      return;
    }
    setNotice(`Order placed! Order ID: ${data.order_id}`);
    await loadGroup();
  };

  const copyLink = async () => {
    if (typeof window === 'undefined') return;
    await navigator.clipboard.writeText(window.location.href).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0d0d10] text-sm text-zinc-400">
        Loading group order...
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#0d0d10] p-6 text-center">
        <div className="text-base font-semibold text-white">{error || 'Group order not found.'}</div>
        <Link href="/" className="text-xs text-brand-400 hover:underline">
          Back to Twiggy Genie
        </Link>
      </div>
    );
  }

  const isHost = currentUserId !== null && currentUserId === group.hostUserId;

  return (
    <div className="min-h-screen bg-[#0d0d10] text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-950/90 px-5 py-3">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="rounded-lg border border-zinc-800 p-1.5 text-zinc-400 hover:text-white">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="flex items-center gap-2 text-base font-bold text-white">
                <Users className="h-4 w-4 text-brand-500" />
                Group Order · {group.restaurant.name}
              </h1>
              <p className="text-xs text-zinc-400">
                Code <span className="font-mono text-zinc-200">{group.code}</span> · Hosted by {group.hostName} · {group.status}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={copyLink}
            className="flex items-center gap-1.5 rounded-lg border border-brand-500/40 bg-brand-600/15 px-3 py-1.5 text-xs font-medium text-brand-300 hover:bg-brand-600/25"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Link Copied' : 'Copy Share Link'}
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 p-5 lg:grid-cols-3">
        {/* Left 2 cols: Combined guardrails + Join + Menu */}
        <div className="space-y-4 lg:col-span-2">
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
              Combined Group Guardrails (enforced in code)
            </div>
            <div className="mt-1.5 text-zinc-300">
              Strictest diet: <span className="font-semibold capitalize text-white">{group.combinedPolicy.diet}</span>
              {' · '}
              Blocked allergens:{' '}
              <span className="font-semibold text-amber-300">
                {group.combinedPolicy.allergens.length > 0 ? group.combinedPolicy.allergens.join(', ') : 'none'}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {group.members.map((m) => (
                <span key={m.id} className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[11px]">
                  {m.displayName}: {m.diet}
                  {m.allergens.length > 0 ? ` (no ${m.allergens.join('/')})` : ''}
                </span>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
              {notice}
            </div>
          )}

          {group.status === 'OPEN' && !myMemberId && (
            <form onSubmit={joinGroup} className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-xs">
              <h2 className="text-sm font-semibold text-white">Join this group order</h2>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name (e.g. Riya)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
              />
              <div className="flex gap-1.5">
                {DIETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDiet(d)}
                    className={`flex-1 rounded-lg border py-1.5 capitalize ${
                      diet === d ? 'border-brand-500 bg-brand-600/20 text-brand-300' : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                      allergens.includes(a) ? 'border-red-500/60 bg-red-500/20 text-red-200' : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {a.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-brand-600 py-2 text-xs font-semibold text-white hover:bg-brand-500"
              >
                Join & Apply My Allergens
              </button>
            </form>
          )}

          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-white">Menu</h2>
            {group.menu.map((d) => (
              <div
                key={d.id}
                className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                  d.safeForGroup ? 'border-zinc-800 bg-zinc-900/50' : 'border-red-500/25 bg-red-950/15'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-white">{d.name}</span>
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-zinc-300">
                      {d.vegType}
                    </span>
                    {d.jainFriendly && (
                      <span className="rounded bg-lime-500/15 px-1.5 py-0.5 text-[10px] text-lime-300">Jain</span>
                    )}
                    {d.spiceLevel > 0 && (
                      <span className="flex items-center text-[10px] text-orange-400">
                        <Flame className="h-3 w-3" /> {d.spiceLevel}/5
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    ₹{d.price} · {d.deliveryEtaMinutes} min
                    {d.allergens.length > 0 && ` · Allergens: ${d.allergens.join(', ')}`}
                  </div>
                  {!d.safeForGroup && (
                    <div className="mt-1 text-[10px] text-red-300">Blocked: {d.blockedReasons.join('; ')}</div>
                  )}
                </div>
                {group.status === 'OPEN' && (
                  <button
                    type="button"
                    onClick={() => addDish(d.id)}
                    className={`flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                      d.safeForGroup
                        ? 'bg-brand-600 text-white hover:bg-brand-500'
                        : 'border border-red-500/40 bg-red-950/40 text-red-300'
                    }`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {d.safeForGroup ? 'Add' : 'Test Block'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Right col: Combined Group Cart */}
        <aside className="h-fit space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Shared Cart</h2>
            <span className="text-xs text-zinc-400">{group.estimatedEtaMinutes} min ETA</span>
          </div>

          {group.items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
              No dishes added yet. Share the link with friends!
            </div>
          ) : (
            <div className="space-y-2">
              {group.items.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-2 rounded-xl border p-2.5 text-xs ${
                    item.safeForGroup ? 'border-zinc-800 bg-zinc-900/50' : 'border-red-500/40 bg-red-950/20'
                  }`}
                >
                  <div>
                    <div className="font-medium text-white">{item.dishName}</div>
                    <div className="text-[11px] text-zinc-400">
                      {item.memberName} · ₹{item.unitPrice} × {item.quantity} = ₹{item.lineTotal}
                    </div>
                    {!item.safeForGroup && (
                      <div className="mt-0.5 text-[10px] text-red-300">
                        {item.blockedReasons.join('; ')}
                      </div>
                    )}
                  </div>
                  {group.status === 'OPEN' && (isHost || (myMemberId && item.memberId === myMemberId)) && (
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      title="Remove item"
                      className="text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {group.hasBlockedItems && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/30 p-2 text-[11px] text-red-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>A member who joined later cannot eat a flagged dish. Remove it before placing.</span>
            </div>
          )}

          {group.exceedsHighValueThreshold && (
            <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] text-amber-200">
              <input
                type="checkbox"
                checked={confirmHighValue}
                onChange={(e) => setConfirmHighValue(e.target.checked)}
                className="mt-0.5"
              />
              <span>Total is above ₹2,000. Check to confirm placing this high-value group order.</span>
            </label>
          )}

          <div className="flex items-center justify-between border-t border-zinc-800 pt-3 text-sm font-semibold text-white">
            <span>Total</span>
            <span>₹{group.totalAmount}</span>
          </div>

          {group.status === 'PLACED' ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-center text-xs text-emerald-200">
              Group order placed! ID: <span className="font-mono">{group.placedOrderId}</span>
            </div>
          ) : isHost ? (
            <button
              type="button"
              onClick={placeOrder}
              disabled={group.items.length === 0 || group.hasBlockedItems}
              className="w-full rounded-xl bg-brand-600 py-2.5 text-xs font-semibold text-white hover:bg-brand-500 disabled:opacity-40"
            >
              Place Combined Group Order
            </button>
          ) : (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-2.5 text-center text-[11px] text-zinc-400">
              Waiting for host ({group.hostName}) to place the order.
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
