/** RNX-11: what `AgentToolService` takes of one tool an agent has (an AgentTool row): its type, the key of its built-in schema, and whether it is on. */
export type AgentToolRef = {
  readonly toolType: string;
  readonly enabled?: boolean;
};
