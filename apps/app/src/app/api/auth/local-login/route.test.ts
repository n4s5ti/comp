import { vi } from 'vitest';

// Mutable env, db, and auth mocks — vi.hoisted so they're available during
// vi.mock hoisting (Vitest hoists factory calls above import declarations).
const { mockEnv, mockDb, mockAuthApi } = vi.hoisted(() => {
  const env: Record<string, string | undefined> = {};
  const db = {
    user: { findUnique: vi.fn(), update: vi.fn() },
    organization: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  };
  const auth = {
    getSession: vi.fn(),
    signInEmail: vi.fn(),
    signUpEmail: vi.fn(),
    setActiveOrganization: vi.fn(),
  };
  return { mockEnv: env, mockDb: db, mockAuthApi: auth };
});

vi.mock('@/env.mjs', () => ({ env: mockEnv }));
vi.mock('@db/server', () => ({ db: mockDb }));
vi.mock('@/utils/auth', () => ({ auth: { api: mockAuthApi } }));

import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { GET } from './route';

const DEV_EMAIL = 'dev@trycomp.ai';

/**
 * Create a mock NextRequest like the route handler would receive.
 * Params are encoded in the URL search string.
 */
function makeRequest(params?: Record<string, string>): NextRequest {
  const url = new URL('http://localhost:3000/api/auth/local-login');
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
  }
  return new NextRequest(url);
}

/**
 * Mock signInEmail success response (the shape Better Auth returns).
 */
function mockSignInResponse(overrides?: Partial<Record<string, unknown>>) {
  const data = {
    user: { id: 'user_local', email: DEV_EMAIL, name: 'Dev User', emailVerified: true },
    session: { id: 'session_local', token: 'mock_token', userId: 'user_local' },
    ...overrides,
  };

  return {
    ok: true,
    json: vi.fn(async () => data),
    headers: {
      getSetCookie: vi.fn(() => [
        'better-auth.session_token=mock_token; Path=/; HttpOnly; SameSite=Lax',
      ]),
    },
  } as unknown as Response;
}

/**
 * Mock org data matching the Organization model.
 */
function mockOrg(overrides?: Partial<Record<string, unknown>>) {
  return {
    id: 'org_local',
    name: 'Dev Org',
    hasAccess: true,
    onboardingCompleted: true,
    ...overrides,
  };
}

