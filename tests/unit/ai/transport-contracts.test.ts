import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: {
    CLOUDFLARE_ACCOUNT_ID: 'test-account',
    CLOUDFLARE_API_TOKEN: 'test-token',
    FAL_KEY: 'test-fal-key',
  } as Record<string, string | undefined>,
}));
vi.mock('@/env/server', () => ({ serverEnv: mocks.env }));
// Only unwrap the server-function boundary. Validation and application handlers
// execute, and @tanstack/ai, @tanstack/ai-fal and @fal-ai/client stay real.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({
    validator: (schema: { parse: (data: unknown) => unknown }) => ({
      handler:
        (handler: (input: { data: unknown }) => Promise<unknown>) =>
        async ({ data }: { data: unknown }) =>
          handler({ data: schema.parse(data) }),
    }),
  }),
}));

import {
  captionImage,
  editAiImage,
  generateAiImage,
  generateCfImage,
  generateTaglines,
  summarizeText,
  synthesizeSpeech,
  translateText,
} from '@/api/ai';
import {
  CF_IMAGE_MODELS,
  DEFAULT_FAL_IMAGE_MODEL,
  FAL_IMAGE_EDIT_MODEL,
  OPENAI_IMAGE_MODEL,
  WORKERS_AI_MODELS,
} from '@/config/ai-models';

const fetchMock = vi.fn<typeof fetch>();
const prompt = 'A lighthouse beside the ocean';
const sourceText =
  'A useful product helps people organize their work and collaborate with their team.';

beforeEach(() => {
  mocks.env.CLOUDFLARE_ACCOUNT_ID = 'test-account';
  mocks.env.CLOUDFLARE_API_TOKEN = 'test-token';
  mocks.env.FAL_KEY = 'test-fal-key';
  vi.stubGlobal('fetch', fetchMock);
  // Fail closed: no test can silently make an external paid request.
  fetchMock.mockRejectedValue(new Error('Unexpected HTTP request'));
});
afterEach(() => vi.unstubAllGlobals());

function workersRequest(model: string) {
  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe(
    `https://api.cloudflare.com/client/v4/accounts/test-account/ai/run/${model}`
  );
  expect(init?.method).toBe('POST');
  expect(new Headers(init?.headers).get('Authorization')).toBe(
    'Bearer test-token'
  );
  return init!;
}

function workersJson(model: string) {
  const init = workersRequest(model);
  expect(new Headers(init.headers).get('Content-Type')).toBe(
    'application/json'
  );
  return JSON.parse(init.body as string);
}

