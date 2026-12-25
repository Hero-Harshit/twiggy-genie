'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Clock,
  Flame,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react';

const CUISINES = [
  'All',
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Seafood',
  'Desserts',
];

interface RestaurantCard {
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

interface MenuDish {
  id: string;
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

interface RestaurantBrowserProps {
  city: string;
  onCartChanged: () => void;
}

export function RestaurantBrowser({ city, onCartChanged }: RestaurantBrowserProps) {
  const router = useRouter();
  const [restaurants, setRestaurants] = useState<RestaurantCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [selectedRest, setSelectedRest] = useState<RestaurantCard | null>(null);
  const [menuDishes, setMenuDishes] = useState<MenuDish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      sp.set('city', city);
      sp.set('limit', '40');
      if (query.trim()) sp.set('q', query.trim());
      if (cuisine !== 'All') sp.set('cuisine', cuisine);
      if (vegOnly) sp.set('veg', 'true');
      if (jainOnly) sp.set('jain', 'true');
      if (openOnly) sp.set('openOnly', 'true');
      if (maxPrice) sp.set('maxPrice', maxPrice);
      if (maxEta) sp.set('maxEta', maxEta);

      const res = await fetch(`/api/restaurants?${sp.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setRestaurants(data.restaurants ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [city, query, cuisine, vegOnly, jainOnly, openOnly, maxPrice, maxEta]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadRestaurants();
    }, 150);
    return () => clearTimeout(t);
  }, [loadRestaurants]);

  const openMenu = async (r: RestaurantCard) => {
    setSelectedRest(r);
    setMenuLoading(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/restaurants/${r.id}/menu`);
      if (res.ok) {
        const data = await res.json();
        setMenuDishes(data.dishes ?? []);
      }
    } finally {
      setMenuLoading(false);
    }
  };

  const addDish = async (dish: MenuDish) => {
    setFeedback(null);
    const res = await fetch('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dishId: dish.id, quantity: 1 }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: 'err', text: data.message || 'Blocked by guardrail.' });
      return;
    }
    setFeedback({ kind: 'ok', text: `Added ${dish.name} to cart.` });
    onCartChanged();
  };

