import { existsSync, readFileSync, writeFileSync, renameSync } from 'fs';
import { join } from 'path';
const semver: {
  gt(a: string, b: string): boolean;
  valid(a: string): string | null;
} = require('semver');

// Store outside the renderer: the packaged app may use a different port on every launch.
export function versionNotice(
  userData: string,
  current: string,
  existingLibrary: boolean,
) {
  const path = join(userData, 'last-seen-version.txt');
  let previous = '';
  try {
    if (existsSync(path)) previous = readFileSync(path, 'utf8').trim();
  } catch (error) {
    console.warn('[version]', error);
  }
  let pending = semver.valid(previous)
    ? semver.gt(current, previous)
    : existingLibrary;
  function acknowledge() {
    try {
      writeFileSync(path + '.tmp', current);
      renameSync(path + '.tmp', path);
      pending = false;
    } catch (error) {
      console.warn('[version]', error);
    }
  }
  if (!pending && !semver.valid(previous)) acknowledge();
  return { get: () => (pending ? current : null), acknowledge };
}
