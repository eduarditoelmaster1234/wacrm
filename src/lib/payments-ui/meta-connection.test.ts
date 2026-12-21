import { describe, expect, it } from 'vitest';

import {
  getMetaConnectionState,
  isValidMetaPixelId,
  metaTestHintKey,
  normalizeMetaPixelId,
  shouldPauseForCredentialRemoval,
} from './meta-connection';

describe('meta connection helpers', () => {
  it('validates Pixel/Dataset IDs with the same rule as the API', () => {
    expect(isValidMetaPixelId('1234567890')).toBe(true);
    expect(isValidMetaPixelId(' 123 ')).toBe(true);
    expect(isValidMetaPixelId('')).toBe(false);
    expect(isValidMetaPixelId('12a34')).toBe(false);
    expect(isValidMetaPixelId('-123')).toBe(false);
    expect(isValidMetaPixelId('1'.repeat(33))).toBe(false);
    expect(normalizeMetaPixelId(' 1234567890 ')).toBe('1234567890');
  });

  it('derives step and overall connection state from real fields', () => {
    expect(
      getMetaConnectionState({
        dataset_id: null,
        hasAccessToken: false,
        enabled: false,
      })
    ).toEqual({
      pixelConfigured: false,
      capiConfigured: false,
      complete: false,
      active: false,
    });
    expect(
      getMetaConnectionState({
        dataset_id: '123',
        hasAccessToken: true,
        enabled: true,
      })
    ).toEqual({
      pixelConfigured: true,
      capiConfigured: true,
      complete: true,
      active: true,
    });
    expect(
      getMetaConnectionState({
        dataset_id: '123',
        hasAccessToken: false,
        enabled: false,
      })
    ).toMatchObject({ complete: false, capiConfigured: false });
  });

  it('maps real backend/Meta test error codes to actionable hints', () => {
    expect(metaTestHintKey('missing_dataset_id')).toBe('credentials');
    expect(metaTestHintKey('missing_access_token')).toBe('credentials');
    expect(metaTestHintKey('token_decryption_failed')).toBe('credentials');
    expect(metaTestHintKey('invalid_token')).toBe('token');
    expect(metaTestHintKey('permission_denied')).toBe('permissions');
    expect(metaTestHintKey('dataset_not_found')).toBe('dataset');
    expect(metaTestHintKey('dataset_waba_mismatch')).toBe('dataset');
    expect(metaTestHintKey('unsupported_api_version')).toBe('version');
    expect(metaTestHintKey('rate_limited')).toBe('rateLimit');
    expect(metaTestHintKey('timeout')).toBe('network');
    expect(metaTestHintKey('provider_unavailable')).toBe('network');
    expect(metaTestHintKey('missing_user_identity')).toBe('identity');
    expect(metaTestHintKey('something_else')).toBe('generic');
    expect(metaTestHintKey(null)).toBe('generic');
  });

  it('pauses an active reader only when its credentials are actually removed', () => {
    expect(
      shouldPauseForCredentialRemoval(
        { enabled: true },
        {
          datasetId: '123',
          accessToken: '',
          clearAccessToken: false,
          hasStoredToken: true,
        }
      )
    ).toBe(false);
    expect(
      shouldPauseForCredentialRemoval(
        { enabled: true },
        {
          datasetId: '123',
          accessToken: '',
          clearAccessToken: true,
          hasStoredToken: true,
        }
      )
    ).toBe(true);
    expect(
      shouldPauseForCredentialRemoval(
        { enabled: true },
        {
          datasetId: '',
          accessToken: '',
          clearAccessToken: false,
          hasStoredToken: true,
        }
      )
    ).toBe(true);
    expect(
      shouldPauseForCredentialRemoval(
        { enabled: false },
        {
          datasetId: '',
          accessToken: '',
          clearAccessToken: true,
          hasStoredToken: true,
        }
      )
    ).toBe(false);
  });
});
