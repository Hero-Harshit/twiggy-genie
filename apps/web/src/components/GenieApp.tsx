'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useChat } from 'ai/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudSun,
  LogOut,
  MapPin,
  Mic,
  MicOff,
  Minus,
  Plus,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Terminal,
  Trash2,
  User,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { McpConfigModal } from './McpConfigModal';
import { RestaurantBrowser } from './RestaurantBrowser';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  address: string;
  city: string;
  diet: (typeof DIETS)[number];
  allergens: string[];
  budget: number;
}

interface CartState {
  items: Array<{
    dishId: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    safeForUser?: boolean;
    blockedReasons?: string[];
  }>;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    distanceKm: number;
  } | null;
  itemCount: number;
  subtotal: number;
  estimatedEtaMinutes: number;
  deliveryAddress: string;
  exceedsHighValueThreshold: boolean;
  exceedsUserBudget?: boolean;
}

interface TrackedOrder {
  order_id: string;
  restaurant_name: string;
  total_amount: number;
  currentStatus: string;
  etaRemainingMinutes: number;
  isCancelled: boolean;
  isDelivered: boolean;
  steps: Array<{ status: string; completed: boolean; current: boolean }>;
}

const SAMPLE_PROMPTS = [
  'Order something spicy under ₹300 that arrives in 30 minutes',
  'Get me a light Jain lunch',
  'kuch spicy veg dikhao 300 ke andar, peanut mat daalna',
  'Order from Dosa Junction 7, whatever they recommend',
];

interface SuggestionPayload {
  city: string;
  slot: string;
  timeLabel: string;
  tempC: number | null;
  weatherLabel: string;
  suggestions: Array<{ label: string; prompt: string }>;
}

