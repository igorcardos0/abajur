import type { NextConfig } from 'next';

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

export default nextConfig;
