import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { resolveConfig } from '../host/util.js';

test('advisor workspace path is trimmed, resolved and must be a non-root absolute directory', () => {
  assert.equal(resolveConfig({ advisorWorkspacePath: ' /tmp/x ' }).advisorWorkspacePath, '/tmp/x');
  assert.equal(resolveConfig({ advisorWorkspacePath: '/tmp/x/' }).advisorWorkspacePath, '/tmp/x');
  assert.equal(resolveConfig({ advisorWorkspacePath: '/tmp/x/a/../b' }).advisorWorkspacePath, '/tmp/x/b');
  assert.equal(resolveConfig({}).advisorWorkspacePath, undefined);
  assert.equal(resolveConfig({ advisorWorkspacePath: '' }).advisorWorkspacePath, undefined);
  assert.equal(resolveConfig({ advisorWorkspacePath: undefined }).advisorWorkspacePath, undefined);
  assert.throws(() => resolveConfig({ advisorWorkspacePath: '/' }), /narrower than the filesystem root/);
  assert.throws(() => resolveConfig({ advisorWorkspacePath: 'relative/path' }), /absolute directory path/);
  assert.throws(() => resolveConfig({ advisorWorkspacePath: '/tmp/\0bad' }), /absolute directory path/);
  assert.throws(() => resolveConfig({ advisorWorkspacePath: '   ' }), /absolute directory path/);
  assert.throws(() => resolveConfig({ advisorWorkspacePath: null }), /absolute directory path/);
  assert.throws(() => resolveConfig({ advisorWorkspacePath: 42 }), /absolute directory path/);
  assert.equal(path.isAbsolute(resolveConfig({ advisorWorkspacePath: '/tmp/x' }).advisorWorkspacePath), true);
});
