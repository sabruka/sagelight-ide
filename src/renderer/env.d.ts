import type { SagelightApi } from '@shared/ipc';

declare global {
  interface Window {
    readonly sagelight: SagelightApi;
  }
}
