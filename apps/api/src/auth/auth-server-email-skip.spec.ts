/**
 * Failing structural tests for local auth email skip behavior.
 *
 * These test that auth.server.ts has an environment-controlled skip
 * (SKIP_AUTH_EMAIL_SEND) that stops magic-link and OTP email delivery
 * without modifying the default send behavior.
 *
 * Because auth.server.ts has side effects at module load time (better-auth
 * initialization, DB connections, validateSecurityConfig), we test the
 * logic structurally rather than importing the module directly — same
 * pattern as auth-server-origins.spec.ts.
 *
 * These tests should FAIL against the current implementation (TDD red
 * phase): the skip mechanism does not exist yet.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

/** Read auth.server.ts as raw text for structural assertions */
function readAuthServer(): string {
  return readFileSync(join(__dirname, 'auth.server.ts'), 'utf-8');
}

describe('SKIP_AUTH_EMAIL_SEND env var', () => {
  it('must be referenced somewhere in auth.server.ts', () => {
    const src = readAuthServer();

    // The env var name must exist in the source file.
    // FAILS now — no reference to SKIP_AUTH_EMAIL_SEND exists yet.
    expect(src).toContain('SKIP_AUTH_EMAIL_SEND');
  });
});

describe('sendMagicLink skip behavior', () => {
  it('must check SKIP_AUTH_EMAIL_SEND before calling triggerEmail', () => {
    const src = readAuthServer();

    // Extract the sendMagicLink inline function body from the magicLink plugin.
    const fnMatch = src.match(
      /sendMagicLink:\s*async\s*\(\{[^}]*\}\)\s*=>\s*\{[\s\S]*?^\s{6}\},/m,
    );
    expect(fnMatch).toBeTruthy();
    const fnBody = fnMatch![0];

    // The function must call the shared skip guard. The env var name itself is
    // covered by the file-level test above.
    expect(fnBody).toContain('shouldSkipAuthEmailSend');

    // The skip check must come before triggerEmail (early return).
    const skipPos = fnBody.indexOf('shouldSkipAuthEmailSend');
    const triggerPos = fnBody.indexOf('triggerEmail');
    expect(skipPos).toBeGreaterThanOrEqual(0);
    expect(triggerPos).toBeGreaterThan(skipPos);
  });
});

describe('sendVerificationOTP skip behavior', () => {
  it('must check SKIP_AUTH_EMAIL_SEND before calling triggerEmail', () => {
    const src = readAuthServer();

    // Extract the sendVerificationOTP inline function body from the emailOTP plugin.
    const fnMatch = src.match(
      /async sendVerificationOTP\s*\(\{[^}]*\}\)\s*\{[\s\S]*?^\s{6}\},/m,
    );
    expect(fnMatch).toBeTruthy();
    const fnBody = fnMatch![0];

    // The function must call the shared skip guard. The env var name itself is
    // covered by the file-level test above.
    expect(fnBody).toContain('shouldSkipAuthEmailSend');

    // The skip check must come before triggerEmail (early return).
    const skipPos = fnBody.indexOf('shouldSkipAuthEmailSend');
    const triggerPos = fnBody.indexOf('triggerEmail');
    expect(skipPos).toBeGreaterThanOrEqual(0);
    expect(triggerPos).toBeGreaterThan(skipPos);
  });

  it('must log the OTP value when email delivery is skipped', () => {
    const src = readAuthServer();
    const fnMatch = src.match(
      /async sendVerificationOTP\s*\(\{[^}]*\}\)\s*\{[\s\S]*?^\s{6}\},/m,
    );
    expect(fnMatch).toBeTruthy();
    const fnBody = fnMatch![0];

    const skipPos = fnBody.indexOf('shouldSkipAuthEmailSend');
    const otpLogPos = fnBody.indexOf('OTP for');
    const triggerPos = fnBody.indexOf('triggerEmail');
    expect(otpLogPos).toBeGreaterThan(skipPos);
    expect(triggerPos).toBeGreaterThan(otpLogPos);
  });
});

describe('default send behavior (baseline)', () => {
  it('should still contain triggerEmail calls for the default path', () => {
    const src = readAuthServer();

    // Count all triggerEmail calls in the file.
    // Currently there are 4 (verify email, invite, magic link, OTP).
    // After SKIP_AUTH_EMAIL_SEND is added, there should be >= 2.
    const triggerCount = (src.match(/triggerEmail\(/g) || []).length;
    expect(triggerCount).toBeGreaterThanOrEqual(2);
  });
});
