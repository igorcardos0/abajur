// pixi.js 8.22 exports "./unsafe-eval" without types: it is a side-effect module (CSP polyfill) that the engine loads
// (packages/office-engine/src/office.ts). The engine ships the same declaration, but tsc only sees it when it is part of
// this program's `include`, so apps/web declares it too.
declare module 'pixi.js/unsafe-eval';
