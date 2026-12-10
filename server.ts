import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { HostingerMySqlStore } from './server/mysqlDb.ts';
import { createMySqlRouter } from './server/mysqlRoutes.ts';
import { DevSecStore } from './server/devsecStore.ts';
import { createDevSecRouter } from './server/devsecRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || 3000);

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Basic security headers. The DevSec router applies stricter no-cache headers itself.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

const mysqlStore = new HostingerMySqlStore();
const devSecStore = new DevSecStore(__dirname);
app.use('/api/db', createMySqlRouter(mysqlStore, __dirname));
app.use('/api/devsec', createDevSecRouter(devSecStore));

app.get('/api/health', (_req, res) => {
  res.status(200).json({ ok: true, service: 'avy-infra', environment: isProduction ? 'production' : 'development' });
});

app.get('/api/maps/config', (_req, res) => {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ configured: Boolean(apiKey), apiKey });
});

function getGemini(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  return apiKey && apiKey !== 'MY_GEMINI_API_KEY' ? new GoogleGenAI({ apiKey }) : null;
}

function parseImageDataUrl(value: unknown): { mimeType: string; data: string } | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!match) return null;
  const data = match[2].replace(/\s/g, '');
  if (!data || data.length > 9_500_000) return null;
  return { mimeType: match[1].toLowerCase().replace('image/jpg', 'image/jpeg'), data };
}

function extractJson(text: string): any {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

async function generateJson(prompt: string, image?: { mimeType: string; data: string }): Promise<any> {
  const ai = getGemini();
  if (!ai) throw new Error('Gemini is not configured. Add GEMINI_API_KEY in Hostinger environment variables.');
  const parts: any[] = [{ text: prompt }];
  if (image) parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
  const result = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json' },
  });
  const responseText = result.text;
  if (!responseText) throw new Error('Gemini returned an empty response.');
  return extractJson(responseText);
}

app.post('/api/ocr/advance-sheet', async (req: Request, res: Response) => {
  try {
    const image = parseImageDataUrl(req.body?.imageDataUrl);
    if (!image) return res.status(400).json({ error: 'A valid compressed image is required.' });
    const employees = Array.isArray(req.body?.employees) ? req.body.employees.slice(0, 1000) : [];
    const prompt = `Read this handwritten or printed employee advance sheet. Return ONLY valid JSON with this exact shape: {"sheetTitle":"string","detectedDate":"YYYY-MM-DD or empty","rows":[{"rawName":"string","rawEmpCode":"string","amount":0,"categoryText":"string","paymentModeText":"string","date":"YYYY-MM-DD or empty","notes":"string","confidence":"high|medium|low"}]}. Do not invent missing values; use empty strings and 0 when unreadable. Preserve one row per person. Hint date: ${String(req.body?.hintDate || '')}. Known employees for spelling/code matching: ${JSON.stringify(employees)}.`;
    const data = await generateJson(prompt, image);
    return res.json({ sheetTitle: String(data.sheetTitle || 'Extracted Advance Sheet'), detectedDate: String(data.detectedDate || ''), rows: Array.isArray(data.rows) ? data.rows.map((r: any) => ({ rawName: String(r.rawName || ''), rawEmpCode: String(r.rawEmpCode || ''), amount: Number(r.amount) || 0, categoryText: String(r.categoryText || ''), paymentModeText: String(r.paymentModeText || ''), date: String(r.date || ''), notes: String(r.notes || ''), confidence: String(r.confidence || 'low') })) : [] });
  } catch (error) {
    console.error('[OCR advance-sheet]', error instanceof Error ? error.message : 'Unknown error');
    return res.status(503).json({ error: error instanceof Error ? error.message : 'Advance sheet OCR failed.' });
  }
});

app.post('/api/ocr/payment-receipt', async (req: Request, res: Response) => {
  try {
    const image = parseImageDataUrl(req.body?.imageDataUrl);
    if (!image) return res.status(400).json({ error: 'A valid compressed receipt image is required.' });
    const prompt = 'Read this payment screenshot/receipt. Return ONLY valid JSON with keys paymentApp, paymentMode (upi or bank_transfer), transactionId, upiId, amount (number), date, recipientName, senderInfo, statusText, notes. Do not guess; use empty strings or 0 for unreadable fields. Distinguish a UTR/reference/transaction ID from UPI ID.';
    const data = await generateJson(prompt, image);
    return res.json({ paymentApp: String(data.paymentApp || ''), paymentMode: data.paymentMode === 'bank_transfer' ? 'bank_transfer' : 'upi', transactionId: String(data.transactionId || ''), upiId: String(data.upiId || ''), amount: Number(data.amount) || 0, date: String(data.date || ''), recipientName: String(data.recipientName || ''), senderInfo: String(data.senderInfo || ''), statusText: String(data.statusText || ''), notes: String(data.notes || '') });
  } catch (error) {
    console.error('[OCR payment-receipt]', error instanceof Error ? error.message : 'Unknown error');
    return res.status(503).json({ error: error instanceof Error ? error.message : 'Payment receipt OCR failed.' });
  }
});

app.post('/api/billing/draft-items', async (req: Request, res: Response) => {
  try {
    const promptText = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 12000) : '';
    if (!promptText) return res.status(400).json({ error: 'A billing work description is required.' });
    const prompt = `Create a draft Indian construction/tile/granite contracting invoice BOQ. Return ONLY valid JSON: {"items":[{"description":"string","hsnSac":"string","unit":"sq.ft|sq.m|rft|nos|job|kg|day","quantity":0,"rate":0,"gstRate":18}],"suggestedNotes":"string"}. Include reasonable line items only when supported by the scope. Never claim rates are official; use indicative editable estimates. Prompt: ${promptText}. Document type: ${String(req.body?.docType || '')}. Project: ${String(req.body?.projectName || '')}. Tower: ${String(req.body?.towerName || '')}. Client: ${String(req.body?.clientName || '')}.`;
    const data = await generateJson(prompt);
    const items = Array.isArray(data.items) ? data.items.slice(0, 100).map((item: any) => ({ description: String(item.description || '').slice(0, 500), hsnSac: String(item.hsnSac || ''), unit: String(item.unit || 'job'), quantity: Math.max(0, Number(item.quantity) || 0), rate: Math.max(0, Number(item.rate) || 0), gstRate: Math.min(28, Math.max(0, Number(item.gstRate) || 0)) })).filter((item: any) => item.description) : [];
    return res.json({ items, suggestedNotes: String(data.suggestedNotes || '') });
  } catch (error) {
    console.error('[Billing draft-items]', error instanceof Error ? error.message : 'Unknown error');
    return res.status(503).json({ error: error instanceof Error ? error.message : 'Gemini billing draft failed.' });
  }
});

// In development, Vite runs separately. In production, serve the pre-built bundle.
if (isProduction) {
  const distDir = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(distIndexPath)) {
    console.error('[startup] dist/index.html is missing. Run npm run build before npm start.');
    process.exit(1);
  }
  app.use(express.static(distDir, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('manifest.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('manifest.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(distIndexPath);
  });
} else {
  console.log('[AVY Infra] Development server: run Vite separately with npm run dev.');
}

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[AVY Infra] Request error:', err instanceof Error ? err.message : 'Unknown error');
  if (res.headersSent) return;
  res.status(err?.type === 'entity.too.large' ? 413 : 500).json({ error: err?.type === 'entity.too.large' ? 'Request payload is too large.' : 'Internal server error.' });
});

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[AVY Infra] Listening on 0.0.0.0:${port} (${process.env.NODE_ENV || 'development'})`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
