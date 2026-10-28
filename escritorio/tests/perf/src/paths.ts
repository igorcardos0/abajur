// Locations shared by the launchers and the scenarios.
import path from 'node:path';

export const PERF_DIR = path.resolve(import.meta.dirname, '..');
export const REPO_ROOT = path.resolve(PERF_DIR, '..', '..');
export const DESKTOP_DIR = path.join(REPO_ROOT, 'apps', 'desktop');
export const WEB_OUT_DIR = path.join(REPO_ROOT, 'apps', 'web', 'out');
