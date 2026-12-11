import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import mammoth from 'mammoth';
import { requireAuth } from '../middleware/auth.js';
import { logger } from '../lib/logger.js';
// pdf-parse uses `export =` — use the TypeScript import-equals form in CJS output
import pdfParse = require('pdf-parse');

export const utilRouter: Router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF and DOCX files are supported.'));
    }
  },
});

// POST /api/v1/util/extract-text
// Extracts plain text from a single uploaded PDF or DOCX file.
// Returns up to 5000 chars of the extracted text.
utilRouter.post(
  '/extract-text',
  requireAuth,
  upload.single('file'),
  async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({
        success: false,
        error: { code: 'NO_FILE', message: 'A PDF or DOCX file is required.' },
      });
      return;
    }

    try {
      let text = '';

      if (file.mimetype === 'application/pdf') {
        const result = await pdfParse(file.buffer);
        text = result.text;
      } else {
        const result = await mammoth.extractRawText({ buffer: file.buffer });
        text = result.value;
      }

      // Normalise whitespace and cap at 5000 chars (matches the Gemini prompt limit)
      text = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000);

      res.json({ success: true, data: { text } });
    } catch (err) {
      logger.error({ err, fileName: file.originalname }, 'Text extraction failed');
      res.status(500).json({
        success: false,
        error: { code: 'EXTRACT_ERROR', message: 'Failed to extract text from the file.' },
      });
    }
  },
);
