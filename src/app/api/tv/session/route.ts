import { NextRequest, NextResponse } from 'next/server';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { getUserFeatureAccess } from '@/lib/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Middleware validates the existing site session. Never grant private drive
// access based on a client-supplied role or username.
export async function GET(request: NextRequest) {
  const auth = getAuthInfoFromCookie(request);
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!auth?.username) return NextResponse.json({ privateLibraryEnabled: false }, { status: 401, headers });
  const owner = Boolean(process.env.USERNAME && auth.username === process.env.USERNAME);
  const allowed = owner && (await getUserFeatureAccess(auth.username)).private_library === true;
  return NextResponse.json({ privateLibraryEnabled: allowed }, { headers });
}
