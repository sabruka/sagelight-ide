import type { SagelightApi } from '@shared/ipc';

/** The main process, as exposed by the preload. Import this rather than reading `window` directly. */
export const sagelight: SagelightApi = window.sagelight;
