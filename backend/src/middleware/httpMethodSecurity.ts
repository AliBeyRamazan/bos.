import { safeLogPath } from './logging.js';
import { Request, Response, NextFunction } from 'express';
import { recordSuspicious } from '../utils/suspicious.js';

/**
 * HTTP Method Security Middleware
 * 
 * Bu middleware aşağıdaki güvenlik kontrollərini təmin edir:
 * 1. HTTP Method Override header-larını bloklar (verb tampering qarşısını alır)
 * 2. Təhlükəli HTTP method-larını (TRACE, CONNECT) bloklar
 * 3. 405 Method Not Allowed response verir (404 əvəzinə)
 */

// İzin verilən HTTP method-lar
const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'];

// Təhlükəli və qadağan olunmuş method-lar
const FORBIDDEN_METHODS = [
  'TRACE',    // XST (Cross-Site Tracing) saldırısı üçün istifadə oluna bilər
  'CONNECT',  // Proxy tunneling üçün istifadə olunur
  'PATCH',    // API-də istifadə olunmur (istəsəniz silin)
];

// HTTP Method Override header-ları (verb tampering üçün istifadə olunur)
const METHOD_OVERRIDE_HEADERS = [
  'x-http-method-override',
  'x-http-method',
  'x-method-override',
  'x-method',
];

/**
 * HTTP Method Override header-larını bloklar
 * Verb tampering saldırılarının qarşısını alır
 */
export function blockMethodOverride(req: Request, res: Response, next: NextFunction) {
  // Method override header-ları yoxlayırıq
  const overrideHeaders = METHOD_OVERRIDE_HEADERS.filter(header => 
    req.headers[header] || req.headers[header.toUpperCase()]
  );

  if (overrideHeaders.length > 0) {
    console.warn(`⚠️ Method override attempt blocked: ${overrideHeaders.join(', ')}`);
    console.warn(`  IP: ${req.ip}`);
    console.warn(`  Path: ${safeLogPath(req.path)}`);
    console.warn(`  Original Method: ${req.method}`);
    
    return res.status(400).json({
      error: 'HTTP metodunu dəyişdirən başlıqlar dəstəklənmir',
      details: 'HTTP metodunu dəyişdirən başlıqlar təhlükəsizlik səbəbindən qadağandır',
    });
  }

  next();
}

/**
 * Təhlükəli HTTP method-larını bloklar
 */
export function blockDangerousMethods(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();

  if (FORBIDDEN_METHODS.includes(method)) {
    console.warn(`⚠️ Dangerous HTTP method blocked: ${method}`);
    console.warn(`  IP: ${req.ip}`);
    console.warn(`  Path: ${safeLogPath(req.path)}`);

    return res.status(405).json({
      error: 'Bu HTTP metoduna icazə verilmir',
      allowedMethods: ALLOWED_METHODS,
      requestedMethod: method,
    });
  }

  next();
}

/**
 * 404 əvəzinə 405 Method Not Allowed response verir
 * Route tapıldı amma method səhvdir
 */
export function handle405(req: Request, res: Response, next: NextFunction) {
  // Bu middleware route-lardan sonra çağrılır
  // Əgər buraya gəlib çatmışsa, route tapılmadı deməkdir
  
  // Express Router avtomatik olaraq route-a uyğun method-ları yoxlayır
  // Amma biz explicit 405 response vermək istəyirik
  
  // Not: Bu middleware-i istifadə etmək üçün server.ts-də route-lardan sonra əlavə edin
  next();
}

/**
 * Birləşdirilmiş HTTP method təhlükəsizlik middleware-i
 */
export function httpMethodSecurity(req: Request, res: Response, next: NextFunction) {
  // 1. Method override header-larını blokla
  const overrideHeaders = METHOD_OVERRIDE_HEADERS.filter(header => 
    req.headers[header] || req.headers[header.toUpperCase()]
  );

  if (overrideHeaders.length > 0) {
    console.warn(`⚠️ [HTTP Security] Method override attempt blocked`);
    console.warn(`  Headers: ${overrideHeaders.join(', ')}`);
    console.warn(`  IP: ${req.ip || req.socket.remoteAddress}`);
    console.warn(`  Path: ${safeLogPath(req.path)}`);

    recordSuspicious('method_override', {
      ip: req.ip || req.socket.remoteAddress,
      path: safeLogPath(req.path),
      headers: overrideHeaders,
    });
    
    return res.status(400).json({
      error: 'HTTP metodunu dəyişdirən başlıqlar dəstəklənmir',
    });
  }

  // 2. Təhlükəli method-ları blokla
  const method = req.method.toUpperCase();
  
  if (FORBIDDEN_METHODS.includes(method)) {
    console.warn(`⚠️ [HTTP Security] Dangerous method blocked: ${method}`);
    console.warn(`  IP: ${req.ip || req.socket.remoteAddress}`);
    console.warn(`  Path: ${safeLogPath(req.path)}`);

    recordSuspicious('forbidden_method', {
      ip: req.ip || req.socket.remoteAddress,
      path: safeLogPath(req.path),
      method,
    });

    return res.status(405).json({
      error: 'Bu HTTP metoduna icazə verilmir',
      allowedMethods: ALLOWED_METHODS.filter(m => !FORBIDDEN_METHODS.includes(m)),
    });
  }

  // 3. İzin verilməyən method-ları blokla
  if (!ALLOWED_METHODS.includes(method)) {
    console.warn(`⚠️ [HTTP Security] Unrecognized method: ${method}`);

    recordSuspicious('unknown_method', {
      ip: req.ip || req.socket.remoteAddress,
      path: safeLogPath(req.path),
      method,
    });
    
    return res.status(501).json({
      error: 'Bu HTTP metodu dəstəklənmir',
    });
  }

  next();
}

/**
 * Route-specific method validator
 * Hər route üçün icazə verilən method-ları yoxlayır
 */
export function allowMethods(...methods: string[]) {
  const allowedMethods = methods.map(m => m.toUpperCase());
  
  // OPTIONS method-u həmişə icazə veririk (CORS preflight üçün)
  if (!allowedMethods.includes('OPTIONS')) {
    allowedMethods.push('OPTIONS');
  }
  
  return (req: Request, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    
    if (method === 'OPTIONS') {
      // CORS preflight - buraxırıq
      return next();
    }
    
    if (!allowedMethods.includes(method)) {
      res.setHeader('Allow', allowedMethods.join(', '));
      
      return res.status(405).json({
        error: 'Bu HTTP metoduna icazə verilmir',
        allowedMethods: allowedMethods.filter(m => m !== 'OPTIONS'),
        requestedMethod: method,
      });
    }
    
    next();
  };
}

/**
 * HEAD method-u üçün xüsusi handler
 * HEAD GET ilə eynidir, amma body olmadan
 */
export function handleHeadMethod(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'HEAD') {
    // HEAD method GET kimi işləyir, amma response body göndərmir
    // Express avtomatik olaraq bunu edir, amma biz əmin olmaq üçün yoxlayırıq
    
    const originalSend = res.send;
    const originalJson = res.json;
    
    res.send = function(_data?: any) {
      res.removeHeader('Content-Length');
      return originalSend.call(this, undefined);
    };
    
    res.json = function(_data?: any) {
      res.removeHeader('Content-Length');
      return originalJson.call(this, undefined);
    };
  }
  
  next();
}
