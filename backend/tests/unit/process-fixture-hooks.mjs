export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'dotenv') return { url: new URL('./process-dotenv-fixture.mjs', import.meta.url).href, shortCircuit: true };
  if (specifier === 'node:worker_threads') return { url: new URL('./process-worker-fixture.mjs', import.meta.url).href, shortCircuit: true };
  const realStorage = process.env.PROCESS_SCENARIO?.startsWith('init-cli');
  if (!realStorage && (specifier.endsWith('/database/init.js') || specifier === './init.js')) return { url: new URL('../../dist/database/memory.js', import.meta.url).href, shortCircuit: true };
  if (!realStorage && specifier.endsWith('/database/instanceLock.js')) return { url: new URL('./process-lock-fixture.mjs', import.meta.url).href, shortCircuit: true };
  return nextResolve(specifier, context);
}
