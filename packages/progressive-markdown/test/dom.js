import { parseHTML } from 'linkedom';

const { document } = parseHTML('<!doctype html><html><body></body></html>');

// a detached element, so that it has no parent
export function createElement() {
  return document.createElement('div');
}