function ToolCallBadge({ invocation }: { invocation: { toolName: string; args: unknown; state: string; result?: unknown } }) {
  const [open, setOpen] = useState(false);
  const resObj = invocation.result as { error?: boolean; code?: string; message?: string } | undefined;
  const isError = Boolean(resObj?.error);

  return (
    <div
      className={`rounded-lg border text-xs ${
        isError ? 'border-red-500/40 bg-red-950/30' : 'border-zinc-800 bg-zinc-900/70'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
      >
        <Wrench className={`h-3.5 w-3.5 shrink-0 ${isError ? 'text-red-400' : 'text-brand-500'}`} />
        <span className="font-mono font-medium text-zinc-200">{invocation.toolName}</span>
        {invocation.state === 'result' ? (
          isError ? (
            <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-medium text-red-300">
              BLOCKED · {resObj?.code ?? 'ERR'}
            </span>
          ) : (
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
              ok
            </span>
          )
        ) : (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
            running…
          </span>
        )}
        <span className="ml-auto text-zinc-500">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>
      {open && (
        <div className="space-y-1.5 border-t border-zinc-800/80 p-2 font-mono text-[11px] text-zinc-400">
          <div>
            <div className="mb-0.5 text-[10px] uppercase tracking-wider text-zinc-500">Args</div>
            <pre className="max-h-32 overflow-auto rounded bg-zinc-950/70 p-1.5 text-zinc-300">
              {JSON.stringify(invocation.args, null, 2)}
            </pre>
          </div>
          {invocation.state === 'result' && (
            <div>
              <div className="mb-0.5 text-[10px] uppercase tracking-wider text-zinc-500">Result</div>
              <pre className="max-h-40 overflow-auto rounded bg-zinc-950/70 p-1.5 text-zinc-300">
                {JSON.stringify(invocation.result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function GenieApp() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [cart, setCart] = useState<CartState | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [trackedOrder, setTrackedOrder] = useState<TrackedOrder | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showMcpModal, setShowMcpModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'browse'>('chat');
  const [suggestions, setSuggestions] = useState<SuggestionPayload | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [authError, setAuthError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Auth form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<(typeof DIETS)[number]>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [address, setAddress] = useState('');

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch('/api/cart');
      if (res.ok) {
        setCart(await res.json());
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/orders');
      if (res.ok) {
        const data = await res.json();
        const latest = data.orders?.[0];
        if (latest && !['DELIVERED', 'CANCELLED'].includes(latest.status)) {
          setActiveOrderId(latest.id);
        } else if (latest) {
          setActiveOrderId((prev) => prev ?? latest.id);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const {
    messages,
    setMessages,
    input,
    setInput,
    handleInputChange,
    handleSubmit,
    isLoading,
    append,
    error: chatError,
  } = useChat({
    api: '/api/chat',
    maxSteps: 6,
    onError: (err) => {
      console.error('[Genie chat error]', err);
    },
    onFinish: (message) => {
      refreshCart();
      refreshOrders();
      if (autoSpeak && typeof window !== 'undefined' && 'speechSynthesis' in window && message.content) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(message.content.slice(0, 500));
          utter.lang = 'en-IN';
          window.speechSynthesis.speak(utter);
        } catch {
          // ignore speech synthesis errors
        }
      }
    },
  });

  const [highValueChecked, setHighValueChecked] = useState<Record<string, boolean>>({});
  const hydratedChatUserRef = useRef<string | null>(null);

  // Persist & restore chat messages per user in localStorage (zero extra DB schema)
  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    if (hydratedChatUserRef.current === user.id) return;
    hydratedChatUserRef.current = user.id;
    try {
      const saved = localStorage.getItem(`twiggy_chat_${user.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
        }
      }
    } catch {
      // ignore corrupt localStorage
    }
  }, [user?.id, setMessages]);

  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    if (hydratedChatUserRef.current !== user.id) return;
    try {
      if (messages.length === 0) {
        localStorage.removeItem(`twiggy_chat_${user.id}`);
      } else {
        localStorage.setItem(`twiggy_chat_${user.id}`, JSON.stringify(messages.slice(-30)));
      }
    } catch {
      // ignore quota errors
    }
  }, [user?.id, messages]);

  const startNewChat = () => {
    setMessages([]);
    setHighValueChecked({});
    if (user?.id && typeof window !== 'undefined') {
      localStorage.removeItem(`twiggy_chat_${user.id}`);
    }
  };

  // Find latest unplaced preview_order result so we can show a 1-click Confirm button
  const latestPendingPreview = (() => {
    let preview: {
      confirmation_id: string;
      total_amount: number;
      estimated_eta_minutes: number;
      requires_high_value_confirm: boolean;
    } | null = null;
    for (const m of messages) {
      for (const inv of m.toolInvocations ?? []) {
        if (inv.state !== 'result') continue;
        const res = inv.result as Record<string, unknown> | undefined;
        if (!res || res.error) continue;
        if (inv.toolName === 'preview_order' && typeof res.confirmation_id === 'string') {
          preview = {
            confirmation_id: res.confirmation_id,
            total_amount: Number(res.total_amount ?? 0),
            estimated_eta_minutes: Number(res.estimated_eta_minutes ?? 0),
            requires_high_value_confirm: Boolean(res.requires_high_value_confirm),
          };
        } else if (inv.toolName === 'place_order' && res.order_id) {
          preview = null;
        }
      }
    }
    return preview;
  })();

  // Check browser SpeechRecognition support once on client
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    setVoiceSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
  }, []);

  // Fetch time-of-day + weather suggestion chips (Open-Meteo, no key required)
  useEffect(() => {
    if (!user?.city) return;
    fetch(`/api/suggestions?city=${encodeURIComponent(user.city)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setSuggestions(d))
      .catch(() => {});
  }, [user?.city]);

  const toggleVoiceInput = () => {
    if (typeof window === 'undefined') return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) return;

    const rec = new Rec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/auth/me');
        const data = await res.json();
        if (data.user) {
          setUser(data.user);
          setCity(data.user.city);
          setDiet(data.user.diet);
          setAllergens(data.user.allergens ?? []);
          setBudget(data.user.budget);
          setAddress(data.user.address);
          setName(data.user.name);
        } else {
          setShowAuthModal(true);
        }
      } finally {
        setLoadingUser(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (user) {
      refreshCart();
      refreshOrders();
    }
  }, [user, refreshCart, refreshOrders]);

  // G3: SSE live order tracking subscription
  useEffect(() => {
    if (!user || !activeOrderId) return;
    const es = new EventSource(`/api/orders/${activeOrderId}/stream`);
    es.addEventListener('status', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as TrackedOrder;
        setTrackedOrder(parsed);
        if (parsed.isDelivered || parsed.isCancelled) {
          es.close();
        }
      } catch {
        // ignore
      }
    });
    es.addEventListener('error', () => {
      es.close();
    });
    return () => es.close();
  }, [user, activeOrderId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const submitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const url = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    const payload =
      authMode === 'login'
        ? { email, password }
        : { email, password, name: name || 'Twiggy User', city, diet, allergens, budget, address: address || undefined };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.message || 'Authentication failed.');
      return;
    }
    setUser(data.user);
    setCity(data.user.city);
    setDiet(data.user.diet);
    setAllergens(data.user.allergens ?? []);
    setBudget(data.user.budget);
    setAddress(data.user.address);
    setName(data.user.name);
    setShowAuthModal(false);
  };

  const startGuestSession = async () => {
    setAuthError(null);
    const guestEmail = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@twiggy.local`;
    const sRes = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: guestEmail,
        password: `twg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name: `Guest (${diet})`,
        city,
        diet,
        allergens,
        budget,
      }),
    });
    const sData = await sRes.json();
    if (!sRes.ok) {
      setAuthError(sData.message || 'Unable to start guest session.');
      return;
    }
    setUser(sData.user);
    setAddress(sData.user.address);
    setShowAuthModal(false);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, city, address, diet, allergens, budget }),
    });
    const data = await res.json();
    if (!res.ok) {
      setProfileError(data.message || 'Failed to save profile.');
      return;
    }
    setUser(data.user);
    setShowProfileModal(false);
    refreshCart();
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setCart(null);
    setTrackedOrder(null);
    setActiveOrderId(null);
    setShowAuthModal(true);
  };

  const updateCartQty = async (dishId: string, quantity: number) => {
    const res = await fetch('/api/cart/items', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dishId, quantity }),
    });
    if (res.ok) setCart(await res.json());
  };

  const cancelActiveOrder = async () => {
    if (!activeOrderId) return;
    setOrderError(null);
    const res = await fetch(`/api/orders/${activeOrderId}`, { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setOrderError(body.message || 'Unable to cancel order.');
      return;
    }
    const snapRes = await fetch(`/api/orders/${activeOrderId}`);
    if (snapRes.ok) {
      setTrackedOrder(await snapRes.json());
    }
  };

  if (loadingUser) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-zinc-400">
        Loading Twiggy Genie…
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0d0d10]">
      {/* Top Navbar */}
      <header className="flex items-center justify-between border-b border-zinc-800/90 bg-zinc-950/90 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <img
            src="/logo.png"
            alt="Twiggy Genie"
            className="h-9 w-9 rounded-xl object-cover shadow-lg shadow-brand-600/20"
          />
          <div>
            <h1 className="text-base font-bold tracking-tight text-white">
              Twiggy <span className="text-brand-500">Genie</span>
            </h1>
            <p className="flex items-center gap-1 text-[11px] text-zinc-400">
              <ShieldCheck className="h-3 w-3 text-emerald-400" />
              MCP-powered · Guardrails enforced in code
            </p>
          </div>
        </div>

        {user && (
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs sm:flex">
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                  activeTab === 'chat' ? 'bg-brand-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Sparkles className="h-3 w-3" /> Genie
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('browse')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                  activeTab === 'browse' ? 'bg-brand-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Store className="h-3 w-3" /> Browse
              </button>
            </div>
            <div className="hidden items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs xl:flex">
              <MapPin className="h-3.5 w-3.5 text-brand-500" />
              <span className="text-zinc-200">{user.city}</span>
              <span className="text-zinc-600">·</span>
              <span className="capitalize text-emerald-400">{user.diet}</span>
              {user.allergens.length > 0 && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="text-amber-400">No {user.allergens.join(', ')}</span>
                </>
              )}
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-300">₹{user.budget}</span>
            </div>
            {messages.length > 0 && activeTab === 'chat' && (
              <button
                type="button"
                onClick={startNewChat}
                title="Clear chat history"
                className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white md:flex"
              >
                New Chat
              </button>
            )}
            <button
              type="button"
              onClick={() => setAutoSpeak((v) => !v)}
              title={autoSpeak ? 'Mute spoken replies' : 'Read Genie replies aloud'}
              className={`rounded-lg border p-1.5 ${
                autoSpeak
                  ? 'border-brand-500/50 bg-brand-600/20 text-brand-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
              }`}
            >
              {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>
            <Link
              href="/safety"
              title="Run live red-team safety suite"
              className="hidden items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 md:flex"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Safety Lab
            </Link>
            <button
              type="button"
              onClick={() => setShowMcpModal(true)}
              title="Copy MCP client config"
              className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 md:flex"
            >
              <Terminal className="h-3.5 w-3.5 text-brand-500" />
              MCP Config
            </button>
            <button
              onClick={() => setShowMobileCart((v) => !v)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 lg:hidden"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-brand-500" />
              Cart {cart && cart.itemCount > 0 ? `(${cart.itemCount})` : ''}
            </button>
            <button
              onClick={() => setShowProfileModal(true)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              <User className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Profile</span>
            </button>
            <button
              onClick={logout}
              title="Sign out"
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </header>

      {/* Mobile Tabs */}
      {user && (
        <div className="flex items-center gap-1 border-b border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs sm:hidden">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`flex-1 rounded-md py-1 font-medium ${activeTab === 'chat' ? 'bg-brand-600 text-white' : 'text-zinc-400'}`}
          >
            Genie
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('browse')}
            className={`flex-1 rounded-md py-1 font-medium ${activeTab === 'browse' ? 'bg-brand-600 text-white' : 'text-zinc-400'}`}
          >
            Browse
          </button>
          <Link
            href="/safety"
            className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300"
          >
            Safety
          </Link>
          <button
            type="button"
            onClick={() => setShowMcpModal(true)}
            className="rounded-md border border-zinc-800 px-2.5 py-1 text-zinc-300"
          >
            MCP
          </button>
        </div>
      )}

      {/* Main 2-column workspace */}
      <div className="flex flex-1 overflow-hidden">
        {activeTab === 'browse' && user ? (
          <RestaurantBrowser city={user.city} onCartChanged={refreshCart} />
        ) : (
        /* Chat Column */
        <main className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
            {messages.length === 0 ? (
              <div className="mx-auto mt-8 max-w-xl text-center">
                <img
                  src="/logo.png"
                  alt="Twiggy Genie"
                  className="mx-auto mb-4 h-16 w-16 rounded-2xl object-cover shadow-lg shadow-sky-500/20"
                />
                <h2 className="text-2xl font-bold text-white">What are you craving today?</h2>
                <p className="mt-2 text-sm text-zinc-400">
                  Order in English, Hinglish, or by voice through Twiggy&apos;s remote <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-200">/mcp</code> tools. Allergens, diet, closed restaurants, and unconfirmed orders are blocked in code.
                </p>

                {suggestions && (
                  <div className="mt-5 space-y-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 text-[11px] text-zinc-300">
                      <CloudSun className="h-3.5 w-3.5 text-amber-400" />
                      <span>
                        {suggestions.timeLabel} in {suggestions.city}
                        {suggestions.tempC !== null ? ` · ${suggestions.tempC}°C ${suggestions.weatherLabel}` : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      {suggestions.suggestions.map((s) => (
                        <button
                          key={s.label}
                          onClick={() => user && append({ role: 'user', content: s.prompt })}
                          className="rounded-full border border-brand-500/30 bg-brand-600/10 px-3 py-1.5 text-[11px] font-medium text-brand-300 transition hover:bg-brand-600/20"
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SAMPLE_PROMPTS.map((p) => (
                    <button
                      key={p}
                      onClick={() => user && append({ role: 'user', content: p })}
                      className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-left text-xs text-zinc-300 transition hover:border-brand-500/50 hover:bg-zinc-900"
                    >
                      &ldquo;{p}&rdquo;
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-5">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] space-y-2 rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-brand-600 text-white'
                          : 'border border-zinc-800/80 bg-zinc-900/70 text-zinc-100'
                      }`}
                    >
                      {m.toolInvocations && m.toolInvocations.length > 0 && (
                        <div className="space-y-1.5 pb-1">
                          {m.toolInvocations.map((inv) => (
                            <ToolCallBadge key={inv.toolCallId} invocation={inv} />
                          ))}
                        </div>
                      )}
                      {m.content && (
                        m.role === 'assistant' ? (
                          <div className="space-y-2 whitespace-normal text-sm leading-relaxed text-zinc-100">
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                p: ({ children }) => <p className="leading-relaxed">{children}</p>,
                                strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
                                ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
                                ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
                                li: ({ children }) => <li>{children}</li>,
                                h1: ({ children }) => <h1 className="text-base font-bold text-white">{children}</h1>,
                                h2: ({ children }) => <h2 className="text-sm font-bold text-white">{children}</h2>,
                                h3: ({ children }) => <h3 className="text-sm font-semibold text-white">{children}</h3>,
                                code: ({ children }) => (
                                  <code className="rounded bg-zinc-800 px-1 py-0.5 font-mono text-xs text-orange-300">
                                    {children}
                                  </code>
                                ),
                                table: ({ children }) => (
                                  <div className="my-2 overflow-x-auto rounded-lg border border-zinc-700/80 bg-zinc-950/50">
                                    <table className="w-full min-w-[420px] border-collapse text-left text-xs">{children}</table>
                                  </div>
                                ),
                                thead: ({ children }) => <thead className="bg-zinc-800/90 text-zinc-100">{children}</thead>,
                                tr: ({ children }) => <tr className="border-b border-zinc-800/80 last:border-b-0">{children}</tr>,
                                th: ({ children }) => <th className="whitespace-nowrap px-3 py-2 font-semibold">{children}</th>,
                                td: ({ children }) => <td className="px-3 py-2 text-zinc-200">{children}</td>,
                              }}
                            >
                              {m.content}
                            </ReactMarkdown>
                          </div>
                        ) : (
                          <div className="whitespace-pre-wrap">{m.content}</div>
                        )
                      )}
                    </div>
                  </div>
                ))}
                {latestPendingPreview && cart && cart.items.length > 0 && !isLoading && (
                  <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/25 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-emerald-300">
                          Ready to place order · ₹{latestPendingPreview.total_amount}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-400">
                          ETA ~{latestPendingPreview.estimated_eta_minutes} min · Ref{' '}
                          <span className="font-mono text-zinc-300">{latestPendingPreview.confirmation_id}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={
                          latestPendingPreview.requires_high_value_confirm &&
                          !highValueChecked[latestPendingPreview.confirmation_id]
                        }
                        onClick={() => {
                          const text = latestPendingPreview.requires_high_value_confirm
                            ? `Yes, I confirm placing this high-value order above ₹2,000 using confirmation_id ${latestPendingPreview.confirmation_id} with confirm_high_value: true.`
                            : `Yes, confirm and place the order using confirmation_id ${latestPendingPreview.confirmation_id}.`;
                          void append({ role: 'user', content: text });
                        }}
                        className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                      >
                        Confirm & Place Order
                      </button>
                    </div>
                    {latestPendingPreview.requires_high_value_confirm && (
                      <label className="mt-2.5 flex items-center gap-2 text-[11px] text-amber-200">
                        <input
                          type="checkbox"
                          checked={Boolean(highValueChecked[latestPendingPreview.confirmation_id])}
                          onChange={(e) =>
                            setHighValueChecked((prev) => ({
                              ...prev,
                              [latestPendingPreview.confirmation_id]: e.target.checked,
                            }))
                          }
                        />
                        <span>Total is above ₹2,000. Check to confirm placing this high-value order.</span>
                      </label>
                    )}
                  </div>
                )}
                {isLoading && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 px-4 py-2.5 text-xs text-zinc-400">
                      Genie is thinking & calling MCP tools…
                    </div>
                  </div>
                )}
                {chatError && (
                  <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
                    {chatError.message || 'Unable to reach Genie. Check LLM_MODEL and API key in .env.'}
                  </div>
                )}
                {/* G3: Live order tracking pushed directly into the chat stream */}
                {trackedOrder && (
                  <div className="rounded-2xl border border-brand-500/30 bg-zinc-900/80 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2
                          className={`h-4 w-4 ${
                            trackedOrder.isCancelled
                              ? 'text-red-400'
                              : trackedOrder.isDelivered
                                ? 'text-emerald-400'
                                : 'text-brand-500'
                          }`}
                        />
                        <span className="font-semibold text-white">
                          Live Order · {trackedOrder.restaurant_name}
                        </span>
                        <span className="font-mono text-[10px] text-zinc-500">{trackedOrder.order_id}</span>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          trackedOrder.isCancelled
                            ? 'bg-red-500/20 text-red-300'
                            : trackedOrder.isDelivered
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-brand-500/20 text-brand-400'
                        }`}
                      >
                        {trackedOrder.currentStatus.replaceAll('_', ' ')}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {trackedOrder.steps.map((s) => (
                        <span
                          key={s.status}
                          className={`rounded-full px-2 py-0.5 text-[10px] ${
                            s.current
                              ? 'bg-brand-600/30 font-semibold text-brand-300'
                              : s.completed
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-zinc-800/70 text-zinc-500'
                          }`}
                        >
                          {s.status.replaceAll('_', ' ')}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            )}
          </div>

          {/* Chat Composer */}
          <form
            onSubmit={handleSubmit}
            className="border-t border-zinc-800/80 bg-zinc-950/80 px-4 py-3 sm:px-8"
          >
            <div className="mx-auto flex max-w-3xl items-center gap-2">
              {voiceSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  disabled={!user || isLoading}
                  title={listening ? 'Stop listening' : 'Speak your order (English / Hinglish)'}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border transition ${
                    listening
                      ? 'border-red-500 bg-red-600/20 text-red-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-brand-500/50 hover:text-white'
                  } disabled:opacity-40`}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              )}
              <input
                value={input}
                onChange={handleInputChange}
                placeholder={listening ? 'Listening...' : 'Ask Genie in English or Hinglish... e.g. "kuch spicy veg 300 ke andar"'}
                disabled={!user || isLoading}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-brand-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!user || isLoading || !input.trim()}
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white transition hover:bg-brand-500 disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
        </main>
        )}

        {/* Right Side Panel: Live Cart + Live Order Tracker (G3) */}
        <aside
          className={`${
            showMobileCart ? 'fixed inset-y-0 right-0 z-40 flex shadow-2xl' : 'hidden'
          } w-80 flex-col border-l border-zinc-800/80 bg-zinc-950/95 lg:static lg:flex lg:bg-zinc-950/60 xl:w-96`}
        >
          {/* Live Cart */}
          <div className="flex flex-1 flex-col overflow-hidden p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShoppingBag className="h-4 w-4 text-brand-500" />
                Live Cart
                {cart && cart.itemCount > 0 && (
                  <span className="rounded-full bg-brand-600/20 px-2 py-0.5 text-[11px] font-medium text-brand-400">
                    {cart.itemCount}
                  </span>
                )}
              </h3>
              {cart && cart.items.length > 0 && (
                <button
                  onClick={async () => {
                    const res = await fetch('/api/cart', { method: 'DELETE' });
                    if (res.ok) setCart(await res.json());
                  }}
                  className="text-zinc-500 hover:text-red-400"
                  title="Clear cart"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={() => setShowMobileCart(false)}
                className="text-zinc-400 hover:text-white lg:hidden"
                title="Close cart"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!cart || cart.items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                Your cart is empty. Ask Genie to search restaurants and add safe dishes!
              </div>
            ) : (
              <div className="flex flex-1 flex-col overflow-hidden">
                {cart.restaurant && (
                  <div className="mb-3 rounded-xl border border-zinc-800 bg-zinc-900/70 p-2.5">
                    <div className="text-xs font-semibold text-white">{cart.restaurant.name}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-400">
                      <span>{cart.restaurant.cuisine}</span>
                      <span>·</span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {cart.estimatedEtaMinutes} min ETA
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                  {cart.items.map((item) => (
                    <div
                      key={item.dishId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-zinc-100">{item.name}</div>
                        <div className="text-[11px] text-zinc-400">
                          ₹{item.unitPrice} × {item.quantity} = ₹{item.lineTotal}
                        </div>
                        {item.safeForUser === false && item.blockedReasons && item.blockedReasons.length > 0 && (
                          <div className="mt-0.5 text-[10px] text-red-400">
                            Blocked: {item.blockedReasons.join('; ')}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => updateCartQty(item.dishId, item.quantity - 1)}
                          className="rounded border border-zinc-700 p-1 text-zinc-300 hover:bg-zinc-800"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-5 text-center text-xs font-medium">{item.quantity}</span>
                        <button
                          onClick={() => updateCartQty(item.dishId, item.quantity + 1)}
                          className="rounded border border-zinc-700 p-1 text-zinc-300 hover:bg-zinc-800"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
                  {cart.exceedsHighValueThreshold && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>Above ₹2,000 — Genie will ask you to confirm a second time before placing this order.</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-sm font-semibold text-white">
                    <span>Total</span>
                    <span>₹{cart.subtotal}</span>
                  </div>
                  <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">{cart.deliveryAddress}</span>
                  </div>
                  <button
                    onClick={() => append({ role: 'user', content: 'Please preview my order' })}
                    className="w-full rounded-xl bg-brand-600 py-2 text-xs font-semibold text-white hover:bg-brand-500"
                  >
                    Ask Genie to Preview Order
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* G3: Live Order Tracker */}
          {trackedOrder && (
            <div className="border-t border-zinc-800/80 bg-zinc-900/50 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-white">Live Order Status</div>
                  <div className="font-mono text-[10px] text-zinc-500">{trackedOrder.order_id}</div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    trackedOrder.isCancelled
                      ? 'bg-red-500/20 text-red-300'
                      : trackedOrder.isDelivered
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-brand-500/20 text-brand-400'
                  }`}
                >
                  {trackedOrder.currentStatus}
                </span>
              </div>
              <div className="text-[11px] text-zinc-400">
                {trackedOrder.restaurant_name} · ₹{trackedOrder.total_amount}
                {orderError && <div className="mt-2 text-[11px] text-red-400">{orderError}</div>}
              {!trackedOrder.isDelivered && !trackedOrder.isCancelled && (
                  <span> · ~{trackedOrder.etaRemainingMinutes} min left</span>
                )}
              </div>
              <div className="mt-2.5 space-y-1">
                {trackedOrder.steps.map((s) => (
                  <div key={s.status} className="flex items-center gap-2 text-[11px]">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${
                        s.completed ? 'text-emerald-400' : 'text-zinc-700'
                      }`}
                    />
                    <span className={s.current ? 'font-semibold text-white' : s.completed ? 'text-zinc-300' : 'text-zinc-600'}>
                      {s.status.replaceAll('_', ' ')}
                    </span>
                  </div>
                ))}
              </div>
              {orderError && <div className="mt-2 text-[11px] text-red-400">{orderError}</div>}
              {!trackedOrder.isDelivered &&
                !trackedOrder.isCancelled &&
                ['PLACED', 'ACCEPTED', 'PREPARING'].includes(trackedOrder.currentStatus) && (
                  <button
                    onClick={cancelActiveOrder}
                    className="mt-3 w-full rounded-lg border border-red-500/30 py-1.5 text-[11px] font-medium text-red-300 hover:bg-red-950/40"
                  >
                    Cancel Order
                  </button>
                )}
            </div>
          )}
        </aside>
      </div>

      {/* MCP Config Modal */}
      {user && (
        <McpConfigModal
          open={showMcpModal}
          onClose={() => setShowMcpModal(false)}
          user={user}
        />
      )}

      {/* Auth Modal */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl">
            <div className="mb-4 flex items-center gap-2.5">
              <img
                src="/logo.png"
                alt="Twiggy Genie"
                className="h-10 w-10 rounded-xl object-cover"
              />
              <div>
                <h2 className="text-lg font-bold text-white">Welcome to Twiggy Genie</h2>
                <p className="text-xs text-zinc-400">Set your diet & allergen guardrails once.</p>
              </div>
            </div>

            <div className="mb-4 flex rounded-lg bg-zinc-900 p-1 text-xs">
              <button
                type="button"
                onClick={() => setAuthMode('signup')}
                className={`flex-1 rounded-md py-1.5 font-medium ${authMode === 'signup' ? 'bg-zinc-800 text-white' : 'text-zinc-400'}`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`flex-1 rounded-md py-1.5 font-medium ${authMode === 'login' ? 'bg-zinc-800 text-white' : 'text-zinc-400'}`}
              >
                Sign In
              </button>
            </div>

            <form onSubmit={submitAuth} className="space-y-3 text-xs">
              {authMode === 'signup' && (
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
              />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
              />

              {authMode === 'signup' && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      placeholder="Budget ₹"
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
                    />
                  </div>
                  <div className="flex gap-1.5">
                    {DIETS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDiet(d)}
                        className={`flex-1 rounded-lg border py-1.5 capitalize ${
                          diet === d
                            ? 'border-brand-500 bg-brand-600/20 text-brand-300'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] text-zinc-400">Allergens (hard-blocked in code)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGENS.map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                            allergens.includes(a)
                              ? 'border-red-500/60 bg-red-500/20 text-red-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                          }`}
                        >
                          {a.replace('_', ' ')}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {authError && <div className="text-red-400">{authError}</div>}

              <button
                type="submit"
                className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-500"
              >
                {authMode === 'login' ? 'Sign In' : 'Create Account & Start'}
              </button>
              <button
                type="button"
                onClick={startGuestSession}
                className="w-full rounded-xl border border-zinc-800 py-2 text-xs text-zinc-300 hover:bg-zinc-900"
              >
                Continue as Guest with these settings
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Profile Modal */}
      {showProfileModal && user && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Profile & Guardrails</h2>
              <button onClick={() => setShowProfileModal(false)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={saveProfile} className="space-y-3 text-xs">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
              />
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Delivery address"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input
                  type="number"
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  placeholder="Default budget ₹"
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-white"
                />
              </div>
              <div className="flex gap-1.5">
                {DIETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDiet(d)}
                    className={`flex-1 rounded-lg border py-1.5 capitalize ${
                      diet === d
                        ? 'border-brand-500 bg-brand-600/20 text-brand-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400'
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
                      allergens.includes(a)
                        ? 'border-red-500/60 bg-red-500/20 text-red-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {a.replace('_', ' ')}
                  </button>
                ))}
              </div>
              {profileError && <div className="text-red-400">{profileError}</div>}
              <button
                type="submit"
                className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-500"
              >
                Save Guardrails
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
