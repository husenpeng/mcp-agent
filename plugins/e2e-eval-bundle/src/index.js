// The shipped plugin is plain ESM in lib/index.js so the bundle needs no build
// step inside the harness monorepo. This file re-exports it for readers who look
// under src/ first.
export { apply, inject, name } from '../lib/index.js'
