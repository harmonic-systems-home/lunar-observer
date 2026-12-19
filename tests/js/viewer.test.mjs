// The shadow profile (site/viewer.js) on a synthetic image. Run: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { findShadow } from "../../site/viewer.js";

// A bright peak left of x = 100, a shadow 6 px wide from x = 100 to 120 at y = 50, lit ground with a slope beyond.
const soft = (d) => 1 / (1 + Math.exp(-d / 0.6));
const at = (x, y) => {
  if (x < 0 || y < 0 || x > 200 || y > 100) return null;
  const ground = 110 + 0.3 * (x - 120), inShadow = soft(x - 100) * soft(120 - x) * soft(3 - Math.abs(y - 50));
  const peak = 180 * soft(x - 94) * soft(100 - x) * soft(4 - Math.abs(y - 50));
  return Math.max(peak, ground * (1 - inShadow));
};
const ends = (p) => [p.sum[0] + p.summit, p.sum[0] + p.half];

test("the shadow found doesn't depend on how long or how exactly the line was drawn", () => {
  for (const L of [15, 18, 20, 24, 28]) for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2]) {
    const p = findShadow(at, 1, [100 + dx, 50 + dy], [1, 0], L);
    assert.ok(p.ok, `found for L=${L} at ${dx},${dy}`);
    const [s, h] = ends(p);
    assert.ok(Math.abs(s - 100) <= 1 && Math.abs(h - 120) <= 1, `L=${L} ${dx},${dy}: ${s} to ${h}`);
  }
});

test("no shadow on plain ground", () => {
  assert.equal(findShadow(() => 100, 1, [100, 50], [1, 0], 20).ok, false);
});
