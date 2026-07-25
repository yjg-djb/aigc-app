import {
  configured,
  DEMO_USER_ID,
  PRESENTATION_DEMO_ENABLED,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "./config.mjs";
import { supabaseRequest } from "./repositories/data.mjs";

export async function requestUser(req) {
  const authorization = req.headers.authorization || "";
  if (configured.database && authorization.startsWith("Bearer ")) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: authorization },
    });
    if (response.ok) return response.json();
  }
  if (
    configured.database
    && process.env.NODE_ENV !== "production"
    && PRESENTATION_DEMO_ENABLED
    && DEMO_USER_ID
    && req.headers["x-zdy-presentation-demo"] === "1"
  ) return { id:DEMO_USER_ID, app_metadata:{ presentation_demo:true } };
  if (!configured.database && process.env.NODE_ENV !== "production") {
    return { id:"local-demo-user", app_metadata:{ role:"admin" } };
  }
  throw Object.assign(new Error("请先登录"), { statusCode: 401 });
}

export async function requestUserId(req) {
  return (await requestUser(req)).id;
}

export async function requirePlatformAdmin(req) {
  const user = await requestUser(req);
  if (user?.app_metadata?.role !== "admin") {
    throw Object.assign(new Error("当前账号没有平台审核权限"), { statusCode: 403 });
  }
  return user;
}

export async function findManagedStore(user) {
  if (configured.database) {
    const rows = await supabaseRequest("stores", {
      query: `?select=id,name,slug,store_type,logo_url,description,status&owner_id=eq.${encodeURIComponent(user.id)}&status=eq.active&order=created_at.asc&limit=1`,
    });
    return rows?.[0] || null;
  }
  if (process.env.NODE_ENV !== "production") {
    return {
      id: "local-demo-store",
      name: "本地演示店铺",
      slug: "local-demo-store",
      store_type: "merchant",
      logo_url: null,
      description: "仅用于本地开发验证",
      status: "active",
    };
  }
  return null;
}

export async function requireStoreManager(req) {
  const user = await requestUser(req);
  const store = await findManagedStore(user);
  if (!store) {
    throw Object.assign(new Error("请先开通店铺并通过平台审核后再管理商品"), { statusCode: 403 });
  }
  return { user, store };
}