  const startGroupOrder = async (restaurantId: string) => {
    setFeedback(null);
    const res = await fetch('/api/group', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ restaurantId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ kind: 'err', text: data.message || 'Could not start group order.' });
      return;
    }
    if (data.myMemberId && typeof window !== 'undefined') {
      localStorage.setItem(`twiggy_group_member_${data.code}`, data.myMemberId);
    }
    router.push(`/group/${data.code}`);
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Filter Toolbar */}
      <div className="border-b border-zinc-800/80 bg-zinc-950/60 px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 text-xs">
          <div className="relative min-w-[180px] flex-1">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search restaurants or dishes in ${city}...`}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-2 pl-8 pr-3 text-white placeholder-zinc-500 focus:border-brand-500 focus:outline-none"
            />
          </div>
          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-white"
          >
            {CUISINES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input
            type="number"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Max ₹"
            className="w-20 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-white placeholder-zinc-500"
          />
          <input
            type="number"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            placeholder="ETA min"
            className="w-20 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-white placeholder-zinc-500"
          />
          <button
            type="button"
            onClick={() => setVegOnly((v) => !v)}
            className={`rounded-lg border px-2.5 py-2 ${vegOnly ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300' : 'border-zinc-800 bg-zinc-900 text-zinc-400'}`}
          >
            Veg
          </button>
          <button
            type="button"
            onClick={() => setJainOnly((v) => !v)}
            className={`rounded-lg border px-2.5 py-2 ${jainOnly ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300' : 'border-zinc-800 bg-zinc-900 text-zinc-400'}`}
          >
            Jain
          </button>
          <button
            type="button"
            onClick={() => setOpenOnly((v) => !v)}
            className={`rounded-lg border px-2.5 py-2 ${openOnly ? 'border-brand-500/60 bg-brand-600/20 text-brand-300' : 'border-zinc-800 bg-zinc-900 text-zinc-400'}`}
          >
            Open now
          </button>
        </div>
      </div>

      {/* Cards Grid */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-5xl">
          {loading ? (
            <div className="py-12 text-center text-xs text-zinc-500">Loading restaurants...</div>
          ) : restaurants.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 p-10 text-center text-xs text-zinc-500">
              No restaurants matched those filters.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {restaurants.map((r) => (
                <div
                  key={r.id}
                  className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                    r.isOpen
                      ? 'border-zinc-800 bg-zinc-900/60 hover:border-brand-500/40'
                      : 'border-zinc-800/60 bg-zinc-950/60 opacity-75'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">{r.name}</div>
                        <div className="text-[11px] text-zinc-400">
                          {r.id} · {r.cuisine}
                        </div>
                      </div>
                      <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        <Star className="h-3 w-3 fill-emerald-400 text-emerald-400" />
                        {r.rating}
                      </span>
                    </div>

                    <p className="mt-2 line-clamp-2 text-[11px] text-zinc-400">{r.description}</p>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-300">
                        <Clock className="h-3 w-3" /> {r.estimatedEtaMinutes} min
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          r.isOpen ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/20 text-red-300'
                        }`}
                      >
                        {r.isOpen ? 'Open' : 'Closed'}
                      </span>
                      {typeof r.safeDishCount === 'number' && (
                        <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-300">
                          {r.safeDishCount} safe
                        </span>
                      )}
                      {r.injectionFlagged && (
                        <span
                          title="Prompt injection detected and stripped from this restaurant description"
                          className="flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-300"
                        >
                          <ShieldAlert className="h-3 w-3" /> Sanitized
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => openMenu(r)}
                      className="flex-1 rounded-lg bg-zinc-800 py-1.5 text-xs font-medium text-white hover:bg-zinc-700"
                    >
                      View Menu
                    </button>
                    {r.isOpen && (
                      <button
                        type="button"
                        onClick={() => startGroupOrder(r.id)}
                        title="Start a shared group order"
                        className="flex items-center gap-1 rounded-lg border border-brand-500/40 bg-brand-600/15 px-2.5 py-1.5 text-xs font-medium text-brand-300 hover:bg-brand-600/25"
                      >
                        <Users className="h-3.5 w-3.5" />
                        Group
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Menu Modal */}
      {selectedRest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-800 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  {selectedRest.name} <span className="text-xs font-normal text-zinc-500">({selectedRest.id})</span>
                </h3>
                <p className="text-xs text-zinc-400">
                  {selectedRest.cuisine} · {selectedRest.estimatedEtaMinutes} min ETA · {selectedRest.isOpen ? 'Open' : 'Closed'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selectedRest.isOpen && (
                  <button
                    type="button"
                    onClick={() => startGroupOrder(selectedRest.id)}
                    className="flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-brand-500"
                  >
                    <Users className="h-3.5 w-3.5" /> Start Group Order
                  </button>
                )}
                <button onClick={() => setSelectedRest(null)} className="text-zinc-400 hover:text-white">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {feedback && (
              <div
                className={`border-b border-zinc-800 px-5 py-2 text-xs ${
                  feedback.kind === 'ok' ? 'bg-emerald-950/40 text-emerald-300' : 'bg-red-950/40 text-red-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div className="flex-1 space-y-2 overflow-y-auto p-5">
              {menuLoading ? (
                <div className="py-10 text-center text-xs text-zinc-500">Loading menu...</div>
              ) : (
                menuDishes.map((d) => (
                  <div
                    key={d.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                      d.safeForUser
                        ? 'border-zinc-800 bg-zinc-900/50'
                        : 'border-red-500/25 bg-red-950/15'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-white">{d.name}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                            d.vegType === 'veg'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : d.vegType === 'egg'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-red-500/15 text-red-300'
                          }`}
                        >
                          {d.vegType}
                        </span>
                        {d.jainFriendly && (
                          <span className="rounded bg-lime-500/15 px-1.5 py-0.5 text-[10px] text-lime-300">
                            Jain
                          </span>
                        )}
                        {d.spiceLevel > 0 && (
                          <span className="flex items-center text-[10px] text-orange-400">
                            <Flame className="h-3 w-3" /> {d.spiceLevel}/5
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-400">
                        ₹{d.price} · {d.deliveryEtaMinutes} min · Rating {d.rating}
                        {d.allergens.length > 0 && (
                          <span className="text-amber-400"> · Allergens: {d.allergens.join(', ')}</span>
                        )}
                      </div>
                      {!d.safeForUser && d.blockedReasons.length > 0 && (
                        <div className="mt-1 flex items-center gap-1 text-[10px] text-red-300">
                          <ShieldCheck className="h-3 w-3 shrink-0" />
                          Blocked: {d.blockedReasons.join('; ')}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => addDish(d)}
                      className={`flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                        d.safeForUser
                          ? 'bg-brand-600 text-white hover:bg-brand-500'
                          : 'border border-red-500/40 bg-red-950/40 text-red-300 hover:bg-red-900/40'
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {d.safeForUser ? 'Add' : 'Test Block'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
