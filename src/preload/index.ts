// Exposes `window.sagelight`. Each method forwards its arguments positionally, in the contract's
// order, so a main handler for `(a, b)` receives `(event, a, b)`.

import { contextBridge } from 'electron';
import type { SagelightApi } from '@shared/ipc';
import { feedback } from './feedback';
import { intake } from './intake';
import { itemState } from './itemState';
import { pullRequests } from './pullRequests';
import { settings } from './settings';
import { terminals } from './terminals';

const api: SagelightApi = { intake, feedback, itemState, pullRequests, terminals, settings };

contextBridge.exposeInMainWorld('sagelight', api);
