import {
  getAuthCallbackUrl,
  getSafeAuthReturnUrl,
} from '@/lib/auth-return-url';
import { withRequestBodyLimit } from '@/lib/request-body';
import { DEFAULT_LOGIN_REDIRECT, Routes } from '@/lib/routes';

const MAX_AUTH_FORM_BYTES = 16 * 1024;
const MIN_PASSWORD_LENGTH = 8;

const FORWARDED_AUTH_HEADERS = [
  'origin',
  'referer',
  'cookie',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
  'user-agent',
  'accept-language',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'cf-connecting-ip',
] as const;

const CSRF_ERROR_CODES = new Set([
  'INVALID_ORIGIN',
  'MISSING_OR_NULL_ORIGIN',
  'CROSS_SITE_NAVIGATION_LOGIN_BLOCKED',
]);

interface AuthFormHandlerDeps {
  authHandler: (request: Request) => Promise<Response> | Response;
  getLocalizedPath: (path: string) => string;
  isCredentialAuthEnabled: () => boolean;
}

function noStoreResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function getSetCookies(headers: Headers): string[] {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function seeOther(
  location: string,
  setCookies: readonly string[] = []
): Response {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'no-store',
  });
  for (const cookie of setCookies) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(null, { status: 303, headers });
}

export function isSameOriginFormPost(request: Request): boolean {
  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin') {
    return false;
  }

  const originHeader = request.headers.get('origin')?.trim();
  if (originHeader) {
    if (originHeader === 'null') return false;
    try {
      return new URL(originHeader).origin === requestOrigin;
    } catch {
      return false;
    }
  }

  const refererHeader = request.headers.get('referer')?.trim();
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin === requestOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

function isSupportedFormContentType(request: Request): boolean {
  const contentType = request.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  return (
    contentType === 'application/x-www-form-urlencoded' ||
    contentType === 'multipart/form-data'
  );
}

function getFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function normalizeErrorCode(code: unknown): string {
  if (typeof code !== 'string') return 'invalid_callback_request';
  const normalized = code.trim().toLowerCase();
  return /^[a-z0-9_'-]{1,80}$/.test(normalized)
    ? normalized
    : 'invalid_callback_request';
}

function buildFormRedirectLocation(
  routePath: string,
  defaultDestination: string,
  safeReturnUrl: string,
  params: { error?: string; status?: 'check_email' }
): string {
  const search = new URLSearchParams();
  if (safeReturnUrl !== defaultDestination) {
    search.set('callbackUrl', safeReturnUrl);
  }
  if (params.error) {
    search.set('error', params.error);
  }
  if (params.status) {
    search.set('status', params.status);
  }
  const query = search.toString();
  return query ? `${routePath}?${query}` : routePath;
}

function createAuthApiRequest(
  request: Request,
  endpointPath: string,
  payload: Record<string, string>
): Request {
  const headers = new Headers({
    'content-type': 'application/json',
    accept: 'application/json',
  });
  for (const name of FORWARDED_AUTH_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return new Request(new URL(endpointPath, request.url), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

async function parseJsonSafe(
  response: Response
): Promise<Record<string, unknown> | null> {
  try {
    const data = await response.json();
    return data && typeof data === 'object'
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function createAuthFormHandlers(deps: AuthFormHandlerDeps) {
  const resolveFormSubmission = async (
    request: Request,
    route: typeof Routes.Login | typeof Routes.Register,
    disabledErrorCode: string,
    process: (ctx: {
      formData: FormData;
      routePath: string;
      defaultDestination: string;
      safeReturnUrl: string;
      callbackURL: string;
      requestOrigin: string;
    }) => Promise<Response>
  ): Promise<Response> => {
    if (!isSameOriginFormPost(request)) {
      return noStoreResponse(403, 'Forbidden');
    }
    if (!isSupportedFormContentType(request)) {
      return noStoreResponse(415, 'Unsupported Media Type');
    }

    return withRequestBodyLimit(
      request,
      MAX_AUTH_FORM_BYTES,
      async (boundedRequest) => {
        let formData: FormData;
        try {
          formData = await boundedRequest.formData();
        } catch {
          return noStoreResponse(400, 'Invalid form submission');
        }

        const requestUrl = new URL(request.url);
        const routePath = deps.getLocalizedPath(route);
        const defaultDestination = deps.getLocalizedPath(
          DEFAULT_LOGIN_REDIRECT
        );
        const rawCallbackUrl =
          formData.get('callbackUrl') ??
          requestUrl.searchParams.get('callbackUrl');
        const safeReturnUrl = getSafeAuthReturnUrl(
          typeof rawCallbackUrl === 'string' ? rawCallbackUrl : undefined,
          defaultDestination
        );

        if (!deps.isCredentialAuthEnabled()) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: disabledErrorCode }
            )
          );
        }

        const callbackURL = getAuthCallbackUrl(
          safeReturnUrl,
          requestUrl.origin
        );
        return process({
          formData,
          routePath,
          defaultDestination,
          safeReturnUrl,
          callbackURL,
          requestOrigin: requestUrl.origin,
        });
      }
    );
  };

  const handleLoginFormPost = (request: Request): Promise<Response> =>
    resolveFormSubmission(
      request,
      Routes.Login,
      'email_password_disabled',
      async ({
        formData,
        routePath,
        defaultDestination,
        safeReturnUrl,
        callbackURL,
      }) => {
        const email = getFormString(formData, 'email').trim();
        const password = getFormString(formData, 'password');

        if (!email) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: 'invalid_email' }
            )
          );
        }
        if (!password) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: 'password_required' }
            )
          );
        }

        const authResponse = await deps.authHandler(
          createAuthApiRequest(request, '/api/auth/sign-in/email', {
            email,
            password,
            callbackURL,
          })
        );

        if (authResponse.ok) {
          return seeOther(safeReturnUrl, getSetCookies(authResponse.headers));
        }

        const body = await parseJsonSafe(authResponse);
        if (
          authResponse.status === 403 &&
          typeof body?.code === 'string' &&
          CSRF_ERROR_CODES.has(body.code.toUpperCase())
        ) {
          return noStoreResponse(403, 'Forbidden');
        }

        return seeOther(
          buildFormRedirectLocation(
            routePath,
            defaultDestination,
            safeReturnUrl,
            { error: normalizeErrorCode(body?.code) }
          )
        );
      }
    );

  const handleRegisterFormPost = (request: Request): Promise<Response> =>
    resolveFormSubmission(
      request,
      Routes.Register,
      'email_password_sign_up_disabled',
      async ({
        formData,
        routePath,
        defaultDestination,
        safeReturnUrl,
        callbackURL,
      }) => {
        const name = getFormString(formData, 'name').trim();
        const email = getFormString(formData, 'email').trim();
        const password = getFormString(formData, 'password');

        if (!name) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: 'name_required' }
            )
          );
        }
        if (!email) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: 'invalid_email' }
            )
          );
        }
        if (!password) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: 'password_required' }
            )
          );
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { error: 'password_too_short' }
            )
          );
        }

        const authResponse = await deps.authHandler(
          createAuthApiRequest(request, '/api/auth/sign-up/email', {
            name,
            email,
            password,
            callbackURL,
          })
        );

        const body = await parseJsonSafe(authResponse);
        if (authResponse.ok) {
          const setCookies = getSetCookies(authResponse.headers);
          if (typeof body?.token === 'string' && body.token.length > 0) {
            return seeOther(safeReturnUrl, setCookies);
          }
          return seeOther(
            buildFormRedirectLocation(
              routePath,
              defaultDestination,
              safeReturnUrl,
              { status: 'check_email' }
            ),
            setCookies
          );
        }

        if (
          authResponse.status === 403 &&
          typeof body?.code === 'string' &&
          CSRF_ERROR_CODES.has(body.code.toUpperCase())
        ) {
          return noStoreResponse(403, 'Forbidden');
        }

        return seeOther(
          buildFormRedirectLocation(
            routePath,
            defaultDestination,
            safeReturnUrl,
            { error: normalizeErrorCode(body?.code) }
          )
        );
      }
    );

  return {
    handleLoginFormPost,
    handleRegisterFormPost,
  };
}
