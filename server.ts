import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import { DevSecStore } from './server/devsecStore.ts';
import { createDevSecRouter } from './server/devsecRoutes.ts';
import { HostingerMySqlStore } from './server/mysqlDb.ts';
import { createMySqlRouter } from './server/mysqlRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readCliArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === flag && i + 1 < args.length) {
      return args[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

const hasDistBuild = fs.existsSync(path.resolve(__dirname, 'dist', 'index.html'));
const isExplicitDev =
  process.env.NODE_ENV === 'development' ||
  process.env.npm_lifecycle_event === 'dev' ||
  Boolean(readCliArg('--port'));
const isProduction =
  process.env.NODE_ENV === 'production' ||
  process.env.npm_lifecycle_event === 'start' ||
  (!isExplicitDev && hasDistBuild);

function resolvePort(): number {
  const cliPort = Number(readCliArg('--port'));
  if (Number.isInteger(cliPort) && cliPort > 0) {
    return cliPort;
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
  if (!isProduction && envPort > 0 && nginxPort > 0 && envPort === nginxPort) {
    return defaultAppPort;
  }
  return envPort > 0 ? envPort : defaultAppPort;
}

const PORT = resolvePort();
const HOST = readCliArg('--host') || '0.0.0.0';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64Data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    base64Data: match[2],
  };
}

function formatGeminiApiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown OCR error');
  if (rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('400')) {
    return {
      status: 400,
      message: 'Gemini API key rejected. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API permission denied. Please verify your API key in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a few seconds and try again.',
    };
  }
  return {
    status: 502,
    message: `Could not read screenshot with Gemini OCR: ${rawMessage}`,
  };
}

function isTransientDemandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('TIMEOUT') ||
    msg.toLowerCase().includes('high demand')
  );
}

function withAttemptTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`OCR_ATTEMPT_TIMEOUT after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function generateOcrJsonWithFallback(
  ai: GoogleGenAI,
  params: {
    mimeType: string;
    base64Data: string;
    prompt: string;
    systemInstruction: string;
    responseSchema: Record<string, unknown>;
  },
) {
  const modelsToTry = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
  let lastError: unknown;
  for (let i = 0; i < modelsToTry.length; i += 1) {
    const model = modelsToTry[i];
    try {
      return await withAttemptTimeout(
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.base64Data,
                },
              },
              { text: params.prompt },
            ],
          },
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
          },
        }),
        14000,
      );
    } catch (err) {
      lastError = err;
      if (!isTransientDemandError(err) || i === modelsToTry.length - 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  const devSecStore = new DevSecStore(__dirname);
  app.use('/api/devsec', createDevSecRouter(devSecStore));

  const mysqlStore = new HostingerMySqlStore();
  app.use('/api/db', createMySqlRouter(mysqlStore, __dirname));

  app.get('/api/health', async (_req, res) => {
    const dbStatus = await mysqlStore.getStatus().catch(() => null);
    res.json({
      ok: true,
      ocrConfigured: Boolean(getGeminiClient()),
      mysqlConfigured: Boolean(dbStatus?.mysqlConfigured),
      mysqlConnected: Boolean(dbStatus?.connected),
    });
  });

  app.get('/api/maps/config', (_req, res) => {
    const rawKey = (
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();
    const apiKey = rawKey && rawKey !== 'MY_GOOGLE_MAPS_API_KEY' ? rawKey : '';
    res.json({ configured: Boolean(apiKey), apiKey });
  });

  app.post('/api/ocr/advance-sheet', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable screenshot reading.',
      });
      return;
    }

    const { imageDataUrl, hintDate, employees } = req.body as {
      imageDataUrl?: string;
      hintDate?: string;
      employees?: Array<{ empCode?: string; fullName?: string; role?: string }>;
    };

    const parsed = parseDataUrl(imageDataUrl || '');
    if (!parsed) {
      res.status(400).json({ error: 'Please upload a valid PNG, JPEG, or WebP image screenshot.' });
      return;
    }

    const crewContext = Array.isArray(employees) && employees.length > 0
      ? employees
          .slice(0, 60)
          .map((e) => `${e.empCode || ''} - ${e.fullName || ''} (${e.role || ''})`)
          .join('\n')
      : 'None provided';

    const prompt = [
      'You are reading a handwritten or printed site register/note screenshot of worker advance payments for a construction tile-laying crew.',
      'IMPORTANT: Put ONLY the short document heading/title in `sheetTitle` (max 6 words). Put EVERY individual worker payment entry as a separate object inside the `rows` array.',
      'For each entry in `rows`:',
      '- rawName: worker name written on the line (keep best legible spelling).',
      '- rawEmpCode: employee ID / code if written (e.g. AVY-MSN-001, MSN-001, 001), else "".',
      '- amount: numeric INR amount (e.g. 500, 1200).',
      '- categoryText: category written (e.g. Daily Food, Weekly Food, Cash Advance, Gas Payment, Medical Advance, Travel Advance, Room Rent).',
      '- paymentModeText: Cash, UPI, GPay, PhonePe, Paytm, Bank Transfer if visible, else "".',
      `- date: ISO date YYYY-MM-DD if visible on row or sheet header (fallback hint: ${hintDate || ''}), else "".`,
      '- notes: any remark or tower/flat reference visible on that line.',
      '- confidence: "high", "medium", or "low".',
      'Known workforce directory for spelling/ID reference (only match if clearly similar):',
      crewContext,
    ].join('\n');

    try {
      const response = await generateOcrJsonWithFallback(ai, {
        mimeType: parsed.mimeType,
        base64Data: parsed.base64Data,
        prompt,
        systemInstruction:
          'You are a strict tabular OCR parser. Extract every worker advance line item into the `rows` array. Never put row items into `sheetTitle`.',
        responseSchema: {
          type: Type.OBJECT,
          required: ['sheetTitle', 'detectedDate', 'rows'],
          properties: {
            sheetTitle: {
              type: Type.STRING,
              description: 'Short heading/title of the sheet only (do NOT include line items here).',
            },
            detectedDate: {
              type: Type.STRING,
              description: 'Header date in YYYY-MM-DD format if visible, else empty string.',
            },
            rows: {
              type: Type.ARRAY,
              description: 'List of every worker advance line item visible in the image.',
              items: {
                type: Type.OBJECT,
                required: [
                  'rawName',
                  'rawEmpCode',
                  'amount',
                  'categoryText',
                  'paymentModeText',
                  'date',
                  'notes',
                  'confidence',
                ],
                properties: {
                  rawName: { type: Type.STRING, description: 'Worker full name on this line' },
                  rawEmpCode: { type: Type.STRING, description: 'Employee code/ID if written' },
                  amount: { type: Type.NUMBER, description: 'Advance INR amount as number' },
                  categoryText: { type: Type.STRING, description: 'Advance category text' },
                  paymentModeText: { type: Type.STRING, description: 'Cash, GPay, UPI, PhonePe, Paytm, or Bank' },
                  date: { type: Type.STRING, description: 'Date YYYY-MM-DD if shown' },
                  notes: { type: Type.STRING, description: 'Any remarks on this line' },
                  confidence: { type: Type.STRING, description: 'high, medium, or low' },
                },
              },
            },
          },
        },
      });

      const rawText = (response.text || '{}').trim();
      const data = JSON.parse(rawText);
      res.json({
        sheetTitle: typeof data.sheetTitle === 'string' ? data.sheetTitle : '',
        detectedDate: typeof data.detectedDate === 'string' ? data.detectedDate : '',
        rows: Array.isArray(data.rows) ? data.rows : [],
      });
    } catch (err) {
      const formatted = formatGeminiApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ocr/payment-receipt', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to auto-read UPI & Bank screenshots.',
      });
      return;
    }

    const { imageDataUrl } = req.body as { imageDataUrl?: string };
    const parsed = parseDataUrl(imageDataUrl || '');
    if (!parsed) {
      res.status(400).json({ error: 'Please upload a valid PNG, JPEG, or WebP payment screenshot.' });
      return;
    }

    const prompt = [
      'You are reading an Indian UPI or Bank Transfer payment confirmation screenshot (Google Pay / GPay, PhonePe, Paytm, BHIM, CRED, or Bank IMPS/NEFT/RTGS receipt).',
      'Extract exact visible details:',
      '- paymentApp: e.g. "GPay", "PhonePe", "Paytm", "Bank Transfer", or "UPI".',
      '- paymentMode: strictly "upi" or "bank_transfer". Use "bank_transfer" for NEFT/IMPS/RTGS/bank account transfer receipts, otherwise "upi".',
      '- transactionId: UPI Transaction ID, UTR Number, UPI Ref No., or Bank Reference No. (exact alphanumeric digits, no spaces unless printed).',
      '- upiId: recipient or sender UPI VPA ID (like name@okicici, 9876543210@ybl, name@paytm) or masked bank account reference (like A/C XX4321).',
      '- amount: numeric INR amount paid. 0 if unclear.',
      '- date: YYYY-MM-DD if a date is clearly visible, else empty string.',
      '- recipientName: payee / receiver name shown on screenshot.',
      '- senderInfo: sender bank name or account snippet if shown.',
      '- statusText: e.g. "Paid", "Completed", "Success", or status printed.',
      '- notes: short summary e.g. remarks/message attached to the payment.',
    ].join('\n');

    try {
      const response = await generateOcrJsonWithFallback(ai, {
        mimeType: parsed.mimeType,
        base64Data: parsed.base64Data,
        prompt,
        systemInstruction:
          'Extract payment receipt metadata faithfully as JSON. Never invent a Transaction ID or UPI ID that is not visible.',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            paymentApp: { type: Type.STRING },
            paymentMode: { type: Type.STRING },
            transactionId: { type: Type.STRING },
            upiId: { type: Type.STRING },
            amount: { type: Type.NUMBER },
            date: { type: Type.STRING },
            recipientName: { type: Type.STRING },
            senderInfo: { type: Type.STRING },
            statusText: { type: Type.STRING },
            notes: { type: Type.STRING },
          },
        },
      });

      const rawText = (response.text || '{}').trim();
      const data = JSON.parse(rawText);
      res.json({
        paymentApp: typeof data.paymentApp === 'string' ? data.paymentApp : 'UPI',
        paymentMode: data.paymentMode === 'bank_transfer' ? 'bank_transfer' : 'upi',
        transactionId: typeof data.transactionId === 'string' ? data.transactionId : '',
        upiId: typeof data.upiId === 'string' ? data.upiId : '',
        amount: typeof data.amount === 'number' && Number.isFinite(data.amount) ? data.amount : 0,
        date: typeof data.date === 'string' ? data.date : '',
        recipientName: typeof data.recipientName === 'string' ? data.recipientName : '',
        senderInfo: typeof data.senderInfo === 'string' ? data.senderInfo : '',
        statusText: typeof data.statusText === 'string' ? data.statusText : '',
        notes: typeof data.notes === 'string' ? data.notes : '',
      });
    } catch (err) {
      const formatted = formatGeminiApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/billing/draft-items', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to use Gemini AI Billing Drafter.',
      });
      return;
    }

    const { scopePrompt, docType, projectName, towerName, completedSqftSummary } = req.body as {
      scopePrompt?: string;
      docType?: string;
      projectName?: string;
      towerName?: string;
      completedSqftSummary?: string;
    };

    const userText = (scopePrompt || '').trim();
    if (!userText) {
      res.status(400).json({ error: 'Please describe the tiling work scope, flat numbers, or sq.ft measurements.' });
      return;
    }

    const engineeredPrompt = [
      'You are an expert Quantity Surveyor (QS) and GST Billing Engineer for an Indian Tile Laying, Marble, Granite & Stone Finishing Contracting Firm.',
      `Document Type: ${docType || 'tax_invoice'}`,
      projectName ? `Project: ${projectName}` : '',
      towerName ? `Tower/Block: ${towerName}` : '',
      completedSqftSummary ? `Site Area Reference: ${completedSqftSummary}` : '',
      `User Request / Work Scope:\n"""\n${userText}\n"""`,
      'Task: Convert this scope into clean, itemized construction BOQ billing rows.',
      'Rules:',
      '- Use Indian GST HSN/SAC code 995433 for tile/stone laying & finishing services unless material supply (e.g. 6907 tiles / 3824 adhesive) is specified.',
      '- Typical unit values: "Sq.Ft", "R.Ft", "Nos", "Lump Sum", "Floor".',
      '- Typical gstRate: 18 (unless user specifies another rate like 12 or 5 or 0).',
      '- Write concise, client-ready descriptions suitable for a formal Tax Invoice or Quotation.',
      '- Include professional contractor payment terms or measurement notes in `suggestedNotes`.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
      let responseText = '{}';
      let lastError: unknown;

      for (let i = 0; i < modelsToTry.length; i += 1) {
        try {
          const result = await withAttemptTimeout(
            ai.models.generateContent({
              model: modelsToTry[i],
              contents: engineeredPrompt,
              config: {
                systemInstruction:
                  'Return strict JSON with itemized construction billing lines, realistic quantities/rates when explicitly mentioned or clearly implied, and accurate HSN/SAC 995433.',
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  required: ['suggestedNotes', 'items'],
                  properties: {
                    suggestedNotes: {
                      type: Type.STRING,
                      description: 'Short billing remark / measurement basis summary.',
                    },
                    items: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        required: ['description', 'hsnSac', 'unit', 'quantity', 'rate', 'gstRate'],
                        properties: {
                          description: { type: Type.STRING },
                          hsnSac: { type: Type.STRING },
                          unit: { type: Type.STRING },
                          quantity: { type: Type.NUMBER },
                          rate: { type: Type.NUMBER },
                          gstRate: { type: Type.NUMBER },
                        },
                      },
                    },
                  },
                },
              },
            }),
            14000
          );
          responseText = (result.text || '{}').trim();
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          if (!isTransientDemandError(err) || i === modelsToTry.length - 1) {
            throw err;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }

      if (lastError) throw lastError;
      const parsed = JSON.parse(responseText) as {
        suggestedNotes?: string;
        items?: Array<{
          description?: string;
          hsnSac?: string;
          unit?: string;
          quantity?: number;
          rate?: number;
          gstRate?: number;
        }>;
      };

      res.json({
        suggestedNotes: typeof parsed.suggestedNotes === 'string' ? parsed.suggestedNotes : '',
        items: Array.isArray(parsed.items)
          ? parsed.items.slice(0, 25).map((item) => ({
              description: String(item.description || 'Tile Laying Work').slice(0, 160),
              hsnSac: String(item.hsnSac || '995433').slice(0, 16),
              unit: String(item.unit || 'Sq.Ft').slice(0, 24),
              quantity: Math.max(0, Number(item.quantity) || 0),
              rate: Math.max(0, Number(item.rate) || 0),
              gstRate: Math.max(0, Math.min(28, Number(item.gstRate ?? 18))),
            }))
          : [],
      });
    } catch (err) {
      const formatted = formatGeminiApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const httpServer = http.createServer(app);
  let viteServerInstance: { close: () => Promise<void> } | null = null;

  if (!isProduction) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const viteReadyPromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: disableHmr ? false : { server: httpServer },
          ws: disableHmr ? false : { server: httpServer },
        },
        appType: 'spa',
      });
      viteServerInstance = vite;
      return vite;
    })();

    viteReadyPromise.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
      process.exit(1);
    });

    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
class ErrorOverlay extends HTMLElement {}
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`);
      });
    }

    app.use(async (req, res, next) => {
      try {
        const vite = await viteReadyPromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(distIndexPath)) {
      console.log('[startup] dist/index.html not found in production mode. Building client bundle...');
      try {
        const { build } = await import('vite');
        await build({ root: __dirname });
      } catch (buildErr) {
        console.error('[startup] Automatic Vite build failed:', buildErr);
      }
    }
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, HOST, () => {
      httpServer.off('error', reject);
      console.log(`AVY INFRA server running at http://${HOST}:${PORT}`);
      resolve();
    });
  });

  const shutdown = () => {
    void (async () => {
      try {
        if (viteServerInstance) {
          await viteServerInstance.close();
        }
      } catch {
        // Ignore shutdown errors
      }
      httpServer.close(() => {
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 1000).unref();
    })();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start AVY INFRA server:', err);
  process.exit(1);
});
