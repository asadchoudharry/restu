import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { detectSafeRasterImageMime, validateDataUrlImage } from '../server/routes/media.ts';

describe('Phase 9 — Media Upload Vault, Receipt Logo & Isolated Document Print Engine', () => {
  it('detects valid PNG/JPEG/WEBP magic bytes and rejects spoofed or SVG payloads', () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    assert.equal(detectSafeRasterImageMime(pngBuf), 'image/png');

    const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    assert.equal(detectSafeRasterImageMime(jpegBuf), 'image/jpeg');

    const svgSpoof = Buffer.from('<svg onload="alert(1)"></svg>', 'utf8');
    assert.equal(detectSafeRasterImageMime(svgSpoof), null);

    const validPngDataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;
    const resOk = validateDataUrlImage(validPngDataUrl);
    assert.equal(resOk.ok, true);

    const spoofDataUrl = `data:image/png;base64,${svgSpoof.toString('base64')}`;
    const resBad = validateDataUrlImage(spoofDataUrl);
    assert.equal(resBad.ok, false);
  });

  it('mounts /api/v1/media and replaces raw window.print() with isolated document printing across all report & receipt surfaces', () => {
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert.ok(serverSrc.includes("'/api/v1/media'"));

    const printFiles = [
      'src/components/AccountingAndReportsPanel.tsx',
      'src/components/OwnerBusinessAndExportsView.tsx',
      'src/components/CustomerKhataDrawers.tsx',
      'src/components/DeliveryAndMandiView.tsx',
      'src/zb-site/components/dashboard/BillingAndSlipsPanel.tsx',
    ];
    for (const rel of printFiles) {
      const src = fs.readFileSync(path.resolve(rel), 'utf8');
      assert.ok(src.includes('printElementInIsolation'), `${rel} must use printElementInIsolation`);
      assert.ok(!src.includes('window.print()'), `${rel} must not call raw window.print()`);
    }

    const bomSrc = fs.readFileSync(path.resolve('src/components/SmartRecipeBomTagger.tsx'), 'utf8');
    assert.ok(bomSrc.includes('/api/v1/media/upload'));
    assert.ok(bomSrc.includes('Upload Dish Photo'));
  });
});
