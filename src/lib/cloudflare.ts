export interface CloudflarePublicStatus {
  provider: 'cloudflare';
  configured: boolean;
  kvEnabled: boolean;
  d1Enabled: boolean;
  mode: 'cloudflare' | 'local-fallback';
  firebaseRetired: true;
}

let cachedStatus: CloudflarePublicStatus | null = null;
let inflightStatus: Promise<CloudflarePublicStatus> | null = null;

export const getStorageProvider = (): 'cloudflare' => 'cloudflare';

export const isCloudflareReady = (): boolean => Boolean(cachedStatus?.configured);

export async function fetchCloudflareStatus(): Promise<CloudflarePublicStatus> {
  if (cachedStatus) return cachedStatus;
  if (inflightStatus) return inflightStatus;

  inflightStatus = (async () => {
    try {
      const res = await fetch('/api/cloudflare/status', { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as CloudflarePublicStatus;
        if (data && data.provider === 'cloudflare') {
          cachedStatus = data;
          return data;
        }
      }
    } catch {
      // ignore network errors and fall back to local status
    }
    return {
      provider: 'cloudflare',
      configured: false,
      kvEnabled: false,
      d1Enabled: false,
      mode: 'local-fallback',
      firebaseRetired: true,
    };
  })();

  try {
    return await inflightStatus;
  } finally {
    inflightStatus = null;
  }
}
