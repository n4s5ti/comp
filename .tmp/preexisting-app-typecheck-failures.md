During local Comp Podman auth verification, the focused runtime/build path succeeded, but the broader app TypeScript suite still has unrelated pre-existing failures.

Observed command:

```text
cd /home/n4s5ti/Documents/dev/comp/apps/app
bun run typecheck
```

Observed result on 2026-07-04:

```text
$ tsc --noEmit
src/app/api/invitations/[id]/route.test.ts: error TS2307: Cannot find module './route' or its corresponding type declarations.
src/utils/filter-members-by-role.test.ts: error TS2352: Conversion of type ...
src/app/(app)/[orgId]/cloud-tests/components/TestsLayout.test.tsx: multiple Provider mock type errors; mock providers are missing organizationId, createdAt, updatedAt.
src/app/(app)/[orgId]/documents/components/CompanySubmissionDetailPageClient.test.tsx: "security-awareness-training" is not assignable to the allowed submission type union.
src/app/(app)/[orgId]/integrations/[slug]/components/connection-display.test.ts: metadata can be undefined but ConnectionListItemResponse requires Record<string, unknown> | null.
src/app/(app)/[orgId]/overview/components/FrameworksOverview.test.tsx: overallComplianceScore missing in test props.
```

Why this is tracked separately:
- These failures are outside the local-auth change surface.
- Focused auth tests passed after the current fix.
- The app container rebuild and health check passed.
- This issue should be cleaned up so `bun run typecheck` can be used as a reliable quality gate again.
