import type { ComponentType } from 'react';
import { IntakeView } from '../features/intake/IntakeView';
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
  intake: { label: 'Intake', icon: 'intake', Component: IntakeView },
  settings: { label: 'Settings', icon: 'gear', Component: SettingsView },
};
