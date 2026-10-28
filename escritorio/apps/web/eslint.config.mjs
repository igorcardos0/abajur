import { next } from '@escritorio/config/eslint';

import { trustBoundary } from './eslint.trust-boundary.mjs';

// Trust boundary of masked events (SEC-009, SEC-044): see eslint.trust-boundary.mjs.
const config = [...next(import.meta.dirname), ...trustBoundary];

export default config;
