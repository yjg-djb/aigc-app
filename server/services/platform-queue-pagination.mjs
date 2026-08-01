const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_CURSOR_LENGTH = 1024;
const MAX_SCOPE_LENGTH = 160;
const MAX_ID_LENGTH = 240;
const SAFE_CURSOR_ID = /^[A-Za-z0-9:_-]+$/u;

function paginationError(message, code) {
  return Object.assign(new Error(message), {
    statusCode:400,
    code,
    expose:true,
  });
}

function requireScope(value) {
  const scope=String(value || "");
  if (!scope || scope.length > MAX_SCOPE_LENGTH) {
    throw paginationError("平台队列分页作用域不正确","PLATFORM_QUEUE_SCOPE_INVALID");
  }
  return scope;
}

function requireCursorRecord({ at,id }) {
  const timestamp=new Date(String(at || ""));
  const normalizedId=String(id || "");
  if (!Number.isFinite(timestamp.getTime()) || !normalizedId || normalizedId.length > MAX_ID_LENGTH || !SAFE_CURSOR_ID.test(normalizedId)) {
    throw paginationError("平台队列游标不正确，请刷新后重试","PLATFORM_QUEUE_CURSOR_INVALID");
  }
  return { at:timestamp.toISOString(),id:normalizedId };
}

export function normalizePlatformQueuePageSize(value, { fallback=DEFAULT_PAGE_SIZE,max=MAX_PAGE_SIZE }={}) {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed=Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw paginationError(`平台队列单页数量必须在 1 到 ${max} 之间`,"PLATFORM_QUEUE_LIMIT_INVALID");
  }
  return parsed;
}

export function encodePlatformQueueCursor({ scope,at,id }) {
  const safeScope=requireScope(scope);
  const record=requireCursorRecord({ at,id });
  return Buffer.from(JSON.stringify({ v:1,s:safeScope,a:record.at,i:record.id }),"utf8").toString("base64url");
}

export function decodePlatformQueueCursor(value, scope) {
  const safeScope=requireScope(scope);
  if (value === null || value === undefined || value === "") return null;
  const raw=String(value);
  if (raw.length > MAX_CURSOR_LENGTH) {
    throw paginationError("平台队列游标不正确，请刷新后重试","PLATFORM_QUEUE_CURSOR_INVALID");
  }
  try {
    const decoded=JSON.parse(Buffer.from(raw,"base64url").toString("utf8"));
    if (decoded?.v !== 1 || decoded?.s !== safeScope) {
      throw new Error("scope mismatch");
    }
    return requireCursorRecord({ at:decoded.a,id:decoded.i });
  } catch (error) {
    if (error?.code === "PLATFORM_QUEUE_CURSOR_INVALID") throw error;
    throw paginationError("平台队列游标不正确，请刷新后重试","PLATFORM_QUEUE_CURSOR_INVALID");
  }
}

export function paginatePlatformQueue(items, { cursor=null,limit=DEFAULT_PAGE_SIZE,getAt=item => item.updated_at || item.created_at }={}) {
  const rows=(items || []).map(item => ({
    item,
    cursorRecord:requireCursorRecord({ at:getAt(item),id:item?.id }),
  })).sort((left,right) => (
    right.cursorRecord.at.localeCompare(left.cursorRecord.at)
    || right.cursorRecord.id.localeCompare(left.cursorRecord.id)
  ));
  const afterCursor=cursor
    ? rows.filter(row => row.cursorRecord.at < cursor.at || (row.cursorRecord.at === cursor.at && row.cursorRecord.id < cursor.id))
    : rows;
  const page=afterCursor.slice(0,limit + 1);
  const hasMore=page.length > limit;
  const visible=page.slice(0,limit);
  return {
    items:visible.map(row => row.item),
    hasMore,
    last:hasMore && visible.length ? visible.at(-1) : null,
  };
}
