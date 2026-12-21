import type { CapiConfig } from '@/components/payments/types';

/**
 * Client-safe helpers for the Meta Pixel / Conversions API setup.
 *
 * WACRM sends WhatsApp purchase conversions from the server through
 * Meta's Conversions API. The configured "Pixel ID" is the numeric
 * Meta dataset ID that Meta also exposes as the Pixel/dataset
 * identifier, so it maps 1:1 to `meta_capi_configs.dataset_id`.
 * This module keeps validation and error-to-guidance mapping in one
 * place so the settings UI never has to guess.
 */

/** Matches the backend Zod rule: numeric Meta dataset/Pixel id, 1-32 digits. */
export const META_PIXEL_ID_PATTERN = /^\d{1,32}$/;

export function isValidMetaPixelId(value: string): boolean {
  return META_PIXEL_ID_PATTERN.test(value.trim());
}

export function normalizeMetaPixelId(value: string): string {
  return value.trim();
}

export interface MetaConnectionSnapshot {
  dataset_id: string | null;
  hasAccessToken: boolean;
  enabled: boolean;
}

export interface MetaConnectionState {
  pixelConfigured: boolean;
  capiConfigured: boolean;
  complete: boolean;
  active: boolean;
}

export function getMetaConnectionState(
  config: MetaConnectionSnapshot
): MetaConnectionState {
  const pixelConfigured = Boolean(config.dataset_id?.trim());
  const capiConfigured = config.hasAccessToken;
  return {
    pixelConfigured,
    capiConfigured,
    complete: pixelConfigured && capiConfigured,
    active: pixelConfigured && capiConfigured && config.enabled,
  };
}

export type MetaTestHintKey =
  | 'credentials'
  | 'token'
  | 'permissions'
  | 'dataset'
  | 'version'
  | 'rateLimit'
  | 'network'
  | 'identity'
  | 'generic';

/**
 * Turn the backend/Meta error code returned by the real connection test
 * into one short, actionable instruction key. The raw message is still
 * shown separately as supporting detail.
 */
export function metaTestHintKey(code: string | null | undefined): MetaTestHintKey {
  switch (code) {
    case 'missing_dataset_id':
    case 'missing_access_token':
    case 'token_decryption_failed':
    case 'invalid_config':
      return 'credentials';
    case 'invalid_token':
      return 'token';
    case 'permission_denied':
      return 'permissions';
    case 'dataset_not_found':
    case 'dataset_waba_mismatch':
      return 'dataset';
    case 'unsupported_api_version':
      return 'version';
    case 'rate_limited':
      return 'rateLimit';
    case 'timeout':
    case 'network_error':
    case 'provider_unavailable':
    case 'provider_error':
      return 'network';
    case 'missing_user_identity':
      return 'identity';
    default:
      return 'generic';
  }
}

/**
 * True when clearing saved Meta credentials should pause an active
 * reader instead of failing the save with "credentials required".
 */
export function shouldPauseForCredentialRemoval(
  config: Pick<CapiConfig, 'enabled'>,
  next: {
    datasetId: string;
    accessToken: string;
    clearAccessToken: boolean;
    hasStoredToken: boolean;
  }
): boolean {
  if (!config.enabled) return false;
  const hasPixel = next.datasetId.trim().length > 0;
  const hasToken =
    next.accessToken.trim().length > 0 ||
    (next.hasStoredToken && !next.clearAccessToken);
  return !hasPixel || !hasToken;
}
