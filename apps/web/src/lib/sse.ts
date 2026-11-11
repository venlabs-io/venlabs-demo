import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiHeaders, apiUrl } from "./api";

export type SseStatus = "connecting" | "live" | "offline";

type PresenceListener = (msg: {
  userId: string | null;
  userName: string;
  entityType: string;
  entityId: string;
  state: "viewing" | "leave";
  ts: string;
}) => void;

const presenceListeners = new Set<PresenceListener>();
const statusListeners = new Set<() => void>();
let sseStatus: SseStatus = "connecting";

function setSseStatus(next: SseStatus) {
  if (sseStatus === next) return;
  sseStatus = next;
  for (const fn of statusListeners) fn();
}

/** Live / offline indicator for the shell — backed by the SSE client. */
export function useSseStatus(): SseStatus {
  return useSyncExternalStore(
    (onStoreChange) => {
      statusListeners.add(onStoreChange);
      return () => {
        statusListeners.delete(onStoreChange);
      };
    },
    () => sseStatus,
    () => "connecting" as SseStatus,
  );
}

/** Debounce board invalidations so optimistic drag UI isn't overwritten mid-flight. */
let dealsInvalidateTimer: ReturnType<typeof setTimeout> | null = null;
function invalidateDealsSoon(client: QueryClient) {
  if (dealsInvalidateTimer) clearTimeout(dealsInvalidateTimer);
  dealsInvalidateTimer = setTimeout(() => {
    dealsInvalidateTimer = null;
    void client.invalidateQueries({ queryKey: ["deals"] });
    void client.invalidateQueries({ queryKey: ["deal"] });
  }, 350);
}

/** Subscribe to live viewer presence across the app. */
export function onPresence(fn: PresenceListener): () => void {
  presenceListeners.add(fn);
  return () => {
    presenceListeners.delete(fn);
  };
}

function dispatchActivity(client: QueryClient, data: { entityType: string; type: string }) {
  if (data.type === "presence") {
    for (const fn of presenceListeners) {
      fn(data as unknown as Parameters<PresenceListener>[0]);
    }
    return;
  }
  const map: Record<string, string[][]> = {
    deal: [["activity"], ["notes"]],
    company: [["companies"], ["company"], ["contacts"], ["activity"], ["notes"], ["spaces"], ["tasks"]],
    email: [["emails"]],
    document: [["documents"]],
    note: [["notes"], ["activity"]],
    portfolio_update: [["portfolio"]],
    stage: [["pipelines"], ["activity"]],
    activity: [["activity"]],
    agent_run: [
      ["activity"],
      ["notes"],
      ["spaces"],
      ["tasks"],
      ["automations-overview"],
      ["agent-runs-active"],
      ["company"],
      ["companies"],
      ["contacts"],
      ["deals"],
    ],
    workflow_run: [
      ["activity"],
      ["automations-overview"],
      ["agent-runs-active"],
      ["company"],
      ["companies"],
    ],
    space: [["spaces"], ["tasks"]],
    task: [["tasks"], ["spaces"]],
  };
  for (const keys of map[data.entityType] ?? []) {
    for (const key of keys) {
      void client.invalidateQueries({ queryKey: [key] });
    }
  }
  if (data.entityType === "deal" || data.entityType === "stage") {
    invalidateDealsSoon(client);
  }
  if (data.type?.startsWith("agent_run") || data.type?.startsWith("workflow")) {
    void client.invalidateQueries({ queryKey: ["automations-overview"] });
    void client.invalidateQueries({ queryKey: ["agent-runs-active"] });
    void client.invalidateQueries({ queryKey: ["activity"] });
    void client.invalidateQueries({ queryKey: ["notes"] });
    void client.invalidateQueries({ queryKey: ["spaces"] });
    void client.invalidateQueries({ queryKey: ["tasks"] });
    void client.invalidateQueries({ queryKey: ["company"] });
    void client.invalidateQueries({ queryKey: ["companies"] });
    void client.invalidateQueries({ queryKey: ["contacts"] });
    void client.invalidateQueries({ queryKey: ["deals"] });
  }
}

/**
 * Live updates over fetch-based SSE so we can send Authorization: Bearer.
 * EventSource cannot set headers; tokens must not go on the query string.
 */
export function useRealtime(workspaceSlug: string) {
  const client = useQueryClient();
  const clientRef = useRef<QueryClient>(client);
  clientRef.current = client;

  useEffect(() => {
    if (!workspaceSlug) {
      setSseStatus("offline");
      return;
    }
    const abort = new AbortController();
    let retryMs = 1_000;
    setSseStatus("connecting");
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        abort.signal.addEventListener("abort", () => {
          clearTimeout(t);
          resolve();
        });
      });

    const consume = async (res: Response) => {
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      setSseStatus("live");
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let data = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("data: ")) data += line.slice(6);
          }
          if (!data) continue;
          try {
            dispatchActivity(clientRef.current, JSON.parse(data) as { entityType: string; type: string });
          } catch {
            /* ignore keep-alive / ready frames */
          }
        }
      }
    };

    const run = async () => {
      while (!abort.signal.aborted) {
        try {
          setSseStatus("connecting");
          const headers = await apiHeaders({ accept: "text/event-stream" });
          const res = await fetch(apiUrl("/api/v1/events"), { headers, signal: abort.signal });
          if (!res.ok || !res.body) throw new Error(`sse ${res.status}`);
          retryMs = 1_000;
          await consume(res);
          if (!abort.signal.aborted) setSseStatus("connecting");
        } catch {
          if (abort.signal.aborted) return;
          setSseStatus("offline");
          await sleep(retryMs);
          retryMs = Math.min(retryMs * 2, 15_000);
        }
      }
    };
    void run();
    return () => {
      abort.abort();
      setSseStatus("offline");
    };
  }, [workspaceSlug]);
}
