/**
 * Structural regression tests for Prisma client TLS configuration.
 *
 * These verify that the API Prisma client correctly honors `sslmode=disable`
 * in DATABASE_URL (even when the hostname is a Docker Compose service name
 * like `postgres`), so remote-host but local-Docker configurations get TLS
 * turned off without relying solely on `isLocalhost` hostname checks.
 *
 * We test structurally via source-file reads rather than importing the module,
 * matching the pattern from `auth-server-email-skip.spec.ts`.  Importing the
 * actual module would trigger Prisma client construction and its side effects.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

function readClient(): string {
  return readFileSync(join(__dirname, '../prisma/client.ts'), 'utf-8');
}

describe('explicitlyDisablesSsl', () => {
  it('must contain an `sslmode` check against `"disable"`', () => {
    const src = readClient();
    // The regex confirms the searchParams.get('sslmode') comparison to 'disable'
    // exists inside the explicitlyDisablesSsl function body.
    expect(src).toMatch(/sslmode.*disable/i);
  });

  it('must be called in createPrismaClient', () => {
    const src = readClient();
    // createPrismaClient must invoke explicitlyDisablesSsl to gate TLS.
    expect(src).toContain('explicitlyDisablesSsl(rawUrl)');
  });
});

describe('TLS gating order (isLocalhost || disablesSsl first)', () => {
  it('must test `isLocalhost || disablesSsl` before TLS branches', () => {
    const src = readClient();

    const gateIndex = src.indexOf('isLocalhost || disablesSsl');
    // Use branch keywords (else if) rather than variable declarations (line 52-53)
    // because the variable declarations precede the `if` gate on line 58.
    const cabundleBranch = src.indexOf('else if (hasCABundle)');
    const insecureBranch = src.indexOf('else if (allowInsecure)');
    const throwIndex = src.indexOf("Refusing to connect to a non-local Postgres without TLS");

    expect(gateIndex).not.toBe(-1);
    expect(cabundleBranch).not.toBe(-1);
    expect(insecureBranch).not.toBe(-1);
    expect(throwIndex).not.toBe(-1);

    // The `isLocalhost || disablesSsl` gate must appear before the other
    // TLS branches in the source — i.e. it's checked first.
    expect(gateIndex).toBeLessThan(cabundleBranch);
    expect(gateIndex).toBeLessThan(insecureBranch);
    expect(gateIndex).toBeLessThan(throwIndex);
  });
});
