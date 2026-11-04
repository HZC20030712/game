import { expect, test } from '@playwright/test';
import { DEFAULT_MAX_FILE_SIZE } from '../../../src/storage/constants';
import { MULTIPART_OVERHEAD_BYTES } from '../../../src/lib/request-body';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

test('limits streamed upload bodies and keeps normal uploads working', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  try {
    await loginByForm(page, user);
    await page.goto('/settings/files');
    const upload = async (name: string) => {
      await page.getByTestId('file-upload-trigger').click();
      await page.locator('#file-input').setInputFiles({
        name,
        mimeType: 'text/plain',
        buffer: Buffer.from('small file'),
      });
      const sent = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'POST' && outgoing.url().includes('/_serverFn/')
      );
      await page.getByTestId('file-upload-submit').click();
      const outgoing = await sent;
      await expect(
        page.getByRole('row').filter({ hasText: name })
      ).toBeVisible();
      return outgoing;
    };
    const outgoing = await upload('e2e-upload-before.txt');
    const headers = await outgoing.allHeaders();
    delete headers['content-length'];
    delete headers['content-type'];
    delete headers.host;
    const oversizedName = 'e2e-oversized-upload.txt';
    const form = new FormData();
    form.set(
      'file',
      new File(
        [new Uint8Array(DEFAULT_MAX_FILE_SIZE + MULTIPART_OVERHEAD_BYTES + 1)],
        oversizedName,
        { type: 'text/plain' }
      )
    );
    const encoded = new Request(outgoing.url(), { method: 'POST', body: form });
    const streamedInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': encoded.headers.get('content-type')!,
      },
      body: encoded.body,
      duplex: 'half',
    };
    // Supplying a Web Stream makes Node fetch send chunked data without a
    // Content-Length, exercising the actual Worker reader, not header rejection.
    const rejected = await fetch(outgoing.url(), streamedInit);
    expect(rejected.status).toBe(413);
    await rejected.arrayBuffer();

    await page.reload();
    await expect(
      page.getByRole('row').filter({ hasText: oversizedName })
    ).toHaveCount(0);
    await upload('e2e-upload-after.txt');
    const row = page
      .getByRole('row')
      .filter({ hasText: 'e2e-upload-after.txt' });
    const url = await row.locator('a[target="_blank"]').getAttribute('href');
    expect((await page.request.get(url!)).status()).toBe(200);
    for (const name of ['e2e-upload-before.txt', 'e2e-upload-after.txt']) {
      const fileRow = page.getByRole('row').filter({ hasText: name });
      await fileRow.locator('[data-testid^="file-actions-"]').click();
      await page.locator('[data-testid^="file-delete-"]').click();
      await expect(fileRow).toHaveCount(0);
    }
  } finally {
    await cleanupE2EUsers(request);
  }
});
