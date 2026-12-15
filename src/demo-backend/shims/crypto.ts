// The parts of Node's crypto module the backend uses, on top of the browser's Web Crypto.
export function randomUUID() {
  return globalThis.crypto.randomUUID();
}

export function randomBytes(size: number) {
  const bytes = new Uint8Array(size);
  globalThis.crypto.getRandomValues(bytes);
  return {
    toString(encoding = 'hex') {
      if (encoding !== 'hex') throw new Error(`Unsupported encoding: ${encoding}`);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    },
  };
}

export function createHash(): never {
  throw new Error('Nümayiş rejimində şifrə bərpası mümkün deyil');
}

export default { randomUUID, randomBytes, createHash };
