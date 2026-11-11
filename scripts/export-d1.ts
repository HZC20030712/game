import { writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

/** CF beta has no D1 export command; retain the official snapshot export. */
export async function exportD1(
  databaseId: string,
  output: string,
  env: Record<string, string | undefined>
) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) {
    throw new Error(
      'D1 export requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN'
    );
  }
  let bookmark: string | undefined;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${databaseId}/export`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          output_format: 'polling',
          current_bookmark: bookmark,
        }),
        signal: AbortSignal.timeout(30_000),
      }
    );
    const payload = (await response.json()) as {
      success: boolean;
      result?: {
        status?: string;
        error?: string;
        at_bookmark?: string;
        result?: { signed_url?: string };
      };
    };
    if (!response.ok || !payload.success || payload.result?.error) {
      throw new Error(`D1 export failed (HTTP ${response.status})`);
    }
    const result = payload.result;
    const url = result?.result?.signed_url;
    if (url) {
      const download = await fetch(url, {
        signal: AbortSignal.timeout(60_000),
      });
      if (!download.ok)
        throw new Error(`D1 export download failed (HTTP ${download.status})`);
      writeFileSync(output, await download.text(), { mode: 0o600 });
      return;
    }
    bookmark = result?.at_bookmark;
    if (!bookmark) throw new Error('D1 export returned no polling bookmark');
    await setTimeout(1000);
  }
  throw new Error('D1 export timed out');
}
