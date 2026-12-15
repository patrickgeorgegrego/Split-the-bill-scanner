import { Router } from 'express';
import type { AppConfig } from '../config.js';

export function createHealthRouter(config: AppConfig): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      data: {
        status: 'healthy',
        service: 'splitsnap-backend',
        version: '1.0.0',
        currency: 'INR',
        ocrEngine: config.geminiApiKey ? 'gemini' : 'tesseract',
        timestamp: new Date().toISOString(),
      },
    });
  });

  return router;
}
