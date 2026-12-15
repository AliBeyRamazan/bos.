// Module hook for the API tests: the compiled backend gets the in-memory database instead of PostgreSQL.
export async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(specifier, context);
  if (result.url.endsWith('/dist/database/init.js')) {
    return { ...result, url: result.url.replace(/\/database\/init\.js$/, '/database/memory.js') };
  }
  return result;
}
