import cors from 'cors';
import express, { type Express } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from './config.js';
import { BillRepository } from './db/billRepository.js';
import { createDatabase } from './db/database.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createImageUpload } from './middleware/upload.js';
import { createBillRouter } from './routes/billRoutes.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createReceiptRouter } from './routes/receiptRoutes.js';
import { createUpiRouter } from './routes/upiRoutes.js';

export interface AppContext {
  app: Express;
  db: DatabaseSync;
  repo: BillRepository;
  config: AppConfig;
}

export function createApp(config: AppConfig): AppContext {
  const app = express();
  const db = createDatabase(config.databasePath);
  const repo = new BillRepository(db);
  const upload = createImageUpload(config);

  app.use(
    cors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.use(express.json({ limit: '15mb' }));

  app.use('/api', createHealthRouter(config));
  app.use('/api/receipts', createReceiptRouter(config, repo, upload));
  app.use('/api/upi', createUpiRouter(upload));
  app.use('/api', createBillRouter(repo, upload));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, db, repo, config };
}
