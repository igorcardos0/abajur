import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';

// Which API the renderer talks to (src/lib/ipc/api.ts, apps/web/docs/dados.md), inlined at build time:
//   - `next build` without the variable -> `preload`: the build of the installer, with no fixture code in any chunk;
//   - `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures pnpm --filter @escritorio/web build` -> the fixtures build of the E2E;
//   - `next dev` without the variable -> unset: the fixture adapter, or the preload when one exists.
// The environment and the .env files win (Next loads them before this file); the default lives here and not in a
// `.env.production` because `.env*` is ignored by git at the root of the monorepo.
const ADAPTER = 'NEXT_PUBLIC_ESCRITORIO_ADAPTER';

const nextConfig: NextConfig = {
  // Static export: Electron serves `out/` through the `app://` protocol in production.
  output: 'export',
  // `next/image` optimization needs a server; the export ships images as they are.
  images: { unoptimized: true },
  // `/route/` -> `out/route/index.html`, which is what the `app://` handler maps.
  trailingSlash: true,
  reactStrictMode: true,
  // `next dev` must not write an AGENTS.md with instructions for AI coding agents into the repository: this project
  // is built by an agent team, and third-party instructions entering their context are an injection vector
  // (same reason as `skills.dirs: []` in pnpm-workspace.yaml; docs/infra/runbook.md §8.4).
  agentRules: false,
  // Internal packages export TypeScript sources ("just-in-time" packages) and must be compiled by Next.
  // Add each one when apps/web starts importing it, e.g. ['@escritorio/core', '@escritorio/office-engine'].
  transpilePackages: [
    '@escritorio/contracts',
    '@escritorio/core',
    '@escritorio/office-engine',
    '@escritorio/design-tokens',
    '@escritorio/brand-assets',
  ],
};

export default function config(phase: string): NextConfig {
  const adapter =
    process.env[ADAPTER] ?? (phase === PHASE_PRODUCTION_BUILD ? 'preload' : undefined);
  return adapter === undefined ? nextConfig : { ...nextConfig, env: { [ADAPTER]: adapter } };
}
