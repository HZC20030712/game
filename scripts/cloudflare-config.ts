import config from '../cloudflare.config';

/** The CLI and maintenance scripts share the same resource configuration. */
export function getD1Database() {
  const binding = config.worker.env.DB;
  if (!binding.id || !binding.name) {
    throw new Error('DB requires an id and name in cloudflare.config.ts');
  }
  return { id: binding.id, name: binding.name };
}

export function getWorkerName() {
  return config.worker.name;
}

export const LOCAL_STATE_PATH = '.cloudflare/state';

/** CF Build Output directory containing the default Worker's static assets. */
export const BUILD_ASSETS_PATH = '.cloudflare/output/v0/workers/default/assets';
