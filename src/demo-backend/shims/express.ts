// A small Express stand-in for the demo mode: enough of the routing, middleware and req/res API for
// the real backend (backend/src/app.ts and its routes) to run in the browser.
type AnyRecord = Record<string, any>;
type Next = (error?: unknown) => void;
type Handler = (...args: any[]) => unknown;

export type Request = AnyRecord;
export type Response = AnyRecord;
export type NextFunction = Next;

type Layer = {
  method: string | null; // null: middleware mounted with use()
  match: (path: string) => { params: AnyRecord; matched: string } | null;
  handlers: Handler[];
};

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePath(pattern: string, end: boolean) {
  const keys: string[] = [];
  const trimmed = pattern === '/' ? '' : pattern.replace(/\/+$/, '');
  const source = trimmed
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return escapeRegExp(segment);
    })
    .join('/');
  const regex = new RegExp(`^${source}${end ? '/?$' : '(?=/|$)'}`, 'i');
  return (path: string) => {
    const result = regex.exec(path);
    if (!result) return null;
    const params: AnyRecord = {};
    keys.forEach((key, index) => {
      params[key] = decodeURIComponent(result[index + 1]);
    });
    return { params, matched: result[0] };
  };
}

function isRouter(value: unknown): value is { handle: (req: AnyRecord, res: AnyRecord, done: Next) => void } {
  return Boolean(value && typeof (value as AnyRecord).handle === 'function' && (value as AnyRecord).__isRouter);
}

function createRouter() {
  const stack: Layer[] = [];

  const register = (method: string | null, args: unknown[]) => {
    const hasPath = typeof args[0] === 'string';
    const path = hasPath ? (args[0] as string) : '/';
    const handlers = (hasPath ? args.slice(1) : args).flat() as Handler[];
    stack.push({ method, match: compilePath(path, method !== null), handlers });
  };

  const router: AnyRecord = {
    __isRouter: true,
    use: (...args: unknown[]) => { register(null, args); return router; },
    get: (...args: unknown[]) => { register('GET', args); return router; },
    post: (...args: unknown[]) => { register('POST', args); return router; },
    put: (...args: unknown[]) => { register('PUT', args); return router; },
    patch: (...args: unknown[]) => { register('PATCH', args); return router; },
    delete: (...args: unknown[]) => { register('DELETE', args); return router; },
    set: () => router,
    disable: () => router,
    // Runs the stack for req.path; done() is called when no layer ended the response.
    handle(req: AnyRecord, res: AnyRecord, done: Next) {
      const path: string = req.path || '/';
      let index = 0;

      const next: Next = (error?: unknown) => {
        if (res.headersSent) return;
        const layer = stack[index++];
        if (!layer) {
          done(error);
          return;
        }
        if (layer.method && layer.method !== String(req.method).toUpperCase()) {
          next(error);
          return;
        }
        const matched = layer.match(path);
        if (!matched) {
          next(error);
          return;
        }

        let handlerIndex = 0;
        const runHandler = (handlerError?: unknown) => {
          if (res.headersSent) return;
          const handler = layer.handlers[handlerIndex++];
          if (!handler) {
            next(handlerError);
            return;
          }
          if (isRouter(handler)) {
            const previousPath = req.path;
            const remainder = path.slice(matched.matched.length) || '/';
            req.path = remainder.startsWith('/') ? remainder : `/${remainder}`;
            handler.handle(req, res, (routerError?: unknown) => {
              req.path = previousPath;
              runHandler(routerError);
            });
            return;
          }
          const isErrorHandler = handler.length === 4;
          if (Boolean(handlerError) !== isErrorHandler) {
            runHandler(handlerError);
            return;
          }
          if (layer.method) req.params = matched.params;
          try {
            const result = isErrorHandler
              ? handler(handlerError, req, res, runHandler)
              : handler(req, res, runHandler);
            if (result && typeof (result as Promise<unknown>).catch === 'function') {
              (result as Promise<unknown>).catch((asyncError) => runHandler(asyncError || new Error('Handler failed')));
            }
          } catch (syncError) {
            runHandler(syncError);
          }
        };
        runHandler(error);
      };

      next();
    },
  };
  return router;
}

export function Router() {
  return createRouter();
}

function parseLimit(limit: unknown) {
  const text = String(limit ?? '100kb').trim().toLowerCase();
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
  if (!match) return 100 * 1024;
  const units: AnyRecord = { b: 1, kb: 1024, mb: 1024 * 1024, gb: 1024 * 1024 * 1024 };
  return Number(match[1]) * units[match[2] || 'b'];
}

// The demo parses the body before routing; this keeps the size limit of express.json().
function json(options: AnyRecord = {}) {
  const limit = parseLimit(options.limit);
  return (req: AnyRecord, _res: AnyRecord, next: Next) => {
    if (req._body) return next();
    if (Number(req._rawBodyLength || 0) > limit) {
      const error: AnyRecord = new Error('request entity too large');
      error.status = 413;
      error.statusCode = 413;
      error.type = 'entity.too.large';
      return next(error);
    }
    req._body = true;
    next();
  };
}

function urlencoded() {
  return (_req: AnyRecord, _res: AnyRecord, next: Next) => next();
}

function express() {
  const app = createRouter();
  app.listen = () => {
    throw new Error('listen() is not available in the demo mode');
  };
  return app;
}

express.Router = Router;
express.json = json;
express.urlencoded = urlencoded;

export default express;
