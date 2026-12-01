/** RNX-384: what `AgentToolService` reads of the agent whose run calls a tool: its id and, when it has one, its workspace. */
export type ToolRunAgent = {
  readonly id: string;
  readonly workspaceId?: string;
};
