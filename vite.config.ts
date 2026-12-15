import { defineConfig, loadEnv, type Plugin } from 'vite'
import path from 'path'
import fs from 'fs'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

const backendSrc = path.resolve(__dirname, 'backend/src')
const frontendNodeModules = path.resolve(__dirname, 'node_modules')
const demoBackendDir = path.resolve(__dirname, 'src/demo-backend')
const shim = (file: string) => path.resolve(__dirname, 'src/demo-backend/shims', file)

// The demo mode runs the real backend in the browser. Node-only modules imported by backend code
// are swapped for browser stand-ins; everything else (routes, permissions, reports) is the real code.
function demoBackendShims(): Plugin {
  const backendModules: Record<string, string> = {
    'database/init': path.resolve(backendSrc, 'database/memory.ts'),
    'database/postgres': shim('postgres.ts'),
    'security/tokenEngine': shim('tokenEngine.ts'),
    'utils/passwords': shim('passwords.ts'),
    'config/env': shim('env.ts'),
    'services/backupStatus': shim('backupStatus.ts'),
  }
  const packages: Record<string, string> = {
    express: shim('express.ts'),
    multer: shim('multer.ts'),
    cors: shim('passthrough.ts'),
    helmet: shim('passthrough.ts'),
    'express-rate-limit': shim('passthrough.ts'),
    crypto: shim('crypto.ts'),
    path: shim('path.ts'),
  }
  return {
    name: 'demo-backend-shims',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer) return null
      // Resolve demo imports from backend source using the frontend's package install.
      if (importer.startsWith(demoBackendDir) && !source.startsWith('.') && !source.startsWith('@/') && !path.isAbsolute(source)) {
        return this.resolve(source, path.join(backendSrc, 'app.ts'), { ...options, skipSelf: true })
      }
      if (!importer.startsWith(backendSrc)) return null
      if (packages[source]) return packages[source]
      if (source.startsWith('.')) {
        const target = path.resolve(path.dirname(importer), source).replace(/\.(js|ts)$/, '')
        const relative = path.relative(backendSrc, target).split(path.sep).join('/')
        if (backendModules[relative]) return backendModules[relative]
      }
      return null
    },
  }
}

// The OCR of scanned files (src/app/lib/import/ocr.ts) reads its Azerbaijani model from the site
// itself, at /ocr/aze.traineddata.gz: served from the installed package while developing and
// copied into the build, so a closed network needs no internet.
const OCR_MODEL = path.resolve(frontendNodeModules, '@tesseract.js-data/aze/4.0.0_best_int/aze.traineddata.gz')
function ocrModel(): Plugin {
  return {
    name: 'ocr-model',
    configureServer(server) {
      server.middlewares.use('/ocr/aze.traineddata.gz', (_request, response) => {
        response.setHeader('Content-Type', 'application/gzip')
        fs.createReadStream(OCR_MODEL).pipe(response)
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'ocr/aze.traineddata.gz', source: fs.readFileSync(OCR_MODEL) })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const useMockApi = env.VITE_USE_MOCK_API === 'true' || (mode === 'development' && env.VITE_USE_MOCK_API !== 'false')
  const rawHost = (env.HOST || '').trim()
  const backendHost = !rawHost || rawHost === '0.0.0.0' ? '127.0.0.1' : rawHost === '::' ? '[::1]' : rawHost
  const backendPort = (env.PORT || '').trim() || '5000'
  const backendTarget = `http://${backendHost}:${backendPort}`

  return {
    // Test servers use separate dependency caches: their demo/API aliases differ.
    cacheDir: process.env.JOURNAL_VITE_CACHE_DIR || 'node_modules/.vite',
    plugins: [
      // The React and Tailwind plugins are both required for Make, even if
      // Tailwind is not being actively used – do not remove them
      react(),
      tailwindcss(),
      demoBackendShims(),
      ocrModel(),
    ],
    resolve: {
      alias: {
        // The demo imports these packages from backend/src; keep them resolvable
        // from a normal root npm install without requiring backend/node_modules.
        ...(useMockApi
          ? {
              bcryptjs: path.resolve(frontendNodeModules, 'bcryptjs'),
              jspdf: path.resolve(frontendNodeModules, 'jspdf'),
              'jspdf-autotable': path.resolve(frontendNodeModules, 'jspdf-autotable'),
              mammoth: path.resolve(frontendNodeModules, 'mammoth'),
            }
          : {}),
        // Without the demo mode the in-browser backend is not part of the build at all.
        '@/demo-backend': useMockApi
          ? path.resolve(__dirname, './src/demo-backend/index.ts')
          : path.resolve(__dirname, './src/demo-backend/disabled.ts'),
        // Pure backend modules shared with the client (e.g. the teacher name rules).
        '@backend': backendSrc,
        // Alias @ to the src directory
        '@': path.resolve(__dirname, './src'),
      },
    },
    optimizeDeps: {
      // Backend dependencies bundled into the browser demo.
      include: useMockApi ? ['bcryptjs', 'jspdf', 'jspdf-autotable', 'mammoth'] : [],
    },
    server: {
      host: 'localhost',
      port: 5174,
      strictPort: true,
      proxy: {
        '/api': {
          target: backendTarget,
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on('error', (_error, _req, res) => {
              if ('writeHead' in res && typeof res.writeHead === 'function' && !res.headersSent) {
                res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(
                  JSON.stringify({
                    error: {
                      code: 'service_unavailable',
                      message: `Backend serveri (${backendTarget}) cavab vermir. Layihəni "npm run dev" ilə işə saldığınızı yoxlayın.`,
                    },
                  })
                )
              }
            })
          },
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom'],
          },
        },
      },
    },
  }
})
