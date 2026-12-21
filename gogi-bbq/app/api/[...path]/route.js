import { handle } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const make = (method) => async (req, ctx) => {
  const { path } = await ctx.params;
  return handle(method, req, path);
};
export const GET = make('GET');
export const POST = make('POST');
export const PUT = make('PUT');
export const PATCH = make('PATCH');
export const DELETE = make('DELETE');
