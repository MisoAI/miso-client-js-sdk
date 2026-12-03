import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { shallowEquals, keepIdentity, mergeShallow } from '../src/objects.js';

test('shallowEquals: compares properties by identity', () => {
  const x = {};
  assert.ok(shallowEquals({ a: 1, x }, { a: 1, x }));
  assert.not.ok(shallowEquals({ x }, { x: {} }));
  assert.not.ok(shallowEquals({ a: 1 }, { a: 1, b: 2 }));
});

test('shallowEquals: an absent property equals an undefined one', () => {
  assert.ok(shallowEquals({ a: 1 }, { a: 1, b: undefined }));
});

test('shallowEquals: compares array items by identity', () => {
  const x = {};
  assert.ok(shallowEquals([1, x], [1, x]));
  assert.not.ok(shallowEquals([1, x], [1, {}]));
  assert.not.ok(shallowEquals([1], [1, 2]));
  assert.not.ok(shallowEquals([], {}));
});

test('keepIdentity: keeps the old one if shallowly equal', () => {
  const old = [1, 2];
  assert.is(keepIdentity(old, [1, 2]), old);
  const next = [2, 1];
  assert.is(keepIdentity(old, next), next);
});

test('mergeShallow: returns the base if nothing changes', () => {
  const base = { a: 1, b: 2 };
  assert.is(mergeShallow(base, { a: 1 }), base);
  assert.is(mergeShallow(base, {}), base);
  assert.is(mergeShallow(base, undefined), base);
});

test('mergeShallow: returns the patch if the merge equals it', () => {
  const base = { a: 1 };
  const patch = { a: 2, b: 3 };
  assert.is(mergeShallow(base, patch), patch);
  assert.is(mergeShallow(undefined, patch), patch);
});

test('mergeShallow: merges into a new object otherwise', () => {
  assert.equal(mergeShallow({ a: 1, b: 2 }, { b: 3 }), { a: 1, b: 3 });
});

test('mergeShallow: a property patched as undefined is cleared', () => {
  const merged = mergeShallow({ a: 1, b: 2 }, { b: undefined });
  assert.is(merged.b, undefined);
  assert.is(merged.a, 1);
});

test.run();
