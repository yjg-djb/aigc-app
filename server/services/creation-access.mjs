const CREATION_RESOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function publicError(message, statusCode, code) {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    expose: true,
  });
}

export function requireCreationResourceId(value) {
  const resourceId = String(value || "").trim().toLowerCase();
  if (!CREATION_RESOURCE_ID_PATTERN.test(resourceId)) {
    throw publicError("作品标识无效", 400, "INVALID_CREATION_RESOURCE_ID");
  }
  return resourceId;
}

export function buildOwnedCreationQuery(creationId, userId) {
  const resourceId = requireCreationResourceId(creationId);
  return `?select=*&id=eq.${encodeURIComponent(resourceId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`;
}

export function findOwnedLocalCreation(creations, creationId, userId) {
  const resourceId = requireCreationResourceId(creationId);
  return (creations || []).find(creation => (
    String(creation.id).toLowerCase() === resourceId
    && creation.user_id === userId
  )) ?? null;
}

export function privateCreationNotFoundError() {
  return publicError("作品不存在或无权访问", 404, "CREATION_NOT_FOUND");
}
