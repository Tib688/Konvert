import { test } from 'node:test';
import assert from 'node:assert/strict';
import limit from './lib/limit.js';

test('a burst is stopped, then forgiven', () => {
  const t = 1e12;
  for (let i = 0; i < 10; i++) assert.ok(limit.allow('a', 10, 1000, t + i));
  assert.equal(limit.allow('a', 10, 1000, t + 20), false);
  assert.ok(limit.allow('b', 10, 1000, t + 20), 'someone else is not slowed down');
  assert.ok(limit.allow('a', 10, 1000, t + 2000));
});
