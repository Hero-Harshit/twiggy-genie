'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy, Terminal, X } from 'lucide-react';

interface McpConfigModalProps {
  open: boolean;
  onClose: () => void;
  user: {
    city: string;
    diet: string;
    allergens: string[];
    budget: number;
  };
}

export function McpConfigModal({ open, onClose, user }: McpConfigModalProps) {
  const [origin, setOrigin] = useState('http://localhost:3000');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  if (!open) return null;

  const mcpUrl = `${origin}/mcp`;
  const curlSnippet = `curl -X POST ${origin}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    budget: user.budget,
  })}'`;

  const clientJson = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          transport: 'streamable-http',
          headers: {
            Authorization: 'Bearer <YOUR_TOKEN_FROM_EVAL_API>',
          },
        },
      },
    },
    null,
    2,
  );

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-brand-500" />
            <h2 className="text-base font-bold text-white">Connect Any MCP Client</h2>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-xs">
          <div>
            <div className="mb-1 flex items-center justify-between text-zinc-400">
              <span>1. Streamable HTTP MCP endpoint</span>
              <button
                type="button"
                onClick={() => copy('url', mcpUrl)}
                className="flex items-center gap-1 text-brand-400 hover:text-brand-300"
              >
                {copiedKey === 'url' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedKey === 'url' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-zinc-100">
              {mcpUrl}
            </pre>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-zinc-400">
              <span>2. Mint a fresh test Bearer token</span>
              <button
                type="button"
                onClick={() => copy('curl', curlSnippet)}
                className="flex items-center gap-1 text-brand-400 hover:text-brand-300"
              >
                {copiedKey === 'curl' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedKey === 'curl' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-[11px] text-zinc-200">
              {curlSnippet}
            </pre>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-zinc-400">
              <span>3. Claude Desktop / Cursor / MCP Inspector config</span>
              <button
                type="button"
                onClick={() => copy('json', clientJson)}
                className="flex items-center gap-1 text-brand-400 hover:text-brand-300"
              >
                {copiedKey === 'json' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedKey === 'json' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-[11px] text-zinc-200">
              {clientJson}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
