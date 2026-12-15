// multer stand-in: the demo hands the uploaded File over as req.file with its bytes in memory, the
// same shape multer.memoryStorage() gives the real backend.
type AnyRecord = Record<string, any>;
type Next = (error?: unknown) => void;

function multer(options: AnyRecord = {}) {
  const maxSize = Number(options?.limits?.fileSize || Infinity);
  return {
    single(field: string) {
      return async (req: AnyRecord, _res: AnyRecord, next: Next) => {
        const form: FormData | null = req._formData || null;
        const file = form?.get(field);
        if (!(file instanceof File)) return next();
        if (file.size > maxSize) {
          const error: AnyRecord = new Error('File too large');
          error.status = 413;
          return next(error);
        }
        const candidate = { originalname: file.name, mimetype: file.type, size: file.size };
        const accept = await new Promise<boolean>((resolve) => {
          if (typeof options.fileFilter !== 'function') return resolve(true);
          options.fileFilter(req, candidate, (error: unknown, accepted: boolean) => resolve(!error && accepted));
        });
        if (accept) {
          req.file = { ...candidate, buffer: new Uint8Array(await file.arrayBuffer()) };
        }
        next();
      };
    },
  };
}

multer.memoryStorage = () => ({});

export default multer;
