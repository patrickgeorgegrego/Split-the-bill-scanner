import multer from 'multer';
import type { AppConfig } from '../config.js';
import { AppError } from '../db/billRepository.js';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/gif',
  'image/tiff',
]);

export function createImageUpload(config: AppConfig): multer.Multer {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype.toLowerCase())) {
        cb(null, true);
        return;
      }
      cb(
        new AppError(
          400,
          'UNSUPPORTED_FILE_TYPE',
          `Unsupported image type "${file.mimetype}". Allowed: JPEG, PNG, WebP, BMP, GIF, TIFF.`,
        ),
      );
    },
  });
}
