import { DEFAULT_LOGIN_REDIRECT } from '@/lib/routes';

const VALIDATION_ORIGIN = 'https://return.invalid';
// biome-ignore lint/suspicious/noControlCharactersInRegex: URL parsers silently normalize these characters.
const INVALID_CHARACTERS = /[\\\u0000-\u001f\u007f]/;
const AUTH_PATH = /^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})*\/)?auth(?:\/|$)/i;
const ENCODED_BYTES = /(?:%[a-f0-9]{2})+/gi;

/** Accept local destinations only, preserving their query, hash and locale. */
export function getSafeAuthReturnUrl(
  value: unknown,
  fallback: string = DEFAULT_LOGIN_REDIRECT
): string {
  const safeFallback =
    fallback === DEFAULT_LOGIN_REDIRECT
      ? DEFAULT_LOGIN_REDIRECT
      : getSafeAuthReturnUrl(fallback);
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    /%(?![a-f0-9]{2})/i.test(value)
  ) {
    return safeFallback;
  }

  try {
    let decoded = value;
    // Inspect every decoding layer; reject excessive nesting rather than
    // accepting a value that has not been fully checked.
    for (let depth = 0; depth < 16; depth++) {
      if (decoded.startsWith('//') || INVALID_CHARACTERS.test(decoded)) {
        return safeFallback;
      }
      const url = new URL(decoded, VALIDATION_ORIGIN);
      if (
        url.origin !== VALIDATION_ORIGIN ||
        url.pathname.startsWith('//') ||
        AUTH_PATH.test(url.pathname)
      ) {
        return safeFallback;
      }
      const next = decoded.replace(ENCODED_BYTES, (bytes) =>
        decodeURIComponent(bytes)
      );
      if (next === decoded) {
        const original = new URL(value, VALIDATION_ORIGIN);
        return `${original.pathname}${original.search}${original.hash}`;
      }
      decoded = next;
    }
  } catch {
    // Malformed encodings and invalid URLs are not return destinations.
  }
  return safeFallback;
}

/** Use a validated, same-origin absolute URL at the Better Auth boundary. */
export function getAuthCallbackUrl(value: unknown, origin: string): string {
  return new URL(getSafeAuthReturnUrl(value), new URL(origin).origin).href;
}
