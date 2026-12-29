// Materialize archived programs only inside an existing test's isolated scope.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export function restoreIfArchived(program, destination) {
  const release = dirname(program);
  if (existsSync(program) || !existsSync(join(release, 'signed-core'))) return false;
  const script = fileURLToPath(new URL('./restore-published-program.ps1', import.meta.url));
  execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script,
    '-Release', release, '-Destination', destination], { windowsHide: true, stdio: 'inherit' });
  return true;
}
