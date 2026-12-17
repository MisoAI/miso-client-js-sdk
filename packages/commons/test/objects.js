import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { shallowEquals, keepIdentity, keepDeepIdentity, mergeShallow } from '../src/objects.js';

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

test('keepDeepIdentity: keeps the old one if deeply equal', () => {
  const old = { a: [1, { b: 2 }], c: 'x' };
  assert.is(keepDeepIdentity(old, { a: [1, { b: 2 }], c: 'x' }), old);
  assert.is(keepDeepIdentity(old, { a: [1, { b: 2 }], c: 'x', d: undefined }), old);
});

test('keepDeepIdentity: a changed value shares its unchanged parts', () => {
  const old = { a: [1, { b: 2 }], c: { d: 3 }, e: 'x' };
  const next = { a: [1, { b: 2 }], c: { d: 4 }, e: 'x' };
  const kept = keepDeepIdentity(old, next);
  assert.equal(kept, next);
  assert.is.not(kept, old);
  assert.is(kept.a, old.a);
  assert.is.not(kept.c, old.c);
});

test('keepDeepIdentity: returns the next one if nothing in it is kept', () => {
  const next = { a: [3], c: 'y' };
  assert.is(keepDeepIdentity({ a: [1], c: 'x' }, next), next);
  assert.is(keepDeepIdentity(undefined, next), next);
});

test('keepDeepIdentity: arrays by index, of any length', () => {
  const item = { id: 1 };
  const old = [item, { id: 2 }];
  const kept = keepDeepIdentity(old, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.is(kept[0], item);
  assert.is(kept[1], old[1]);
  assert.equal(kept[2], { id: 3 });
});

test('keepDeepIdentity: class instances are compared by identity only', () => {
  const next = { at: new Date(0) };
  assert.is(keepDeepIdentity({ at: new Date(0) }, next), next);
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
