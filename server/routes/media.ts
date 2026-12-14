import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import type { RektrsDatabase } from '../seed.ts';
import type { BusinessBrandingProfile } from '../../src/types/rektrs.ts';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024; // 2.5 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
});

export type MediaTargetType = 'BUSINESS_LOGO' | 'MENU_ITEM' | 'SUB_RECIPE' | 'CORPORATE_LOGO' | 'GENERAL';

export function detectSafeRasterImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // GIF: GIF87a / GIF89a
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  // WEBP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function validateDataUrlImage(dataUrl: string): { ok: true; cleanDataUrl: string; mime: string } | { ok: false; reason: string } {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec((dataUrl || '').trim());
  if (!m) {
    return { ok: false, reason: 'Only PNG, JPEG, WEBP, or GIF images are allowed.' };
  }
  const b64 = m[2].replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
    return { ok: false, reason: 'Image exceeds 2.5 MB limit or is empty.' };
  }
  const detected = detectSafeRasterImageMime(buf);
  if (!detected) {
    return { ok: false, reason: 'File signature does not match a valid PNG/JPEG/WEBP/GIF image.' };
  }
  return { ok: true, cleanDataUrl: `data:${detected};base64,${buf.toString('base64')}`, mime: detected };
}

export interface MediaRouterDeps {
  getDb: () => RektrsDatabase;
  saveDbAsync: (reason: string) => Promise<unknown>;
  getPublicContext: () => unknown;
  addAudit: (actor: string, role: string, action: string, detail: string, severity?: 'INFO' | 'WARNING' | 'CRITICAL') => void;
}

export function createMediaRouter(deps: MediaRouterDeps): Router {
  const router = Router();
  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');

  router.post(
    '/upload',
    adminOnly,
    (req: Request, res: Response, next) => {
      const ct = (req.headers['content-type'] || '').toLowerCase();
      if (ct.includes('multipart/form-data')) {
        upload.single('file')(req, res, (err) => {
          if (err) {
            res.status(400).json({
              error: 'MEDIA_UPLOAD_ERROR',
              message: err instanceof Error ? err.message : 'Image upload failed (max 2.5 MB).',
            });
            return;
          }
          next();
        });
      } else {
        next();
      }
    },
    async (req: AuthedRequest, res: Response) => {
      const body = (req.body || {}) as {
        targetType?: MediaTargetType;
        targetId?: string;
        dataUrl?: string;
      };
      const targetType: MediaTargetType = body.targetType || 'GENERAL';
      const targetId = String(body.targetId || '').trim();

      let cleanDataUrl = '';
      let mime = '';

      const file = (req as Request & { file?: Express.Multer.File }).file;
      if (file) {
        if (!ALLOWED_IMAGE_MIMES.has(file.mimetype.toLowerCase())) {
          res.status(400).json({ error: 'UNSUPPORTED_IMAGE_TYPE', message: 'Only PNG, JPEG, WEBP, or GIF images are allowed.' });
          return;
        }
        const detected = detectSafeRasterImageMime(file.buffer);
        if (!detected) {
          res.status(400).json({ error: 'INVALID_IMAGE_SIGNATURE', message: 'Uploaded file is not a valid raster image.' });
          return;
        }
        mime = detected;
        cleanDataUrl = `data:${detected};base64,${file.buffer.toString('base64')}`;
      } else if (body.dataUrl) {
        const checked = validateDataUrlImage(body.dataUrl);
        if (!checked.ok) {
          res.status(400).json({ error: 'INVALID_IMAGE_DATA', message: checked.reason });
          return;
        }
        mime = checked.mime;
        cleanDataUrl = checked.cleanDataUrl;
      } else {
        res.status(400).json({ error: 'IMAGE_REQUIRED', message: 'Provide an image file or base64 dataUrl.' });
        return;
      }

      const db = deps.getDb();
      let updatedLabel: string = targetType;

      if (targetType === 'BUSINESS_LOGO') {
        const dbWithProfile = db as RektrsDatabase & { businessProfile?: BusinessBrandingProfile };
        dbWithProfile.businessProfile = {
          ...(dbWithProfile.businessProfile || {
            businessName: db.branchName || 'Zill Bill Restaurant',
            logoDataUrl: '',
            ntn: '',
            strn: '',
            posRegistrationId: '',
            receiptFooter: 'Thank you for dining with us!',
            invoicePrefix: 'ZB',
            bilingualUrdu: true,
            cashTaxBps: db.taxConfig?.cashTaxBps ?? 1600,
            digitalTaxBps: db.taxConfig?.digitalTaxBps ?? 500,
            taxAuthority: db.taxConfig?.taxAuthority ?? 'PRA Punjab',
            updatedAt: new Date().toISOString(),
          }),
          logoDataUrl: cleanDataUrl,
          updatedAt: new Date().toISOString(),
        };
        updatedLabel = 'Business & Receipt Logo';
      } else if (targetType === 'MENU_ITEM') {
        const item = db.catalog.find((m) => m.id === targetId || m.code === targetId);
        if (!item) {
          res.status(404).json({ error: 'MENU_ITEM_NOT_FOUND', message: 'Menu item not found.' });
          return;
        }
        item.imageUrl = cleanDataUrl;
        updatedLabel = `Menu Item "${item.name}"`;
      } else if (targetType === 'SUB_RECIPE') {
        const sub = (db.subRecipes || []).find((s) => s.id === targetId || s.code === targetId);
        if (!sub) {
          res.status(404).json({ error: 'SUB_RECIPE_NOT_FOUND', message: 'Sub-recipe batch not found.' });
          return;
        }
        sub.imageUrl = cleanDataUrl;
        updatedLabel = `Sub-Recipe "${sub.name}"`;
      } else if (targetType === 'CORPORATE_LOGO') {
        const corp = (db.corporates || []).find((c) => c.id === targetId);
        if (!corp) {
          res.status(404).json({ error: 'CORPORATE_NOT_FOUND', message: 'Corporate client not found.' });
          return;
        }
        corp.logoUrl = cleanDataUrl;
        updatedLabel = `Corporate Client "${corp.companyName}"`;
      }

      deps.addAudit(
        req.sessionUser?.name || 'Owner',
        req.sessionUser?.role || 'OWNER',
        'MEDIA_IMAGE_UPLOADED',
        `Uploaded ${mime} image for ${updatedLabel}.`,
        'INFO'
      );
      await deps.saveDbAsync('MEDIA_IMAGE_UPLOADED');

      res.json({
        ok: true,
        imageUrl: cleanDataUrl,
        mime,
        targetType,
        targetId: targetId || null,
        context: deps.getPublicContext(),
      });
    }
  );

  return router;
}
