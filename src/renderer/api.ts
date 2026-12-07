import type { SagelightApi } from '@shared/ipc';
import { createFakeApi } from './dev/fake-api';
import { parseScenario } from './dev/seed';

/**
 * The main process, as exposed by the preload. Import this rather than reading `window` directly.
 * With VITE_FAKE_API=1 it is an in-memory fake instead (see dev/README.md); production builds drop the fake.
 */
export const sagelight: SagelightApi =
  import.meta.env.VITE_FAKE_API === '1'
    ? createFakeApi(parseScenario(new URLSearchParams(window.location.search).get('scenario')))
    : window.sagelight;
