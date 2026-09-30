import { useEffect, useState } from "react";
import type { DesignerWorkspaceClient } from "../../shared/ai/designerWorkspaceClient.ts";
/** Refetch the authoritative balance when a task changes state or the screen resumes. */
export function useCreationCredits(client: DesignerWorkspaceClient, active: boolean, taskRevision: string) {
  const [read, setRead] = useState({ client, active, taskRevision, remaining: null as number | null });
  if (read.client !== client || read.active !== active || read.taskRevision !== taskRevision) setRead({ client, active, taskRevision, remaining: null });
  useEffect(() => {
    if (!active) return;
    let owned = true;
    void client.credits().then(value => { if (owned) setRead({ client, active, taskRevision, remaining: value }); }).catch(() => { if (owned) setRead({ client, active, taskRevision, remaining: null }); });
    return () => { owned = false; };
  }, [client, active, taskRevision]);
  return read.remaining;
}
