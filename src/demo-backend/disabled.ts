// Production builds without the demo mode get this instead of the in-browser backend.
export async function demoApiFetch(): Promise<Response> {
  throw new Error('Demo rejimi bu quraşdırmada söndürülüb');
}

export async function resetDemoData() {
  throw new Error('Demo rejimi bu quraşdırmada söndürülüb');
}
