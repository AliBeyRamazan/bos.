// Binary response bodies (PDF exports). Node sends a Buffer; the demo mode, which runs this code in the
// browser, has no Buffer and sends the bytes as they are.
export function toBinaryBody(data: ArrayBuffer): Uint8Array {
  return typeof Buffer !== 'undefined' ? Buffer.from(data) : new Uint8Array(data);
}
