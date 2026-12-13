# Campus Guardian — Phase 8 Release Readiness v1

## Scope
This package applies release-packaging and workspace consistency changes to the uploaded monorepo.
**Firmware is unchanged.** Every file under `firmware/` other than repository metadata (`.git/`) is copied byte-for-byte from the supplied archive. No firmware source, PlatformIO configuration, keys, provisioning logic, or build settings were edited.

## Changes
- Standardized the workspace package-manager declaration on the root's pnpm 9.15.4.
- Removed conflicting nested package-manager declarations from `apps/api/package.json`.
- Made the root workspace the single pnpm workspace authority by omitting the nested `apps/api/pnpm-workspace.yaml` and `apps/api/pnpm-lock.yaml`.
- Added root convenience scripts for API/web/mobile/contracts typechecks and API build.
- Excluded `.env` files, Android debug signing keystore, generated Android build outputs, and `.git` metadata from the distributable archive.
- Added this release-readiness note.

## Important: not a verified production release
This is a packaging/workspace-consistency pass, not proof of a successful build or end-to-end system. Dependencies were not installed in this environment, so no TypeScript typecheck, API tests, Next.js build, Expo build, live MongoDB/MQTT test, or physical-device test is claimed.

## Local verification
Use Node >=20.11.0 and pnpm 9.15.4. Review `.env.example` files and create local `.env` files from them. Do not commit secrets.

From the repository root:
```bash
pnpm install
pnpm typecheck
pnpm test:api
pnpm build:api
pnpm build:web
```
Mobile native build should be verified separately on the target Android environment:
```bash
pnpm --filter @campus-guardian/mobile typecheck
pnpm dev:mobile
```

## Configuration
- Web default API origin is `http://localhost:4000`; set `NEXT_PUBLIC_API_URL` for your environment.
- Mobile default API origin is `http://192.168.137.1:4000`; set `EXPO_PUBLIC_API_URL` to the host reachable from the phone. `localhost` on a physical phone refers to the phone itself.
- The original `.env` files were intentionally excluded. Recreate them from the corresponding `.env.example` files and use fresh secrets if the original archive was shared.
