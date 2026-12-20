const privateNames = new Set(['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', '.netrc', '.npmrc', '.aws', '.ssh']);
const ignoredSegments = new Set([
  '.git', 'node_modules', '__pycache__', '.venv', 'venv', '.pytest_cache',
  '.mypy_cache', 'dist', 'build', '.next', 'coverage', '.cache', '__macosx',
]);

export function isExcludedSourcePath(path: string): boolean {
  const parts = path.replaceAll('\\', '/').toLowerCase().split('/').filter(Boolean);
  return parts.some(part => part === '..' || part === '.env' || part.startsWith('.env.') ||
    privateNames.has(part) || ignoredSegments.has(part)) || /\.(pem|key|p12|pfx|jks|kdbx)$/i.test(path);
}
