import { env } from '@/env.mjs';
import { auth } from '@/utils/auth';
import { getSafeRedirectPath } from '@/utils/auth-callback';
import { db } from '@db/server';
import { type NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const LOCAL_EMAIL = 'dev@trycomp.ai';
const LOCAL_NAME = 'Local Dev User';
const LOCAL_PASSWORD = 'LocalDev123456!';

type BetterAuthJson = {
  user?: { id?: string; email?: string; name?: string };
  session?: { id?: string; token?: string; userId?: string };
};

type LocalOrg = {
  id: string;
  hasAccess: boolean;
  onboardingCompleted: boolean;
};

type AuthResponseLike = {
  ok: boolean;
  json: () => Promise<BetterAuthJson>;
  headers: Headers & { getSetCookie?: () => string[] };
};

function isAuthResponseLike(value: unknown): value is AuthResponseLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ok' in value &&
    'json' in value &&
    typeof (value as { json?: unknown }).json === 'function'
  );
}

async function readAuthJson(value: unknown): Promise<BetterAuthJson> {
  if (isAuthResponseLike(value)) {
    return (await value.json()) as BetterAuthJson;
  }

  return value as BetterAuthJson;
}

function authResponseOk(value: unknown): boolean {
  if (!isAuthResponseLike(value)) {
    return true;
  }

  return value.ok;
}

function copyAuthCookies(from: unknown, to: NextResponse) {
  if (!isAuthResponseLike(from)) {
    return;
  }

  const cookies = from.headers.getSetCookie?.() ?? [];
  for (const cookie of cookies) {
    to.headers.append('Set-Cookie', cookie);
  }
  if (cookies.length > 0) {
    return;
  }

  const fallbackCookie = from.headers.get?.('set-cookie');
  if (fallbackCookie) {
    to.headers.append('Set-Cookie', fallbackCookie);
  }
}

function cookieHeaderFromAuthResponse(from: unknown): string | undefined {
  if (!isAuthResponseLike(from)) {
    return undefined;
  }

  const cookies = from.headers.getSetCookie?.() ?? [];
  if (cookies.length > 0) {
    return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
  }

  return from.headers.get?.('set-cookie')?.split(';')[0];
}

function redirectTarget(request: NextRequest): string {
  const { searchParams } = request.nextUrl;
  const inviteCode = searchParams.get('inviteCode');
  if (inviteCode) {
    return `/invite/${inviteCode}`;
  }

  return getSafeRedirectPath(searchParams.get('redirectTo')) ?? '/';
}

function isAllowedBypassHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '[::1]' ||
    normalized.endsWith('.ts.net')
  );
}

function requestUsesAllowedBypassHost(request: NextRequest): boolean {
  const headerHost = request.headers.get('host')?.split(':')[0];
  return [request.nextUrl.hostname, headerHost].some(
    (hostname): hostname is string => !!hostname && isAllowedBypassHost(hostname),
  );
}

async function ensureLocalUser(request: NextRequest) {
  const existingUser = await db.user.findUnique({
    where: { email: LOCAL_EMAIL },
  });

  if (existingUser) {
    return existingUser;
  }

  const signUpResponse = await auth.api.signUpEmail({
    body: {
      email: LOCAL_EMAIL,
      password: LOCAL_PASSWORD,
      name: LOCAL_NAME,
    },
    headers: request.headers,
    asResponse: true,
  });

  if (!authResponseOk(signUpResponse)) {
    throw new Error('Local auth sign-up failed');
  }

  const signUpData = await readAuthJson(signUpResponse);
  const userId = signUpData.user?.id;
  if (!userId) {
    throw new Error('Local auth sign-up did not return a user');
  }

  await db.user.update({
    where: { email: LOCAL_EMAIL },
    data: { emailVerified: true },
  });

  return { id: userId, email: LOCAL_EMAIL };
}

async function ensureLocalOrg(userId: string): Promise<LocalOrg> {
  const existingOrg = await db.organization.findFirst({
    where: {
      members: {
        some: {
          userId,
          deactivated: false,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (existingOrg) {
    if (!existingOrg.hasAccess || !existingOrg.onboardingCompleted) {
      await db.organization.update({
        where: { id: existingOrg.id },
        data: {
          hasAccess: true,
          onboardingCompleted: true,
        },
      });

      return {
        id: existingOrg.id,
        hasAccess: true,
        onboardingCompleted: true,
      };
    }

    return {
      id: existingOrg.id,
      hasAccess: existingOrg.hasAccess,
      onboardingCompleted: existingOrg.onboardingCompleted,
    };
  }

  return db.organization.create({
    data: {
      name: 'Local Dev Org',
      hasAccess: true,
      onboardingCompleted: true,
      members: {
        create: {
          userId,
          role: 'owner',
          department: 'it',
          isActive: true,
          deactivated: false,
          fleetDmLabelId: 0,
        },
      },
    },
  });
}

async function setActiveOrganization(
  request: NextRequest,
  signInResponse: unknown,
  organizationId: string,
) {
  const authCookies = cookieHeaderFromAuthResponse(signInResponse);
  const authHeaders = new Headers(request.headers);
  if (authCookies) {
    authHeaders.set('cookie', authCookies);
  }

  await auth.api.setActiveOrganization({
    headers: authHeaders,
    body: { organizationId },
  });
}

export async function GET(request: NextRequest) {
  if (env.LOCAL_AUTH_BYPASS !== 'true') {
    return NextResponse.json(
      { error: 'Local auth bypass not enabled' },
      { status: 404 },
    );
  }

  if (!requestUsesAllowedBypassHost(request)) {
    return NextResponse.json(
      { error: 'Local auth bypass host not allowed' },
      { status: 403 },
    );
  }

  try {
    const user = await ensureLocalUser(request);
    const signInResponse = await auth.api.signInEmail({
      body: {
        email: LOCAL_EMAIL,
        password: LOCAL_PASSWORD,
      },
      headers: request.headers,
      asResponse: true,
    });

    if (!authResponseOk(signInResponse)) {
      throw new Error('Local auth sign-in failed');
    }

    const signInData = await readAuthJson(signInResponse);
    const userId = signInData.user?.id ?? user.id;
    if (!userId) {
      throw new Error('Local auth sign-in did not return a user');
    }

    const org = await ensureLocalOrg(userId);
    try {
      await setActiveOrganization(request, signInResponse, org.id);
    } catch (error) {
      console.error('[LOCAL-LOGIN] Failed to set active organization:', error);
    }

    const response = NextResponse.redirect(new URL(redirectTarget(request), request.url));
    copyAuthCookies(signInResponse, response);
    return response;
  } catch (error) {
    console.error('[LOCAL-LOGIN] Failed to create local session:', error);
    return NextResponse.json(
      { error: 'Failed to create local session' },
      { status: 500 },
    );
  }
}
