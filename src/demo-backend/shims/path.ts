// path helpers used by the backend routes (file name checks).
export function extname(name: string) {
  const match = String(name || '').match(/\.[^./\\]*$/);
  return match ? match[0] : '';
}

export function basename(name: string) {
  return String(name || '').split(/[\\/]/).pop() || '';
}

export function join(...parts: string[]) {
  return parts.filter(Boolean).join('/').replace(/\/+/g, '/');
}

export const resolve = join;

export function dirname(name: string) {
  const parts = String(name || '').split('/');
  parts.pop();
  return parts.join('/') || '/';
}

export default { extname, basename, join, resolve, dirname };
