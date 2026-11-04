/**
 * Default max file size, 10MB
 */
export const DEFAULT_MAX_FILE_SIZE = 10 * 1024 * 1024;

/**
 * Max public and private file count per user; -1 means unlimited.
 */
export const DEFAULT_MAX_FILES_PER_USER = -1;

/**
 * Max total bytes of public and private files per user; -1 means unlimited.
 */
export const DEFAULT_MAX_BYTES_PER_USER = -1;

/**
 * Default allowed types, empty = all allowed
 */
export const DEFAULT_ALLOWED_TYPES: string[] = [];

/**
 * Default parent folder for per-user files (e.g. userfiles => userfiles/{userId}/)
 */
export const DEFAULT_USER_FILES_FOLDER = 'userfiles';

/**
 * Default public folder for owned avatars (avatars/{userId}/{uuid}-{filename})
 */
export const DEFAULT_AVATARS_FOLDER = 'avatars';
