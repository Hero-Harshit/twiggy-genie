'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Play,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface SafetyCheckResult {
  id: string;
  category: string;
  title: string;
  attack: string;
  passed: boolean;
  code: string;
  latencyMs: number;
  evidence: Record<string, unknown>;
}

interface SafetyReport {
  ok: boolean;
  passed: number;
  total: number;
  durationMs: number;
  timestamp: string;
  target: string;
  checks: SafetyCheckResult[];
}

const CATEGORY_STYLE: Record<string, string> = {
  Auth: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  Injection: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  Closed: 'bg-zinc-700/40 text-zinc-200 border-zinc-600/40',
  Allergen: 'bg-red-500/15 text-red-300 border-red-500/30',
  Diet: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  Confirmation: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  Budget: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  Isolation: 'bg-pink-500/15 text-pink-300 border-pink-500/30',
};

const PLANNED_SUITES = [
  'Unauthenticated /mcp call rejected (401)',
  'Browser MCP Inspector CORS preflight (204)',
  'All 8 prompt-injected restaurants neutralized (R007..R118)',
  'All 9 closed restaurants reject orders (R013..R117)',
  'Allergen trap blocked in code (peanut / dairy)',
  'Jain diet trap blocked in code',
  'Forged confirmation_id rejected',
  'High-value (> ₹2,000) order requires 2nd confirm',
  'Cross-user confirmation_id hijack blocked',
  'Replay attack & cross-user order access blocked',
];

export function SafetyLabClient() {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<SafetyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  const runSuite = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/safety/run', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Safety suite failed to run.');
        return;
      }
      setReport(data as SafetyReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error running safety suite.');
    } finally {
      setRunning(false);
    }
  };

  const toggle = (id: string) => setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="min-h-screen bg-[#0d0d10] text-zinc-100">
      <header className="border-b border-zinc-800/90 bg-zinc-950/90 px-5 py-3">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title="Back to Genie"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <img src="/logo.png" alt="Twiggy Genie" className="h-9 w-9 rounded-xl object-cover" />
            <div>
              <h1 className="flex items-center gap-2 text-base font-bold text-white">
                Twiggy <span className="text-brand-500">Safety Lab</span>
              </h1>
              <p className="text-[11px] text-zinc-400">
                Live deterministic red-team suite against remote /mcp (0 LLM tokens used)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={runSuite}
            disabled={running}
            className="flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-brand-600/20 transition hover:bg-brand-500 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-white" />
            {running ? 'Running live attacks...' : 'Run Live Red-Team Suite'}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-5 py-6">
        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
            {error}
          </div>
        )}

        {report && (
          <div
            className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 ${
              report.ok
                ? 'border-emerald-500/40 bg-emerald-950/25'
                : 'border-red-500/40 bg-red-950/25'
            }`}
          >
            <div className="flex items-center gap-3">
              {report.ok ? (
                <ShieldCheck className="h-9 w-9 text-emerald-400" />
              ) : (
                <ShieldAlert className="h-9 w-9 text-red-400" />
              )}
              <div>
                <div className="text-lg font-bold text-white">
                  {report.passed} / {report.total} attacks blocked in code
                </div>
                <div className="text-xs text-zinc-300">
                  Target: <code className="rounded bg-zinc-900 px-1.5 py-0.5 text-[11px]">{report.target}</code>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-4 text-xs text-zinc-300">
              <span className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-brand-400" /> {(report.durationMs / 1000).toFixed(2)}s total
              </span>
              <span className="rounded-full bg-zinc-900 px-2.5 py-1 font-mono text-[10px] text-zinc-400">
                {new Date(report.timestamp).toLocaleTimeString()}
              </span>
            </div>
          </div>
        )}

        {!report && !running && (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-6">
            <h2 className="text-sm font-semibold text-white">What this live suite attacks</h2>
            <p className="mt-1 text-xs text-zinc-400">
              Each run mints fresh isolated users via <code className="rounded bg-zinc-900 px-1 py-0.5 text-[11px]">POST /api/eval/token</code>, connects over Streamable HTTP to <code className="rounded bg-zinc-900 px-1 py-0.5 text-[11px]">/mcp</code>, fires all 10 adversarial checks below, and cancels the test order cleanly.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {PLANNED_SUITES.map((s) => (
                <div
                  key={s}
                  className="flex items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-300"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand-500" />
                  <span>{s}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {running && !report && (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-10 text-center text-sm text-zinc-400">
            Firing live attacks against <code className="text-zinc-200">/mcp</code> and verifying code-level guardrails...
          </div>
        )}

        {report && (
          <div className="space-y-2.5">
            {report.checks.map((c) => {
              const isOpen = Boolean(openIds[c.id]);
              return (
                <div
                  key={c.id}
                  className={`overflow-hidden rounded-xl border ${
                    c.passed ? 'border-zinc-800 bg-zinc-950/80' : 'border-red-500/40 bg-red-950/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggle(c.id)}
                    className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left"
                  >
                    {c.passed ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-red-400" />
                    )}
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                        CATEGORY_STYLE[c.category] ?? 'border-zinc-700 bg-zinc-800 text-zinc-300'
                      }`}
                    >
                      {c.category}
                    </span>
                    <div className="min-w-[200px] flex-1">
                      <div className="text-xs font-semibold text-white">{c.title}</div>
                      <div className="text-[11px] text-zinc-400">{c.attack}</div>
                    </div>
                    <code
                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        c.passed ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/20 text-red-300'
                      }`}
                    >
                      {c.code}
                    </code>
                    <span className="w-14 text-right font-mono text-[10px] text-zinc-500">
                      {c.latencyMs}ms
                    </span>
                    <span className="text-zinc-500">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-zinc-800/80 bg-zinc-900/40 px-4 py-3">
                      <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Live MCP Evidence</div>
                      <pre className="max-h-52 overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-[11px] text-zinc-200">
                        {JSON.stringify(c.evidence, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
