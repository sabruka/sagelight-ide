import type { ComponentType } from 'react';
import { AgentsView } from '../features/agents/AgentsView';
import { InboxView } from '../features/inbox/InboxView';
import { PreferencesView } from '../features/preferences/PreferencesView';
import { SettingsView } from '../features/settings/SettingsView';

/** Sidebar entries in display order. The shell renders whichever one is active. */
export const VIEWS = [
  { id: 'inbox', label: 'Inbox', Component: InboxView },
  { id: 'agents', label: 'Agents', Component: AgentsView },
  { id: 'preferences', label: 'Preferences', Component: PreferencesView },
  { id: 'settings', label: 'Settings', Component: SettingsView },
] as const satisfies readonly { id: string; label: string; Component: ComponentType }[];

export type ViewId = (typeof VIEWS)[number]['id'];
