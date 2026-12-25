import { handleMcpHttpRequest } from '@twiggy/mcp';
import { getService } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleMcpHttpRequest(req, getService());
}

export async function GET(req: Request) {
  return handleMcpHttpRequest(req, getService());
}

export async function DELETE(req: Request) {
  return handleMcpHttpRequest(req, getService());
}

export async function OPTIONS(req: Request) {
  return handleMcpHttpRequest(req, getService());
}
