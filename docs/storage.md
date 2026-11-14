# Storage module

The storage module provides file upload, download, and delete using **Cloudflare R2** via the Worker bucket binding. No environment variables are required for storage (see [Env](./env.md) for project env overview). No S3 SDK or third-party storage library is used—only the [Cloudflare R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/). It powers avatar uploads (Settings → Profile) and private user files (Settings → Files).

## Enabling storage (3 steps)

1. **Create the R2 bucket** (once per environment):

   ```bash
   pnpm exec cf r2 buckets create --name <BUCKET_NAME>
   ```

   Use the same name as `worker.env.BUCKET.name` in `cloudflare.config.ts` (for example,
   `your-project-storage`).

2. **Configure the bucket in `cloudflare.config.ts`**:

   ```ts
   // Inside worker.env; import bindings from 'cf/config'.
   BUCKET: bindings.r2({ name: 'your-project-storage' }),
   ```

   The Worker receives the bucket as `env.BUCKET`. No extra env vars are required for upload/serve.

3. **Enable storage in website config** (`src/config/website.ts`):

   ```ts
   storage: {
     enable: true,
     provider: 'r2',
     maxFileSize: DEFAULT_MAX_FILE_SIZE,       // 10MB
     allowedTypes: DEFAULT_ALLOWED_TYPES,      // [] = all types allowed
     userFilesFolder: DEFAULT_USER_FILES_FOLDER, // 'userfiles'
   },
   ```

   Returned file URLs use the same-origin proxy `/api/storage/file?key=...`.

## Directory structure

```
src/storage/
├── index.ts           # getStorageProvider, uploadFile, deleteFile, downloadFile, getFileInfo, getFile, listUserFiles
├── constants.ts       # DEFAULT_MAX_FILE_SIZE, DEFAULT_ALLOWED_TYPES, DEFAULT_USER_FILES_FOLDER, DEFAULT_AVATARS_FOLDER
├── utils.ts           # PUBLIC_FOLDERS, sanitizeFolder, isPublicFolder
├── types.ts           # StorageProvider, R2BucketInterface, UploadFileResult, errors
└── provider/
    └── r2.ts          # R2Provider (validation, upload, delete, download, list, …)
```

## Configuration

- **websiteConfig.storage** (`src/config/website.ts`)
  - `enable`: Hides the avatar upload card when false. The file server functions and `/api/storage/file` route do **not** check this flag; remove or guard them if you need storage fully off.
  - `provider`: `'r2'`.
  - `maxFileSize`: Max file size in bytes. Default `DEFAULT_MAX_FILE_SIZE` (10MB).
  - `allowedTypes`: Allowed file **extensions**, with or without a leading dot (e.g. `['.jpg', '.png', 'webp']`). Only the extension is compared, so MIME entries such as `'image/webp'` never match. Empty list (default) allows every type.
  - `userFilesFolder`: Parent folder for private per-user files. Default `'userfiles'`.

- **cloudflare.config.ts**
  - `worker.env.BUCKET: bindings.r2({ name })`: Bind the R2 bucket. `R2Provider` reads `env.BUCKET` and throws `ConfigurationError` when it is missing.

## Keys, folders, and visibility

- **Public folders** (`PUBLIC_FOLDERS` in `utils.ts`, currently `['avatars']`): new application uploads are public but user-scoped, with ownership recorded in `user_files`. Key: `avatars/<userId>/<uuid>-<filename>`. Historical untracked keys remain readable for compatibility.
- **Private files**: scoped by user and recorded in the `user_files` table. Key: `<userFilesFolder>/<userId>/<uuid>-<filename>`, or `<folder>/<userId>/<uuid>-<filename>` when a non-public folder is passed.
- **Sanitization**:
  - `sanitizeFolder` splits on `/`, drops empty, `.`, and `..` segments, and replaces characters outside `[a-zA-Z0-9._-]` with `-`. It applies to both `userFilesFolder` and per-upload folders.
  - Filenames are sanitized to `[a-zA-Z0-9._-]` (others become `_`) and truncated to 255 characters.

To add another public folder (e.g. product images), add its prefix to `PUBLIC_FOLDERS`.

## Upload validation

Before TanStack Start parses multipart form data, the Worker counts actual request
bytes as they are read. The total body limit is `storage.maxFileSize` (default
10 MiB) plus 64 KiB for multipart boundaries, fields and server-function context.
A declared oversized Content-Length is rejected without reading; missing or
understated lengths still cannot bypass the streamed byte count. Exceeding the
limit cancels reading and returns HTTP 413 before the upload handler runs.

The parser still materializes a bounded FormData body; this is not direct
streaming from the client to R2. The upload handler passes the resulting File to
the storage provider without an additional arrayBuffer/Buffer copy. The provider
continues to enforce the exact per-file limit before writing to R2.

`R2Provider.uploadFile` rejects an upload when:

- the size exceeds `maxFileSize` (`FILE_TOO_LARGE`);
- `allowedTypes` is non-empty and the extension is not listed (`INVALID_FILE_TYPE`);
- the declared content type is a known MIME type whose extensions don't match the filename (`CONTENT_TYPE_MISMATCH`), e.g. `text/plain` with `.jpg`;
- the content type is `text/html`, `application/javascript`, `text/javascript`, `application/x-httpd-php`, or `application/xhtml+xml` (`DANGEROUS_CONTENT_TYPE`). This check runs regardless of the filename, so an extensionless upload cannot bypass it.

