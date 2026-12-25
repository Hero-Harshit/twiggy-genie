import { handleRouteError, requireAuthenticatedUser } from '@/lib/auth';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * G3: Live order tracking pushed over SSE.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  let user;
  try {
    user = await requireAuthenticatedUser(req);
  } catch (err) {
    return handleRouteError(err);
  }

  const { id } = await context.params;
  const service = getService();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      let closed = false;
      req.signal.addEventListener('abort', () => {
        closed = true;
      });

      const pollOnce = async () => {
        try {
          const snapshot = await service.trackOrder(user, id);
          send('status', snapshot);
          return snapshot.isDelivered || snapshot.isCancelled;
        } catch (err) {
          send('error', { message: err instanceof Error ? err.message : 'Unable to track order.' });
          return true;
        }
      };

      const done = await pollOnce();
      if (done || closed) {
        controller.close();
        return;
      }

      const maxTicks = 18;
      for (let i = 0; i < maxTicks && !closed; i++) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (closed) break;
        const finished = await pollOnce();
        if (finished) break;
      }

      if (!closed) {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
