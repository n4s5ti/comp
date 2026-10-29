import { vi } from 'vitest';

// Mock the auth module before importing the page so getSession is controllable.
vi.mock('@/utils/auth', async () => {
  const { mockAuth } = await import('@/test-utils/mocks/auth');
  return { auth: mockAuth };
});
 
// Mutable env mock — use vi.hoisted so it's available during vi.mock hoisting.
const mockEnv = vi.hoisted(() => ({}) as Record<string, string | undefined>);
vi.mock('@/env.mjs', () => ({ env: mockEnv }));
 
// Avoid pulling the client sign-in component graph (authClient, lucide, etc.)
// into the test; the redirect paths return before rendering the form.
vi.mock('@/components/login-form', () => ({ LoginForm: () => null }));

import { describe, it, expect, beforeEach } from 'vitest';
import { redirect } from 'next/navigation';
import Page from './page';
import { mockAuthApi, createMockSession, createMockUser } from '@/test-utils/mocks/auth';

const mockRedirect = vi.mocked(redirect);

describe('Auth page invite routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete mockEnv.LOCAL_AUTH_BYPASS;
    // The real Next.js redirect() throws to halt rendering. Emulate that so
    // execution stops at the first redirect and we can assert its target.
    mockRedirect.mockImplementation((url: string) => {
      throw new Error(`REDIRECT:${url}`);
    });
  });

  it('routes an authenticated invitee with an active org to the invite flow (not onboarding)', async () => {
    // Regression: an auditor who already has a Comp AI session with an active
    // org clicks an invite link. Previously this redirected to /setup and the
    // invite code was discarded, dumping them into the onboarding wizard.
    mockAuthApi.getSession.mockResolvedValue({
      session: createMockSession({ activeOrganizationId: 'org_existing' }),
      user: createMockUser({ email: 'auditor@example.com' }),
    });

    await expect(
      Page({ searchParams: Promise.resolve({ inviteCode: 'inv_abc123' }) }),
    ).rejects.toThrow('REDIRECT:/invite/inv_abc123');

    expect(mockRedirect).toHaveBeenCalledWith('/invite/inv_abc123');
    expect(mockRedirect).not.toHaveBeenCalledWith('/setup');
  });

  it('still sends an authenticated user without an invite code to home', async () => {
    mockAuthApi.getSession.mockResolvedValue({
      session: createMockSession({ activeOrganizationId: 'org_existing' }),
      user: createMockUser(),
    });

    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT:/');

    expect(mockRedirect).toHaveBeenCalledWith('/');
  });
});

describe('Auth page local bypass', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete mockEnv.LOCAL_AUTH_BYPASS;
    mockRedirect.mockImplementation((url: string) => {
      throw new Error(`REDIRECT:${url}`);
    });
  });

  it('redirects unauthenticated users to local-login when bypass is enabled', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'REDIRECT:/api/auth/local-login',
    );

    expect(mockRedirect).toHaveBeenCalledWith('/api/auth/local-login');
  });

  it('passes inviteCode param through to local-login', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    await expect(
      Page({ searchParams: Promise.resolve({ inviteCode: 'inv_abc123' }) }),
    ).rejects.toThrow('REDIRECT:/api/auth/local-login?inviteCode=inv_abc123');

    expect(mockRedirect).toHaveBeenCalledWith(
      '/api/auth/local-login?inviteCode=inv_abc123',
    );
  });

  it('passes redirectTo param through to local-login', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    await expect(
      Page({ searchParams: Promise.resolve({ redirectTo: '/dashboard' }) }),
    ).rejects.toThrow('REDIRECT:/api/auth/local-login?redirectTo=%2Fdashboard');

    expect(mockRedirect).toHaveBeenCalledWith(
      '/api/auth/local-login?redirectTo=%2Fdashboard',
    );
  });

  it('does not pass unsafe redirectTo values through to local-login', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    await expect(
      Page({ searchParams: Promise.resolve({ redirectTo: 'https://evil.com/phish' }) }),
    ).rejects.toThrow('REDIRECT:/api/auth/local-login');

    expect(mockRedirect).toHaveBeenCalledWith('/api/auth/local-login');
  });

  it('passes both inviteCode and redirectTo through to local-login', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    await expect(
      Page({
        searchParams: Promise.resolve({
          inviteCode: 'inv_abc123',
          redirectTo: '/dashboard',
        }),
      }),
    ).rejects.toThrow(
      'REDIRECT:/api/auth/local-login?inviteCode=inv_abc123&redirectTo=%2Fdashboard',
    );

    expect(mockRedirect).toHaveBeenCalledWith(
      '/api/auth/local-login?inviteCode=inv_abc123&redirectTo=%2Fdashboard',
    );
  });

  it('does not override auth routing when user is authenticated with active org', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({
      session: createMockSession({ activeOrganizationId: 'org_active' }),
      user: createMockUser(),
    });

    // Authenticated with bypass enabled — should still go to home, not local-login.
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT:/');

    expect(mockRedirect).toHaveBeenCalledWith('/');
    expect(mockRedirect).not.toHaveBeenCalledWith('/api/auth/local-login');
  });

  it('does not override invite routing when user is authenticated with active org', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'true';
    mockAuthApi.getSession.mockResolvedValue({
      session: createMockSession({ activeOrganizationId: 'org_active' }),
      user: createMockUser(),
    });

    await expect(
      Page({ searchParams: Promise.resolve({ inviteCode: 'inv_active' }) }),
    ).rejects.toThrow('REDIRECT:/invite/inv_active');

    expect(mockRedirect).toHaveBeenCalledWith('/invite/inv_active');
    expect(mockRedirect).not.toHaveBeenCalledWith(expect.stringContaining('/api/auth/local-login'));
  });

  it('does nothing when bypass is not enabled (undefined)', async () => {
    // mockEnv.LOCAL_AUTH_BYPASS is not set
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    // No session, bypass not enabled — should render, not redirect
    const result = Page({ searchParams: Promise.resolve({}) });
    // Page doesn't throw because login form is rendered (mocked to null)
    await expect(result).resolves.not.toThrow();
  });

  it('does nothing when bypass is disabled (falsy)', async () => {
    mockEnv.LOCAL_AUTH_BYPASS = 'false';
    mockAuthApi.getSession.mockResolvedValue({ session: null, user: null });

    const result = Page({ searchParams: Promise.resolve({}) });
    await expect(result).resolves.not.toThrow();
  });
});
