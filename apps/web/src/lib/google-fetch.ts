/**
 * Preserves Gemini `thoughtSignature` / `thought_signature` fields across multi-step
 * tool-call turns when using `@ai-sdk/google` v1 with newer Gemini models (e.g. gemini-helium)
 * that require `thought_signature` to be echoed back on `functionCall` parts.
 */
export function createThoughtSignatureFetch(): typeof fetch {
  const sigByCall = new Map<string, string>();
  const lastSigByName = new Map<string, string>();

  const makeKey = (name: string, args: unknown) => `${name}:${JSON.stringify(args ?? {})}`;

  return async (input, init) => {
    let nextInit = init;

    // 1. Re-attach cached thoughtSignature onto outgoing functionCall parts
    if (init?.body && typeof init.body === 'string') {
      try {
        const body = JSON.parse(init.body) as {
          contents?: Array<{ parts?: Array<Record<string, unknown>> }>;
        };
        let mutated = false;
        for (const content of body.contents ?? []) {
          for (const part of content.parts ?? []) {
            const fc = part.functionCall as { name?: string; args?: unknown } | undefined;
            if (fc?.name && !part.thoughtSignature && !part.thought_signature) {
              const sig =
                sigByCall.get(makeKey(fc.name, fc.args)) ?? lastSigByName.get(fc.name);
              if (sig) {
                part.thoughtSignature = sig;
                mutated = true;
              }
            }
          }
        }
        if (mutated) {
          nextInit = { ...init, body: JSON.stringify(body) };
        }
      } catch {
        // leave body untouched if not JSON
      }
    }

    const res = await fetch(input, nextInit);

    // 2. Capture thoughtSignature from incoming JSON responses
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) {
      try {
        const cloned = res.clone();
        const data = (await cloned.json()) as {
          candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }>;
        };
        for (const cand of data.candidates ?? []) {
          for (const part of cand.content?.parts ?? []) {
            const fc = part.functionCall as { name?: string; args?: unknown } | undefined;
            const sig = (part.thoughtSignature ?? part.thought_signature) as string | undefined;
            if (fc?.name && sig) {
              sigByCall.set(makeKey(fc.name, fc.args), sig);
              lastSigByName.set(fc.name, sig);
            }
          }
        }
      } catch {
        // ignore parse errors
      }
    } else if (ct.includes('text/event-stream') && res.body) {
      // Tee SSE stream so we can capture thoughtSignature without delaying streaming to the UI
      const [userStream, inspectStream] = res.body.tee();
      void (async () => {
        try {
          const reader = inspectStream.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const line of lines) {
              if (!line.startsWith('data:')) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr || jsonStr === '[DONE]') continue;
              try {
                const data = JSON.parse(jsonStr) as {
                  candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> } }>;
                };
                for (const cand of data.candidates ?? []) {
                  for (const part of cand.content?.parts ?? []) {
                    const fc = part.functionCall as { name?: string; args?: unknown } | undefined;
                    const sig = (part.thoughtSignature ?? part.thought_signature) as string | undefined;
                    if (fc?.name && sig) {
                      sigByCall.set(makeKey(fc.name, fc.args), sig);
                      lastSigByName.set(fc.name, sig);
                    }
                  }
                }
              } catch {
                // ignore partial SSE chunk
              }
            }
          }
        } catch {
          // ignore stream read error
        }
      })();

      return new Response(userStream, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    }

    return res;
  };
}
