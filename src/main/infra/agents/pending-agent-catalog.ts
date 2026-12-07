import type { AgentCatalog } from '../../domain/ports';

const pending = (): never => {
  throw new Error('agents area not wired yet');
};

/** Placeholder until the agents area lands; replaced in the composition root's agents block. */
export const pendingAgentCatalog: AgentCatalog = {
  list: () => [],
  core: pending,
  extras: () => [],
  onChanged: () => () => {},
};
