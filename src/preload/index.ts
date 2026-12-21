// Exposes `window.sagelight`. Each method forwards its arguments positionally, in the contract's
// order, so a main handler for `(a, b)` receives `(event, a, b)`.

import { contextBridge } from 'electron';
import type { SagelightApi } from '@shared/ipc';
import { assistant } from './assistant';
import { feedback } from './feedback';
import { intake } from './intake';
import { itemState } from './itemState';
import { launches } from './launches';
import { pullRequests } from './pullRequests';
import { pets } from './pets';
import { settings } from './settings';
import { tickets } from './tickets';
import { maintenance } from './maintenance';
import { workspace } from './workspace';
import { planning } from './planning';

const api: SagelightApi = {
  intake,
  assistant,
  feedback,
  itemState,
  pullRequests,
  launches,
  settings,
  pets,
  tickets,
  maintenance,
  workspace,
  planning,
};

contextBridge.exposeInMainWorld('sagelight', api);
