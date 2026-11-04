import { DEFAULT_AVATARS_FOLDER } from './constants';

/**
 * Public folders stay publicly readable. New uploads retain userId scoping
 * and a userFiles ownership record so account deletion can clean them up.
 * Historical untracked objects stay readable; folder membership or an image
 * URL never proves ownership for deletion.
 */
export const PUBLIC_FOLDERS: readonly string[] = [
  DEFAULT_AVATARS_FOLDER,
] as const;

/**
 * Normalize a folder path into safe storage key segments.
 */
export function sanitizeFolder(folder?: string): string | undefined {
  if (!folder) return undefined;

  const segments = folder
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..');

  if (segments.length === 0) return undefined;

  return segments
    .map((segment) => segment.replace(/[^a-zA-Z0-9._-]/g, '-'))
    .join('/');
}

/**
 * Check if a folder uses public visibility; ownership is still user-scoped.
 */
export function isPublicFolder(folder?: string): boolean {
  const normalizedFolder = sanitizeFolder(folder);
  if (!normalizedFolder) return false;
  return PUBLIC_FOLDERS.some(
    (pf) => normalizedFolder === pf || normalizedFolder.startsWith(`${pf}/`)
  );
}
