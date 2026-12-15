import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const { app, db } = createApp(config);

const server = app.listen(config.port, config.host, () => {
  console.log(
    `SplitSnap backend v1.0 listening on http://${config.host}:${config.port} (OCR: ${config.geminiApiKey ? 'gemini' : 'tesseract'})`,
  );
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}, shutting down SplitSnap backend...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
