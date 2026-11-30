import assert from 'node:assert/strict';
import test from 'node:test';
import { selectRelease } from '../scripts/resolve-version.mjs';

const release = (tag_name) => ({ tag_name, draft: false, prerelease: false });

test('accepts the baseline and numerically newer stable releases', () => {
  for (const version of ['6.0.0', '6.0.1', '6.10.0', '7.0.0']) {
    assert.equal(selectRelease(release(version), '6.0.0'), version);
  }
  assert.equal(selectRelease(release('6.10.0'), '6.9.0'), '6.10.0');
});

test('rejects older releases, prereleases and untrusted version strings', () => {
  for (const version of ['5.9.0', '6.0.0-beta1', 'v6.0.0', '6.0.01', '6.0.0\nbad', null]) {
    assert.throws(() => selectRelease(release(version), '6.0.0'));
  }
  assert.throws(() => selectRelease(release('6.9.0'), '6.10.0'));
  assert.throws(() => selectRelease({ ...release('6.0.1'), prerelease: true }, '6.0.0'));
  assert.throws(() => selectRelease({ ...release('6.0.1'), draft: true }, '6.0.0'));
  assert.throws(() => selectRelease({}, '6.0.0'));
});