describe('GET /api/auth/local-login', () => {
  beforeEach(() => {
    mockDb.user.findUnique.mockReset();
    mockDb.user.update.mockReset();
    mockDb.organization.findFirst.mockReset();
    mockDb.organization.create.mockReset();
    mockDb.organization.update.mockReset();
    mockAuthApi.getSession.mockReset();
    mockAuthApi.signInEmail.mockReset();
    mockAuthApi.signUpEmail.mockReset();
    mockAuthApi.setActiveOrganization.mockReset();
    delete mockEnv.LOCAL_AUTH_BYPASS;
  });

  describe('env guard', () => {
    it('returns 404 when LOCAL_AUTH_BYPASS is not set', async () => {
      const response = await GET(makeRequest());
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body).toHaveProperty('error');
    });

    it('returns 404 when LOCAL_AUTH_BYPASS is falsy', async () => {
      mockEnv.LOCAL_AUTH_BYPASS = 'false';
      const response = await GET(makeRequest());
      expect(response.status).toBe(404);
    });

    it('returns 404 when LOCAL_AUTH_BYPASS is empty string', async () => {
      mockEnv.LOCAL_AUTH_BYPASS = '';
      const response = await GET(makeRequest());
      expect(response.status).toBe(404);
    });

    it('does not query db or auth when bypass is disabled', async () => {
      const response = await GET(makeRequest());
      expect(response.status).toBe(404);
      expect(mockDb.user.findUnique).not.toHaveBeenCalled();
      expect(mockAuthApi.signInEmail).not.toHaveBeenCalled();
      expect(mockAuthApi.signUpEmail).not.toHaveBeenCalled();
    });

    it('returns 403 when enabled on a non-local, non-tailnet host', async () => {
      mockEnv.LOCAL_AUTH_BYPASS = 'true';
      const response = await GET(
        new NextRequest('https://app.example.com/api/auth/local-login'),
      );

      expect(response.status).toBe(403);
      expect(mockDb.user.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('new user flow', () => {
    beforeEach(() => {
      mockEnv.LOCAL_AUTH_BYPASS = 'true';
      // No existing user
      mockDb.user.findUnique.mockResolvedValue(null);
      // Sign-up succeeds
      mockAuthApi.signUpEmail.mockResolvedValue(mockSignInResponse());
      // Sign-in succeeds, returns response with cookies
      mockAuthApi.signInEmail.mockResolvedValue(mockSignInResponse());
      // No existing org for this user
      mockDb.organization.findFirst.mockResolvedValue(null);
      // Org creation succeeds
      mockDb.organization.create.mockResolvedValue(mockOrg());
    });

    it('signs up a new user when no existing user is found', async () => {
      const response = await GET(makeRequest());
      // Should proceed past env guard
      expect(response.status).not.toBe(404);
      expect(mockDb.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { email: expect.any(String) } }),
      );
      expect(mockAuthApi.signUpEmail).toHaveBeenCalled();
    });

    it('marks the new local user as email verified before sign-in', async () => {
      await GET(makeRequest());

      expect(mockDb.user.update).toHaveBeenCalledWith({
        where: { email: DEV_EMAIL },
        data: { emailVerified: true },
      });
    });

    it('signs in an existing user without re-creating them', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: 'user_existing', email: DEV_EMAIL });

      await GET(makeRequest());

      expect(mockAuthApi.signUpEmail).not.toHaveBeenCalled();
      expect(mockAuthApi.signInEmail).toHaveBeenCalled();
    });

    it('creates a dev org with hasAccess=true and onboardingCompleted=true', async () => {
      await GET(makeRequest());

      expect(mockDb.organization.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            hasAccess: true,
            onboardingCompleted: true,
          }),
        }),
      );
    });

    it('sets the active organization after sign-in', async () => {
      await GET(makeRequest());

      expect(mockAuthApi.setActiveOrganization).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            organizationId: expect.any(String),
          }),
        }),
      );
    });

    it('forwards session cookies from the sign-in response', async () => {
      const response = await GET(makeRequest());
      const setCookie = response.headers.get('set-cookie');
      // Should have cookies forwarded from the sign-in response
      expect(typeof setCookie).toBe('string');
    });
  });

  describe('existing user with org', () => {
    beforeEach(() => {
      mockEnv.LOCAL_AUTH_BYPASS = 'true';
      mockDb.user.findUnique.mockResolvedValue({ id: 'user_existing', email: DEV_EMAIL });
      mockAuthApi.signInEmail.mockResolvedValue(mockSignInResponse());
    });

    it('finds existing org instead of creating a new one', async () => {
      mockDb.organization.findFirst.mockResolvedValue(mockOrg({ id: 'org_existing' }));

      await GET(makeRequest());

      expect(mockDb.organization.findFirst).toHaveBeenCalled();
      expect(mockDb.organization.create).not.toHaveBeenCalled();
    });

    it('ensures existing org has onboardingCompleted=true and hasAccess=true', async () => {
      // Org exists but with defaults (false)
      mockDb.organization.findFirst.mockResolvedValue(
        mockOrg({ hasAccess: false, onboardingCompleted: false }) as Record<string, unknown>,
      );

      await GET(makeRequest());

      // Must update the org to have correct properties
      expect(mockDb.organization.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            hasAccess: true,
            onboardingCompleted: true,
          }),
        }),
      );
    });
  });

  describe('redirect behavior', () => {
    beforeEach(() => {
      mockEnv.LOCAL_AUTH_BYPASS = 'true';
      mockDb.user.findUnique.mockResolvedValue({ id: 'user_existing', email: DEV_EMAIL });
      mockAuthApi.signInEmail.mockResolvedValue(mockSignInResponse());
      mockDb.organization.findFirst.mockResolvedValue(mockOrg());
    });

    it('redirects to / by default', async () => {
      const response = await GET(makeRequest());
      // Must be a redirect (302 or 307/308)
      expect(response.status).toBeGreaterThanOrEqual(300);
      expect(response.status).toBeLessThan(400);
      expect(response.headers.get('location')).toBe('http://localhost:3000/');
    });

    it('redirects to a safe redirectTo path when provided', async () => {
      const response = await GET(makeRequest({ redirectTo: '/dashboard' }));
      expect(response.status).toBeGreaterThanOrEqual(300);
      expect(response.status).toBeLessThan(400);
      expect(response.headers.get('location')).toBe('http://localhost:3000/dashboard');
    });

    it('rejects unsafe absolute redirect targets', async () => {
      const response = await GET(makeRequest({ redirectTo: 'https://evil.com/phish' }));
      // Must NOT redirect to evil.com — fall back to /
      const location = response.headers.get('location') ?? '';
      expect(location).not.toContain('evil.com');
      expect(location).toMatch(/\/$/);
    });

    it('rejects protocol-relative redirect targets', async () => {
      const response = await GET(makeRequest({ redirectTo: '//evil.com/phish' }));
      const location = response.headers.get('location') ?? '';
      expect(location).not.toContain('evil.com');
      expect(location).toMatch(/\/$/);
    });
  });

  describe('error handling', () => {
    beforeEach(() => {
      mockEnv.LOCAL_AUTH_BYPASS = 'true';
    });

    it('returns 500 when sign-in fails', async () => {
      mockDb.user.findUnique.mockResolvedValue({ id: 'user_existing', email: DEV_EMAIL });
      mockAuthApi.signInEmail.mockRejectedValue(new Error('Auth API unreachable'));

      const response = await GET(makeRequest());
      expect(response.status).toBe(500);
    });

    it('returns 500 when user find fails (DB error)', async () => {
      mockDb.user.findUnique.mockRejectedValue(new Error('DB connection failed'));

      const response = await GET(makeRequest());
      expect(response.status).toBe(500);
    });

    it('returns 500 when org creation fails', async () => {
      mockDb.user.findUnique.mockResolvedValue(null);
      mockAuthApi.signUpEmail.mockResolvedValue(mockSignInResponse());
      mockAuthApi.signInEmail.mockResolvedValue(mockSignInResponse());
      mockDb.organization.findFirst.mockResolvedValue(null);
      mockDb.organization.create.mockRejectedValue(new Error('DB org creation failed'));

      const response = await GET(makeRequest());
      expect(response.status).toBe(500);
    });
  });
});
