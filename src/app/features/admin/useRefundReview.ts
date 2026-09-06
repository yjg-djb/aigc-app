import { useCallback, useEffect, useRef, useState } from "react";
import { refundReadError, type RefundOperation, type RefundReviewApi, type RefundReviewCommand } from "./wechatpayRefundApi";

interface Intent { readonly command: RefundReviewCommand; readonly accepted: boolean; }
export function useRefundReview(api: RefundReviewApi) {
  const [rows, setRows] = useState<readonly RefundOperation[] | null>(null), [detail, setDetail] = useState<RefundOperation | null>(null);
  const [selected, setSelected] = useState<string | null>(null), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""), [error, setError] = useState(""), [intent, setIntent] = useState<Intent | null>(null);
  const generation = useRef(0), active = useRef(true), writing = useRef(false), saved = useRef<Intent | null>(null), controller = useRef<AbortController | null>(null);
  const start = () => { controller.current?.abort(); controller.current = new AbortController(); return { version: ++generation.current, signal: controller.current.signal }; };
  const current = (version: number) => active.current && version === generation.current;
  const invalidate = useCallback(() => { generation.current++; controller.current?.abort(); }, []);
  const load = useCallback(async () => {
    if (writing.current || saved.current) return;
    const task = start(); setLoading(true); setError(""); setNotice(""); setRows(null); setDetail(null); setSelected(null);
    try { const next = await api.list(task.signal); if (current(task.version)) setRows(next); }
    catch (reason) { if (current(task.version)) setError(refundReadError(reason)); }
    finally { if (current(task.version)) setLoading(false); }
  }, [api]);
  useEffect(() => {
    active.current = true; const timer = setTimeout(() => void load(), 0);
    return () => { active.current = false; invalidate(); clearTimeout(timer); };
  }, [load, invalidate]);
  async function open(id: string) {
    if (writing.current || saved.current) return;
    const task = start(); setSelected(id); setDetail(null); setLoading(true); setError(""); setNotice("");
    try { const row = await api.read(id, task.signal); if (current(task.version)) setDetail(row); }
    catch (reason) { if (current(task.version)) setError(refundReadError(reason)); }
    finally { if (current(task.version)) setLoading(false); }
  }
  async function recheck(note: string) {
    if (writing.current || !detail || detail.refundStatus !== "processing" || !detail.dispatched || detail.workStatus === "leased" || loading) return;
    if (!saved.current && (note.trim().length < 8 || note.length > 500 || [...note].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) { setError("请填写8至500字的单行核对说明。"); return; }
    writing.current = true;
    const task = start(), original = saved.current ?? { command: Object.freeze({ refundId: detail.refundId, key: crypto.randomUUID(), note: note.trim() }), accepted: false };
    saved.current = original; setIntent(original); setBusy(true); setError(""); setNotice("");
    try {
      if (!original.accepted) { await api.recheck(original.command, task.signal); if (!current(task.version)) return; const accepted = { ...original, accepted: true }; saved.current = accepted; setIntent(accepted); }
      const row = await api.read(original.command.refundId, task.signal); if (!current(task.version)) return;
      setDetail(row); setRows(prior => prior?.map(item => item.refundId === row.refundId ? row : item) ?? null);
      saved.current = null; setIntent(null); setNotice("复核请求已受理，退款结果以当前服务端状态为准。");
    } catch {
      if (current(task.version)) setError(saved.current?.accepted ? "复核请求已受理，但最新状态读取失败。请重读状态。" : "复核结果尚未确认。原说明和操作编号已在本页保留，请使用原操作重试。");
    } finally { if (current(task.version)) { writing.current = false; setBusy(false); } }
  }
  return { rows, detail, selected, loading, busy, notice, error, intent, load, open, recheck };
}
