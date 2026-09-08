import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError } from "../../services/httpClient";
import { recoveryReadError, validRecoveryNote, type RecoveryApi, type RecoveryCommand, type RecoveryDetail, type RecoveryOperation, type OwnershipBlock } from "./privateRecoveryApi";

export function usePrivateOwnershipBlocks(api: RecoveryApi) {
  const [items, setItems] = useState<readonly OwnershipBlock[] | null>(null), [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [denied, setDenied] = useState(false);
  const request = useRef<AbortController | null>(null), version = useRef(0);
  const load = useCallback(async (after: string | null = null) => {
    request.current?.abort(); const controller = new AbortController(), current = ++version.current; request.current = controller;
    setItems(null); setNextCursor(null); setLoading(true); setError("");
    try { const page = await api.ownershipBlocks(after, controller.signal); if (version.current === current) { setItems(page.items); setNextCursor(page.nextCursor); } }
    catch (cause) { if (version.current === current) { setError(recoveryReadError(cause)); if (cause instanceof ApiRequestError && [401, 403].includes(cause.status)) setDenied(true); } }
    finally { if (version.current === current) setLoading(false); }
  }, [api]);
  const invalidate = useCallback(() => { version.current++; request.current?.abort(); }, []);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => { invalidate(); clearTimeout(timer); }; }, [load, invalidate]);
  return { items, nextCursor, loading, error, denied, load };
}

interface Intent { readonly command: RecoveryCommand; readonly accepted: boolean; }
export function usePrivateRecovery(api: RecoveryApi) {
  const [rows, setRows] = useState<readonly RecoveryOperation[] | null>(null), [nextCursor, setNextCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<RecoveryDetail | null>(null), [selected, setSelected] = useState<string | null>(null), [note, setNote] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [intent, setIntent] = useState<Intent | null>(null), active = useRef(true), version = useRef(0), writing = useRef(false), saved = useRef<Intent | null>(null), controller = useRef<AbortController | null>(null);
  const current = (n: number) => active.current && version.current === n;
  const start = () => { controller.current?.abort(); controller.current = new AbortController(); return { version: ++version.current, signal: controller.current.signal }; };
  function failure(cause: unknown) {
    setError(recoveryReadError(cause));
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status)) { setRows(null); setDetail(null); setSelected(null); setNote(""); saved.current = null; setIntent(null); }
  }
  const load = useCallback(async (after: string | null = null) => {
    if (writing.current || saved.current) return;
    const task = start(); setRows(null); setDetail(null); setSelected(null); setNote(""); setNextCursor(null); setLoading(true); setError(""); setNotice("");
    try { const page = await api.list(after, task.signal); if (current(task.version)) { setRows(page.items); setNextCursor(page.nextCursor); } }
    catch (cause) { if (current(task.version)) failure(cause); }
    finally { if (current(task.version)) setLoading(false); }
  }, [api]);
  const invalidate = useCallback(() => { version.current++; controller.current?.abort(); }, []);
  useEffect(() => { active.current = true; const timer = setTimeout(() => void load(), 0); return () => { active.current = false; invalidate(); clearTimeout(timer); }; }, [load, invalidate]);
  async function open(id: string, preserveNote = false) {
    if (writing.current || saved.current) return;
    const task = start(); setSelected(id); setDetail(null); if (!preserveNote) setNote(""); setLoading(true); setError(""); setNotice("");
    try { const item = await api.read(id, task.signal); if (current(task.version)) setDetail(item); }
    catch (cause) { if (current(task.version)) failure(cause); }
    finally { if (current(task.version)) setLoading(false); }
  }
  async function review() {
    if (writing.current || loading || !detail) return;
    if (!saved.current && !validRecoveryNote(note)) { setError("请填写8至500字的单行复核说明。"); return; }
    writing.current = true; const task = start(), original = saved.current ?? { command: Object.freeze({ generationId: detail.snapshot.generationId, key: crypto.randomUUID(), revision: detail.revision, note: note.trim() }), accepted: false };
    saved.current = original; setIntent(original); setBusy(true); setError(""); setNotice("");
    try {
      if (!original.accepted) { await api.review(original.command, task.signal); if (!current(task.version)) return; saved.current = { ...original, accepted: true }; setIntent(saved.current); }
      const item = await api.read(original.command.generationId, task.signal); if (!current(task.version)) return;
      setDetail(item); setRows(prior => prior?.map(row => row.snapshot.generationId === item.snapshot.generationId ? item : row) ?? null);
      saved.current = null; setIntent(null); setNote(""); setNotice("复核记录已保存。任务是否完成，以当前服务端状态为准。");
    } catch (cause) {
      if (!current(task.version)) return;
      if (cause instanceof ApiRequestError && [401, 403].includes(cause.status)) failure(cause);
      else if (!saved.current?.accepted && cause instanceof ApiRequestError && cause.code === "AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED") { saved.current = null; setIntent(null); setDetail(null); setError("任务状态已变化，说明已保留。请重读最新状态后再确认提交。"); }
      else setError(saved.current?.accepted ? "记录已保存，最新状态读取失败。请重读状态。" : "保存结果尚未确认，原说明和操作编号已保留在本页。请使用原操作重试。");
    } finally { if (current(task.version)) { writing.current = false; setBusy(false); } }
  }
  return { rows, nextCursor, detail, selected, note, setNote, loading, busy, error, notice, intent, load, open, review };
}