describe('Workers AI HTTP contracts', () => {
  it.each([
    { choices: [{ message: { content: '  A concise summary.  ' } }] },
    { response: '  A concise summary.  ' },
  ])('accepts supported chat envelopes without an authenticated context', async (result) => {
    fetchMock.mockResolvedValueOnce(Response.json({ success: true, result }));
    await expect(
      summarizeText({ data: { text: sourceText } })
    ).resolves.toEqual({ summary: 'A concise summary.' });
    expect(workersJson(WORKERS_AI_MODELS.summarization)).toMatchObject({
      messages: [
        { role: 'system', content: expect.any(String) },
        { role: 'user', content: expect.stringContaining(sourceText) },
      ],
      chat_template_kwargs: { enable_thinking: false },
      max_tokens: 180,
      temperature: 0.2,
    });
  });

  it('sends the translation model field names and maps its result', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ success: true, result: { translated_text: '你好' } })
    );
    await expect(
      translateText({
        data: { text: 'Hello', sourceLang: 'english', targetLang: 'chinese' },
      })
    ).resolves.toEqual({ translatedText: '你好' });
    expect(workersJson(WORKERS_AI_MODELS.translation)).toEqual({
      text: 'Hello',
      source_lang: 'english',
      target_lang: 'chinese',
    });
  });

  it('normalizes model tagline lists', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        success: true,
        result: {
          response:
            '1. Ship sooner\n2) Work together\n- Stay focused\n* Build better\n5. Make progress',
        },
      })
    );
    await expect(
      generateTaglines({ data: { product: 'A shared task planner' } })
    ).resolves.toEqual({
      taglines: [
        'Ship sooner',
        'Work together',
        'Stay focused',
        'Build better',
        'Make progress',
      ],
    });
    expect(workersJson(WORKERS_AI_MODELS.tagline)).toMatchObject({
      max_tokens: 300,
      temperature: 0.85,
    });
  });

  it('sends multimodal image content and extracts a caption', async () => {
    const imageBase64 = `iVBOR${'A'.repeat(100)}`;
    fetchMock.mockResolvedValueOnce(
      Response.json({
        success: true,
        result: { choices: [{ message: { content: ' A lighthouse. ' } }] },
      })
    );
    await expect(
      captionImage({ data: { imageBase64, prompt: 'Describe it' } })
    ).resolves.toEqual({ description: 'A lighthouse.' });
    expect(workersJson(WORKERS_AI_MODELS.imageCaption).messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe it' },
          {
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${imageBase64}` },
          },
        ],
      },
    ]);
  });

  it('encodes realistic binary speech without truncation', async () => {
    const bytes = Uint8Array.from(
      { length: 150_000 },
      (_, index) => index % 256
    );
    fetchMock.mockResolvedValueOnce(
      new Response(bytes, { headers: { 'Content-Type': 'audio/mpeg' } })
    );
    const result = await synthesizeSpeech({
      data: { text: 'Hello', speaker: 'luna' },
    });
    expect(result).toEqual({
      audioUrl: `data:audio/mpeg;base64,${Buffer.from(bytes).toString('base64')}`,
      bytes: bytes.length,
    });
    expect(workersJson(WORKERS_AI_MODELS.textToSpeech)).toEqual({
      text: 'Hello',
      speaker: 'luna',
      encoding: 'mp3',
    });
  });

  it.each(
    CF_IMAGE_MODELS.slice(0, 2)
  )('sends multipart fields for %s and reads binary output', async (model) => {
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { 'Content-Type': 'image/png' },
      })
    );
    await expect(generateCfImage({ data: { prompt, model } })).resolves.toEqual(
      { model, imageUrl: 'data:image/png;base64,iVBORw==' }
    );
    const init = workersRequest(model);
    expect(new Headers(init.headers).has('Content-Type')).toBe(false);
    expect(init.body).toBeInstanceOf(FormData);
    expect(Object.fromEntries((init.body as FormData).entries())).toEqual({
      prompt,
      width: '1024',
      height: '1024',
    });
  });

  it('sends JSON for Flux 1 and reads the JSON image envelope', async () => {
    const model = CF_IMAGE_MODELS[2];
    fetchMock.mockResolvedValueOnce(
      Response.json({ success: true, result: { image: '/9j/AA==' } })
    );
    await expect(generateCfImage({ data: { prompt, model } })).resolves.toEqual(
      { model, imageUrl: 'data:image/jpeg;base64,/9j/AA==' }
    );
    expect(workersJson(model)).toEqual({ prompt });
  });

  it.each([
    [
      { success: false, errors: [{ message: 'Model unavailable' }] },
      'Model unavailable',
    ],
    [{ success: true }, 'Empty response'],
    [{ success: true, result: {} }, 'empty response'],
  ])('rejects failed or empty chat envelopes', async (payload, message) => {
    fetchMock.mockResolvedValueOnce(Response.json(payload));
    await expect(summarizeText({ data: { text: sourceText } })).rejects.toThrow(
      message as string
    );
  });

  it('rejects a failed image envelope', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        success: false,
        errors: [{ message: 'Image unavailable' }],
      })
    );
    await expect(
      generateCfImage({ data: { prompt, model: CF_IMAGE_MODELS[2] } })
    ).rejects.toThrow('Image unavailable');
  });

  it('propagates HTTP status with bounded upstream error detail', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('x'.repeat(300), { status: 503 })
    );
    await expect(summarizeText({ data: { text: sourceText } })).rejects.toThrow(
      `Workers AI request failed (503): ${'x'.repeat(200)}`
    );
  });

  it('validates input and credentials before HTTP', async () => {
    await expect(
      translateText({
        data: { text: 'Hello', sourceLang: 'english', targetLang: 'english' },
      })
    ).rejects.toThrow('different');
    await expect(summarizeText({ data: { text: 'short' } })).rejects.toThrow(
      '50'
    );
    mocks.env.CLOUDFLARE_API_TOKEN = undefined;
    await expect(summarizeText({ data: { text: sourceText } })).rejects.toThrow(
      'Missing CLOUDFLARE'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

function mockFalQueue(result: unknown, resultStatus = 200) {
  const requests: Array<{ url: URL; init: RequestInit }> = [];
  fetchMock.mockImplementation(async (input, init = {}) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://queue.fal.run');
    expect(new Headers(init.headers).get('Authorization')).toBe(
      'Key test-fal-key'
    );
    requests.push({ url, init });
    if (init.method?.toUpperCase() === 'POST') {
      return Response.json({ request_id: 'request-test' });
    }
    if (url.pathname.endsWith('/requests/request-test/status')) {
      return Response.json({ status: 'COMPLETED', request_id: 'request-test' });
    }
    if (url.pathname.endsWith('/requests/request-test')) {
      return Response.json(result, {
        status: resultStatus,
        headers: { 'x-fal-request-id': 'request-test' },
      });
    }
    throw new Error(`Unexpected fal request: ${url}`);
  });
  return requests;
}

describe('installed TanStack AI and fal SDK operation contracts', () => {
  it('executes the default public image operation through submit, poll and result', async () => {
    const requests = mockFalQueue({
      images: [
        {
          url: 'https://images.example.test/result.png',
          width: 1024,
          height: 1024,
        },
      ],
    });
    await expect(generateAiImage({ data: { prompt } })).resolves.toEqual({
      imageUrl: 'https://images.example.test/result.png',
      model: DEFAULT_FAL_IMAGE_MODEL,
    });
    expect(requests.map(({ url }) => url.pathname)).toEqual([
      `/${DEFAULT_FAL_IMAGE_MODEL}`,
      `/${DEFAULT_FAL_IMAGE_MODEL}/requests/request-test/status`,
      `/${DEFAULT_FAL_IMAGE_MODEL}/requests/request-test`,
    ]);
    expect(JSON.parse(requests[0]!.init.body as string)).toMatchObject({
      prompt,
    });
  });

  it('preserves GPT image low-quality JPEG model options', async () => {
    const requests = mockFalQueue({
      images: [{ url: 'https://images.example.test/result.jpg' }],
    });
    await generateAiImage({ data: { prompt, model: OPENAI_IMAGE_MODEL } });
    expect(requests[0]!.url.pathname).toBe(`/${OPENAI_IMAGE_MODEL}`);
    expect(JSON.parse(requests[0]!.init.body as string)).toMatchObject({
      prompt,
      quality: 'low',
      output_format: 'jpeg',
    });
  });

  it.each([
    false,
    true,
  ])('preserves image edit data URI input (prefixed=%s)', async (prefixed) => {
    const raw = 'A'.repeat(104);
    const imageBase64 = prefixed ? `data:image/png;base64,${raw}` : raw;
    const requests = mockFalQueue({
      images: [{ url: 'https://images.example.test/edit.png' }],
    });
    await expect(
      editAiImage({ data: { imageBase64, prompt } })
    ).resolves.toEqual({ imageUrl: 'https://images.example.test/edit.png' });
    expect(requests[0]!.url.pathname).toBe(`/${FAL_IMAGE_EDIT_MODEL}`);
    expect(JSON.parse(requests[0]!.init.body as string)).toMatchObject({
      prompt,
      image_urls: [prefixed ? imageBase64 : `data:image/jpeg;base64,${raw}`],
    });
  });

  it('surfaces fal result validation failures', async () => {
    mockFalQueue({ message: 'Invalid image input', detail: [] }, 422);
    await expect(generateAiImage({ data: { prompt } })).rejects.toThrow(
      'Invalid image input'
    );
  });

  it('rejects an empty SDK image result', async () => {
    mockFalQueue({ images: [] });
    await expect(generateAiImage({ data: { prompt } })).rejects.toThrow();
  });

  it('rejects missing fal credentials before HTTP', async () => {
    mocks.env.FAL_KEY = undefined;
    await expect(generateAiImage({ data: { prompt } })).rejects.toThrow(
      'Missing FAL_KEY'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
