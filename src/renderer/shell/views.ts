import type { ComponentType } from 'react';
import { FactoryView } from '../features/factory/FactoryView';
import { IntakeView } from '../features/intake/IntakeView';
import { MaintenanceView } from '../features/maintenance/MaintenanceView';
import { PlanningView } from '../features/planning/PlanningView';
import { SettingsView } from '../features/settings/SettingsView';
import { WorkspaceView } from '../features/workspace/WorkspaceView';
import type { ViewId, ViewProps } from './navigation';

interface ViewEntry {
  label: string;
  Component: ComponentType<ViewProps>;
}

/** Top bar tabs; display order is VIEW_IDS. The shell renders whichever one is active. */
export const VIEWS: Record<ViewId, ViewEntry> = {
  intake: { label: 'Intake', Component: IntakeView },
  workspace: { label: 'Workspace', Component: WorkspaceView },
  planning: { label: 'Planning', Component: PlanningView },
  factory: { label: 'Factory', Component: FactoryView },
  maintenance: { label: 'Workspace Maintenance', Component: MaintenanceView },
  settings: { label: 'Settings', Component: SettingsView },
};
