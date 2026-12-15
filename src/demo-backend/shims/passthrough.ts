// cors(), helmet() and rateLimit() are network-level protections; in the demo mode every request
// comes from the page itself, so they simply pass requests on.
type Next = (error?: unknown) => void;

export default function passthrough(_options?: unknown) {
  return (_req: unknown, _res: unknown, next: Next) => next();
}
