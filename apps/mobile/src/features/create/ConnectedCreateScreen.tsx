import { AgentWorkspaceScreen } from "../agents/AgentWorkspaceScreen.tsx";
import type { TaskReference } from "../../shared/ai/agentClient/index.ts";

export type CanvasDraftInput = { readonly name: string; readonly productType: string; readonly prompt: string; readonly constraints?: readonly string[] };
export function ConnectedCreateScreen(props: {
  readonly onOpenAccount: () => void;
  readonly onBack?: () => void;
  readonly onDisplay?: (source: TaskReference) => void;
  readonly canvasDraft?: CanvasDraftInput;
}) {
  return <AgentWorkspaceScreen agent="creative" {...props} />;
}
