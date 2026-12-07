import type { ComponentType } from 'react';
import { AgentsView } from '../features/agents/AgentsView';
import { InboxView } from '../features/inbox/InboxView';
import { PreferencesView } from '../features/preferences/PreferencesView';
import { SettingsView } from '../features/settings/SettingsView';
import type { IconName } from '../ui/Icon';
import type { ViewId, ViewProps } from './navigation';

interface ViewEntry {
  label: string;
  icon: IconName;
  Component: ComponentType<ViewProps>;
}

/** Sidebar entries; display order is VIEW_IDS. The shell renders whichever one is active. */
export const VIEWS: Record<ViewId, ViewEntry> = {
  inbox: { label: 'Inbox', icon: 'inbox', Component: InboxView },
  agents: { label: 'Agents', icon: 'bot', Component: AgentsView },
  preferences: { label: 'Preferences', icon: 'sliders', Component: PreferencesView },
  settings: { label: 'Settings', icon: 'gear', Component: SettingsView },
};
