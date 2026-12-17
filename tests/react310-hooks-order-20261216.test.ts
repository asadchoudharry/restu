import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression: React error #310 ("rendered more hooks than during the
// previous render") crashed the owner terminal into Terminal Recovery
// Mode. Cause: the enabledFeatureIds useState/useEffect were declared
// AFTER the loading / lock-screen early returns in App, so the hook
// count changed the moment the session context loaded. Every hook in
// App must be declared before the first early return.
test('App hooks all run before the loading/lock-screen early returns', () => {
  const src = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const appStart = src.indexOf('export default function App');
  const appEnd = src.indexOf('const SidebarBtn');
  const app = src.slice(appStart, appEnd);
  const firstEarlyReturn = app.indexOf('if (isStandalonePoleDisplay)');
  assert.ok(firstEarlyReturn > 0, 'early return marker found');
  const after = app.slice(firstEarlyReturn);
  const hookAfter = after.match(/\b(useState|useEffect|useMemo|useCallback|useRef|useContext|useReducer)\s*\(/);
  assert.equal(hookAfter, null, `hook declared after early return: ${hookAfter?.[0]}`);
  assert.ok(
    app.indexOf('enabledFeatureIds') < firstEarlyReturn,
    'enabledFeatureIds hook must be before the early returns',
  );
});
