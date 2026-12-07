import type { SagelightApi } from '@shared/ipc';
import { createFakeApi } from './dev/fake-api';
import { parseScenario } from './dev/seed';

function fakeApi(): SagelightApi {
  const fake = createFakeApi(parseScenario(new URLSearchParams(window.location.search).get('scenario')));
  // Scripts drive the fake as e2e drives the app, through window.sagelight. In Electron the preload has set it already.
  (window as { sagelight?: SagelightApi }).sagelight ??= fake;
  return fake;
}

/**
 * The main process, as exposed by the preload. Import this rather than reading `window` directly.
 * With VITE_FAKE_API=1 it is an in-memory fake instead (see dev/README.md); production builds drop the fake.
 */
export const sagelight: SagelightApi = import.meta.env.VITE_FAKE_API === '1' ? fakeApi() : window.sagelight;
