import { configured } from "../config.mjs";
import { supabaseRequest } from "../repositories/data.mjs";

export const PLATFORM_ROLE_PERMISSIONS = Object.freeze({
  super_admin:["*"],
  merchant_reviewer:[
    "platform.dashboard.read",
    "platform.merchant.read",
    "platform.merchant.review",
    "platform.merchant.govern",
  ],
  catalog_reviewer:[
    "platform.dashboard.read",
    "platform.catalog.read",
    "platform.catalog.review",
    "platform.policy.read",
  ],
  catalog_operator:[
    "platform.dashboard.read",
    "platform.catalog.read",
    "platform.catalog.manage",
    "platform.policy.read",
    "platform.policy.manage",
    "platform.market.read",
    "platform.market.manage",
    "platform.market.publish",
  ],
  order_operator:[
    "platform.dashboard.read",
    "platform.orders.read",
    "platform.orders.manage",
    "platform.after_sales.read",
    "platform.after_sales.manage",
  ],
  finance_operator:[
    "platform.dashboard.read",
    "platform.finance.read",
    "platform.finance.manage",
  ],
  content_moderator:[
    "platform.dashboard.read",
    "platform.content.read",
    "platform.content.moderate",
    "platform.market.read",
  ],
  ai_operator:[
    "platform.dashboard.read",
    "platform.ai.read",
    "platform.ai.manage",
    "platform.observability.read",
    "platform.observability.manage",
  ],
  auditor:[
    "platform.dashboard.read",
    "platform.merchant.read",
    "platform.catalog.read",
    "platform.orders.read",
    "platform.after_sales.read",
    "platform.finance.read",
    "platform.content.read",
    "platform.ai.read",
    "platform.audit.read",
    "platform.policy.read",
    "platform.market.read",
    "platform.observability.read",
  ],
});

export function permissionsForPlatformRoles(roles) {
  const permissions = new Set();
  for (const role of roles || []) {
    for (const permission of PLATFORM_ROLE_PERMISSIONS[role] || []) {
      permissions.add(permission);
    }
  }
  return [...permissions].sort();
}

export function hasPlatformPermission(access, permission) {
  return Boolean(
    access?.permissions?.includes("*")
    || access?.permissions?.includes(permission),
  );
}

export async function resolvePlatformAccess(user) {
  if (!configured.database) {
    const roles = user?.app_metadata?.role === "admin" ? ["super_admin"] : [];
    return {
      userId:user?.id || null,
      roles,
      permissions:permissionsForPlatformRoles(roles),
      source:"local_development",
    };
  }

  const now = Date.now();
  const assignments = await supabaseRequest("platform_admin_role_assignments", {
    query:`?select=role,status,expires_at&user_id=eq.${encodeURIComponent(user.id)}&status=eq.active`,
  });
  const roles = [...new Set((assignments || [])
    .filter(item => !item.expires_at || new Date(item.expires_at).getTime() > now)
    .map(item => item.role)
    .filter(role => Object.hasOwn(PLATFORM_ROLE_PERMISSIONS, role)))];
  return {
    userId:user.id,
    roles,
    permissions:permissionsForPlatformRoles(roles),
    source:"database",
  };
}

export function assertPlatformPermission(access, permission) {
  if (!hasPlatformPermission(access, permission)) {
    throw Object.assign(new Error("当前管理员角色没有执行此操作的权限"), {
      code:"PLATFORM_PERMISSION_DENIED",
      statusCode:403,
    });
  }
  return access;
}
