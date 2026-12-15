export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('/database/init.js') || specifier === '../database/init.js' || specifier === './database/init.js') {
    return { url: new URL('./fault-database.mjs', import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
