import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLocale } from '@/locale/paraglide/runtime';
import { paraglideMiddleware } from '@/locale/paraglide/server';
import { getTemplate } from '@/mail/render';
import type { EmailTemplate } from '@/mail/types';

const actionUrl =
  'https://example.test/auth/confirm?token=one%2Btwo&callbackURL=%2Fsettings';
const name = 'A <img src=x onerror=alert(1)> & "B"';
const message = 'Hello <script>alert("unsafe")</script> & goodbye.';
const templates = [
  {
    template: 'forgotPassword',
    subject: 'Reset your password',
    body: 'Please click the link below to reset your password.',
    context: { name, url: actionUrl },
    action: true,
  },
  {
    template: 'verifyEmail',
    subject: 'Verify your email',
    body: 'Please click the link below to verify your email address.',
    context: { name, url: actionUrl },
    action: true,
  },
  {
    template: 'deleteAccount',
    subject: 'Confirm account deletion',
    body: 'You requested to permanently delete your account.',
    context: { name, url: actionUrl },
    action: true,
  },
  {
    template: 'subscribeNewsletter',
    subject: 'Thanks for subscribing',
    body: 'Thank you for subscribing to the newsletter.',
    context: {},
    action: false,
  },
  {
    template: 'contactMessage',
    subject: 'Contact Message from Website',
    body: 'Message:',
    context: { name, email: 'sender+tag@example.test', message },
    action: false,
  },
] satisfies Array<{
  template: EmailTemplate;
  subject: string;
  body: string;
  context: Record<string, unknown>;
  action: boolean;
}>;

afterEach(() => vi.unstubAllGlobals());

// Use the installed React Email components, React DOM renderer and generated
// Paraglide messages. Email intentionally stays English in either app locale.
for (const locale of ['en', 'zh'] as const) {
  describe(`real email rendering with app locale ${locale}`, () => {
    it.each(templates)('renders $template safely', async (fixture) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockRejectedValue(
          new Error('Template rendering must not access the network')
        );
      vi.stubGlobal('fetch', fetcher);
      const response = await paraglideMiddleware(
        new Request(`https://example.test/${locale}/settings`),
        async ({ locale: requestLocale }) => {
          expect(requestLocale).toBe(locale);
          expect(getLocale()).toBe(locale);
          return Response.json(await getTemplate(fixture));
        }
      );
      expect(response.status).toBe(200);
      const { html, text, subject } = (await response.json()) as Awaited<
        ReturnType<typeof getTemplate>
      >;

      expect(subject).toBe(fixture.subject);
      expect(html).toMatch(/<html\b[^>]*lang="en"/);
      expect(html).toContain('</html>');
      expect(html).toContain(fixture.body);
      expect(text).toContain(fixture.body);
      expect(text).not.toMatch(/<\/?(?:html|body|table|style)\b/i);
      expect(text).not.toContain('&amp;');
      expect(fetcher).not.toHaveBeenCalled();

      if ('name' in fixture.context) {
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).not.toContain('<img src=x');
        expect(text).toContain(name);
      }
      if (fixture.action) {
        expect(html).toContain(`href="${actionUrl.replaceAll('&', '&amp;')}"`);
      }
      if (fixture.template === 'contactMessage') {
        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;');
        expect(text).toContain(message);
        expect(text).toContain('sender+tag@example.test');
      }
    });
  });
}
