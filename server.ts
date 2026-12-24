import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, mode: 'dev-server' });
  });

  app.post('/api/meetings/analyze-media', (_req: Request, res: Response) => {
    res.status(501).json({
      error:
        'Pemrosesan audio dan AI dijalankan secara native di aplikasi desktop Tauri (Groq Whisper + Groq LLM / llama-server lokal). Jalankan dengan `npm run tauri dev`.',
    });
  });

  app.post('/api/meetings/reanalyze', (_req: Request, res: Response) => {
    res.status(501).json({
      error:
        'Analisis ulang rapat dijalankan secara native di aplikasi desktop Tauri. Jalankan dengan `npm run tauri dev`.',
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build dist tidak ditemukan.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MeetingRecap dev server aktif di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server pengembangan MeetingRecap:', err);
  process.exit(1);
});