## File ownership

The authenticated upload handler records every upload, public avatars included,
in `user_files` with its owner. Only the owner can delete a file, and the row is
removed only after R2 deletion succeeds. Uploading an avatar invalidates the
Files query so the new file appears there.

There are no per-user file-count or total-byte quotas; only the per-file
`maxFileSize` limit applies. See
[Implementation decisions](./others/implementation-decisions.md).

Historical public objects without owner rows are not listed in Files. Backfill
only verified ownership; an editable avatar URL is not evidence. Custom features
using low-level storage calls must also persist ownership.

## Core API (server, `@/storage`)

- **uploadFile(file, filename, contentType, options?)**
  - `options`: `{ folder?, userId?, requestOrigin? }`.
  - Returns `UploadFileResult { url, key, metadata? }`. `metadata` (id, filename, originalName, contentType, size, r2Key, uploadedAt) is present only when `userId` is passed. `url` is `${requestOrigin}/api/storage/file?key=...`, or the bare key when `requestOrigin` is omitted.
- **deleteFile(key)** — deletes the object from R2.
- **getFile(key)**, **downloadFile(key)**, **getFileInfo(key)** — read an object and its metadata.
- **listUserFiles(userId, { limit?, cursor? })** — lists R2 objects for a user. Not used by the UI, which lists from D1 instead.
- **getStorageProvider()** — lazily creates the configured provider.

## Server functions (`src/api/user-files.ts`)

All use `authApiMiddleware`.

- **uploadUserFile** — accepts `FormData` (`file`, optional `folder`, `isPublic`, `description`).
  - All uploads are user-scoped and insert a `userFiles` ownership row. Public-folder uploads set `isPublic = true`; other uploads use the requested visibility.
  - If the ownership insert fails, the handler attempts to remove the uploaded R2 object.
  - Storage errors are rethrown as `Error(message)`; other failures become a generic upload error.
  - Passes the parsed `File` directly to the provider, avoiding an extra full-file buffer allocation.
- **listUserFiles** — `{ pageIndex, pageSize ≤ 100 }`; pages through the user's `userFiles` rows (newest first) and returns `{ items, total }`.
- **deleteUserFile** — `{ id }`; looks up the user's `userFiles` row, deletes the R2 object, then deletes the row. New avatars also have ownership rows and can be deleted this way; historical untracked avatars cannot.

## Client hooks (`src/hooks/use-user-files.ts`)

- **useUploadUserAvatar()** — uploads with `folder: 'avatars'`; returns `{ url, key }`.
- **useUploadUserFile()** — uploads a private file (no folder, so `userFilesFolder` is used) with optional `isPublic` and `description`.
- **useUserFiles(pageIndex, pageSize)** / **useDeleteUserFile()** — list and delete via the server functions above; mutations invalidate the files query.

## API route: `GET /api/storage/file?key=...`

`src/routes/api/storage/file.ts` streams an object from R2:

| Condition | Response |
|-----------|----------|
| Missing key or key contains `..` | `400` |
| No `userFiles` record and key is not in a public folder | `404` |
| Record with `isPublic` not true, and the requester is not the owner | `403` |
| Object not found in R2 | `404` |
| Bucket binding missing | `503` |

Records with `isPublic = true` and public-folder keys are served without a session.

Response headers:

- `Cache-Control: public, max-age=31536000, immutable` for public files, `private, no-store` otherwise.
- `X-Content-Type-Options: nosniff` always.
- `Content-Disposition: attachment` for any type outside the inline allow-list (`image/jpeg`, `image/png`, `image/gif`, `image/webp`, `image/bmp`, `image/x-icon`, `application/pdf`), to prevent stored XSS. SVG is deliberately **not** inline: an SVG can carry script, so it is served as a download even though uploads accept `image/svg+xml`.

## Consumers

- **Settings → Profile** (`UpdateAvatarCard`): When `websiteConfig.storage.enable` is true, the user can upload an avatar; the client uses `useUploadUserAvatar()` and then updates `user.image` with the returned URL. Replaced avatars are not deleted from R2.
- **Settings → Files** (`src/components/settings/files/`): list, upload, and delete via the server functions above.

## Database

User upload metadata lives in the `user_files` table (`src/db/app.schema.ts`): `id`, `userId` (cascade delete), `filename`, `originalName`, `contentType`, `size`, `r2Key`, `isPublic`, `description`, `createdAt`, `updatedAt`. New avatars have ownership rows with `isPublic = true`; their display URLs are also stored in `user.image` (Better Auth). The editable image URL is never proof of ownership. See [DB](./db.md).

## Notes

- The R2 bucket is provided by the Worker binding only; no S3-style credentials or endpoint are used.
- Historical public objects without ownership records need a verified inventory before removal. Deleted origin objects may still have cached public copies.
- Low-level `@/storage` calls return metadata but do not persist ownership. Application features should use the authenticated server functions or provide equivalent lifecycle handling.
