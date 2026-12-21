// Professional-English copy audit: no Roman Urdu in user-facing strings,
// notifications, errors, installer text or code comments.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const banned = /\b(karein|karain|nahi|ke liye|chahiye|ho gaya|dabayein|jayega|rakhein|dobara|hamesha|kabhi|chalega|bhejein|sakta hai|mein hai|par hai)\b/i;
let checks = 0; const failures = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|ps1|bat|iss)$/.test(name)) {
      const text = readFileSync(p, 'utf8');
      checks++;
      if (banned.test(text)) failures.push(p);
    }
  }
}
walk(join(root, 'src')); walk(join(root, 'installer'));
if (failures.length) { console.error('Roman Urdu copy found in:', failures.join(', ')); process.exit(1); }
console.log(`Copy audit PASS (${checks} files, professional English only)`);
