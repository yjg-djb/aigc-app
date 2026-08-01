import crypto from "node:crypto";
import {
  configured,
} from "../config.mjs";
import {
  persistRecord,
  readLocalDb,
  supabaseRpc,
  supabaseRequest,
  upsertRecord,
  writeLocalDb,
} from "../repositories/data.mjs";
import {
  cancelGenerationAsset,
  generateAsset,
  getGenerationAssetStatus,
} from "./generation.mjs";
import {
  getGenerationJob,
} from "./generation-jobs.mjs";

const DISPLAY_ANGLES = ["front", "side", "back"];
const DISPLAY_SUBJECT_KINDS = new Set([
  "person",
  "vehicle",
  "device",
  "sport",
  "scene",
]);
const ACTIVE_JOB_STATUSES = new Set([
  "queued",
  "processing",
  "cancel_requested",
]);
let localReservationQueue = Promise.resolve();

function serializeLocalReservation(task) {
  const run = localReservationQueue.then(task, task);
  localReservationQueue = run.catch(() => undefined);
  return run;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    throw Object.assign(new Error(`缺少${label}`), { statusCode: 400 });
  }
  if (normalized.length > maxLength) {
    throw Object.assign(new Error(`${label}不能超过 ${maxLength} 个字符`), {
      statusCode: 400,
    });
  }
  return normalized;
}

function normalizeSessionInput(input = {}) {
  const subjectKind = requiredText(input.subjectKind, "展示主体类型", 32);
  if (!DISPLAY_SUBJECT_KINDS.has(subjectKind)) {
    throw Object.assign(new Error("展示主体类型不受支持"), {
      statusCode: 400,
    });
  }
  if (!input.generationInput || typeof input.generationInput !== "object") {
    throw Object.assign(new Error("缺少正面展示生成参数"), {
      statusCode: 400,
    });
  }
  return {
    workKey: requiredText(input.workKey, "作品标识", 128),
    title: requiredText(input.title, "作品名称", 200),
    productType: requiredText(input.productType, "产品类型", 100),
    subjectKind,
    scenePreset: String(input.scenePreset || "").trim().slice(0, 100),
    generationInput: input.generationInput,
  };
}

function angleLabel(angle) {
  if (angle === "side") return "侧面";
  if (angle === "back") return "背面";
  return "正面";
}

function anglePrompt(basePrompt, angle) {
  if (angle === "side") {
    return `${basePrompt || ""} Generate a strict side-profile view of the same subject and exact product. Preserve identity, garment structure, colors, graphics, materials, scale and scene continuity. Do not redesign the product.`;
  }
  if (angle === "back") {
    return `${basePrompt || ""} Generate a strict rear view of the same subject and exact product. Preserve identity, garment structure, colors, graphics, materials, scale and scene continuity. Show the back construction clearly. Do not redesign the product.`;
  }
  return String(basePrompt || "");
}

async function loadDisplaySession(sessionId, userId) {
  let session;
  if (configured.database) {
    const rows = await supabaseRequest("display_generation_sessions", {
      query: `?select=*&id=eq.${encodeURIComponent(sessionId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    });
    session = rows?.[0];
  } else {
    const db = await readLocalDb();
    session = db.displaySessions.find(
      item => item.id === sessionId && item.user_id === userId,
    );
  }
  if (!session) {
    throw Object.assign(new Error("展示会话不存在或无权访问"), {
      statusCode: 404,
    });
  }
  return session;
}

async function saveDisplaySession(session, patch = {}) {
  const nextPatch = {
    ...patch,
    updated_at: new Date().toISOString(),
  };
  if (configured.database) {
    const rows = await supabaseRequest("display_generation_sessions", {
      method: "PATCH",
      query: `?id=eq.${encodeURIComponent(session.id)}&user_id=eq.${encodeURIComponent(session.user_id)}`,
      body: nextPatch,
      prefer: "return=representation",
    });
    if (!rows?.[0]) {
      throw Object.assign(new Error("展示会话状态已变化"), {
        statusCode: 409,
      });
    }
    return rows[0];
  }
  return upsertRecord(
    "display_generation_sessions",
    "displaySessions",
    { ...session, ...nextPatch },
  );
}

async function reserveDisplayAngle(
  sessionId,
  userId,
  angle,
  generationId,
) {
  if (configured.database) {
    return String(await supabaseRpc("reserve_display_generation_angle", {
      p_session_id: sessionId,
      p_user_id: userId,
      p_angle: angle,
      p_generation_id: generationId,
    }));
  }
  return serializeLocalReservation(async () => {
    const db = await readLocalDb();
    const index = db.displaySessions.findIndex(
      item => item.id === sessionId && item.user_id === userId,
    );
    if (index < 0) {
      throw Object.assign(new Error("展示会话不存在或无权访问"), {
        statusCode: 404,
      });
    }
    const session = db.displaySessions[index];
    const existing = session.generation_ids?.[angle];
    if (existing) return existing;
    db.displaySessions[index] = {
      ...session,
      status: "active",
      generation_ids: {
        ...(session.generation_ids || {}),
        [angle]: generationId,
      },
      updated_at: new Date().toISOString(),
      completed_at: null,
    };
    await writeLocalDb(db);
    return generationId;
  });
}

async function releaseDisplayAngle(
  sessionId,
  userId,
  angle,
  generationId,
) {
  if (configured.database) {
    const released = await supabaseRpc("release_display_generation_angle", {
      p_session_id: sessionId,
      p_user_id: userId,
      p_angle: angle,
      p_generation_id: generationId,
    });
    return released === true || released === "true";
  }
  return serializeLocalReservation(async () => {
    const db = await readLocalDb();
    const index = db.displaySessions.findIndex(
      item => item.id === sessionId && item.user_id === userId,
    );
    if (
      index < 0
      || db.displaySessions[index].generation_ids?.[angle] !== generationId
    ) {
      return false;
    }
    const generationIds = {
      ...(db.displaySessions[index].generation_ids || {}),
    };
    delete generationIds[angle];
    db.displaySessions[index] = {
      ...db.displaySessions[index],
      generation_ids: generationIds,
      updated_at: new Date().toISOString(),
    };
    await writeLocalDb(db);
    return true;
  });
}

async function sessionAngleJobs(session, userId) {
  const entries = await Promise.all(
    DISPLAY_ANGLES.map(async angle => {
      const generationId = session.generation_ids?.[angle];
      if (!generationId) return [angle, null];
      const job = await getGenerationAssetStatus(generationId, userId)
        .catch(error => {
          if (error?.statusCode === 404) return null;
          throw error;
        });
      return [angle, job];
    }),
  );
  return Object.fromEntries(entries);
}

function sessionStatus(session, angles) {
  if (session.status === "cancelled") return "cancelled";
  const jobs = DISPLAY_ANGLES.map(angle => angles[angle]).filter(Boolean);
  const completedCount = jobs.filter(job => job.status === "completed").length;
  if (completedCount === DISPLAY_ANGLES.length) return "completed";
  if (jobs.some(job => ACTIVE_JOB_STATUSES.has(job.status))) return "active";
  if (session.status === "failed" || session.status === "partial") {
    return session.status;
  }
  if (jobs.some(job => job.status === "failed" || job.status === "cancelled")) {
    return completedCount ? "partial" : "failed";
  }
  return "active";
}

async function publicDisplaySession(session, userId) {
  const angles = await sessionAngleJobs(session, userId);
  const status = sessionStatus(session, angles);
  const completedAt = status === "completed"
    ? session.completed_at || new Date().toISOString()
    : null;
  const reconciled = (
    status !== session.status
    || completedAt !== session.completed_at
  )
    ? await saveDisplaySession(session, {
        status,
        completed_at: completedAt,
      })
    : session;
  return {
    sessionId: reconciled.id,
    workKey: reconciled.work_key,
    title: reconciled.title,
    productType: reconciled.product_type,
    subjectKind: reconciled.subject_kind,
    scenePreset: reconciled.scene_preset,
    status: reconciled.status,
    generationIds: reconciled.generation_ids || {},
    angles,
    createdAt: reconciled.created_at,
    updatedAt: reconciled.updated_at,
    completedAt: reconciled.completed_at,
    expiresAt: reconciled.expires_at,
  };
}

async function listRecentDisplaySessions(
  workKey,
  userId,
  { status, limit = 5 } = {},
) {
  if (configured.database) {
    const now = encodeURIComponent(new Date().toISOString());
    const statusFilter = status
      ? `&status=eq.${encodeURIComponent(status)}`
      : "";
    return supabaseRequest("display_generation_sessions", {
      query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&work_key=eq.${encodeURIComponent(workKey)}&expires_at=gt.${now}${statusFilter}&order=created_at.desc&limit=${limit}`,
    });
  }

  const db = await readLocalDb();
  return db.displaySessions
    .filter(item => (
      item.user_id === userId
      && item.work_key === workKey
      && (!status || item.status === status)
      && new Date(item.expires_at).getTime() > Date.now()
    ))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, limit);
}

function matchesDisplayContext(session, context) {
  if (!context) return true;
  return session.subject_kind === context.subjectKind
    && session.scene_preset === context.scenePreset;
}

export function hasRunningDisplayJob(session) {
  return Object.values(session.angles || {}).some(job => (
    job && ACTIVE_JOB_STATUSES.has(job.status)
  ));
}

async function findReusableDisplaySession(workKey, userId, context) {
  const candidates = await listRecentDisplaySessions(workKey, userId, {
    status: "active",
  });
  for (const candidate of candidates) {
    if (!matchesDisplayContext(candidate, context)) continue;
    const session = await publicDisplaySession(candidate, userId);
    if (session.generationIds.front && hasRunningDisplayJob(session)) {
      return session;
    }
  }
  return null;
}

export async function createDisplayGenerationSession(input, userId) {
  const normalized = normalizeSessionInput(input);
  const existing = await findReusableDisplaySession(
    normalized.workKey,
    userId,
    {
      subjectKind: normalized.subjectKind,
      scenePreset: normalized.scenePreset,
    },
  );
  if (existing) return existing;

  const id = crypto.randomUUID();
  const now = new Date();
  const session = await persistRecord(
    "display_generation_sessions",
    "displaySessions",
    {
      id,
      user_id: userId,
      work_key: normalized.workKey,
      title: normalized.title,
      product_type: normalized.productType,
      subject_kind: normalized.subjectKind,
      scene_preset: normalized.scenePreset,
      status: "active",
      generation_ids: {},
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      completed_at: null,
      expires_at: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
        .toISOString(),
    },
  );

  try {
    const frontGenerationId = crypto.randomUUID();
    await reserveDisplayAngle(
      id,
      userId,
      "front",
      frontGenerationId,
    );
    await generateAsset({
      ...normalized.generationInput,
      title: normalized.title,
      productType: normalized.productType,
      displaySessionId: id,
      displayAngle: "front",
    }, "scene", userId, { generationId: frontGenerationId });
    return publicDisplaySession(
      await loadDisplaySession(session.id, userId),
      userId,
    );
  } catch (error) {
    const reservedId = (
      await loadDisplaySession(session.id, userId).catch(() => null)
    )?.generation_ids?.front;
    if (reservedId) {
      await releaseDisplayAngle(
        session.id,
        userId,
        "front",
        reservedId,
      ).catch(() => undefined);
    }
    await saveDisplaySession(session, {
      status: "failed",
      completed_at: new Date().toISOString(),
    }).catch(() => undefined);
    error.displaySessionId = id;
    throw error;
  }
}

export async function getDisplayGenerationSession(sessionId, userId) {
  return publicDisplaySession(
    await loadDisplaySession(sessionId, userId),
    userId,
  );
}

export async function getLatestDisplayGenerationSession(workKey, userId) {
  const normalizedWorkKey = requiredText(workKey, "作品标识", 128);
  const active = await findReusableDisplaySession(normalizedWorkKey, userId);
  if (active) return active;
  let session;
  if (configured.database) {
    const now = encodeURIComponent(new Date().toISOString());
    const rows = await supabaseRequest("display_generation_sessions", {
      query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&work_key=eq.${encodeURIComponent(normalizedWorkKey)}&expires_at=gt.${now}&order=created_at.desc&limit=1`,
    });
    session = rows?.[0];
  } else {
    const db = await readLocalDb();
    session = db.displaySessions
      .filter(item => (
        item.user_id === userId
        && item.work_key === normalizedWorkKey
        && new Date(item.expires_at).getTime() > Date.now()
      ))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  }
  return session ? publicDisplaySession(session, userId) : null;
}

export async function queueDisplayGenerationAngle(
  sessionId,
  angle,
  userId,
) {
  if (!DISPLAY_ANGLES.includes(angle) || angle === "front") {
    throw Object.assign(new Error("展示视角不受支持"), {
      statusCode: 400,
    });
  }
  const session = await loadDisplaySession(sessionId, userId);
  if (session.status === "cancelled") {
    throw Object.assign(new Error("已取消的展示会话不能继续生成"), {
      statusCode: 409,
    });
  }

  const existingId = session.generation_ids?.[angle];
  if (existingId) {
    const existing = await getGenerationAssetStatus(existingId, userId)
      .catch(error => {
        if (error?.statusCode === 404) return null;
        throw error;
      });
    if (
      existing
      && existing.status !== "failed"
      && existing.status !== "cancelled"
    ) {
      return publicDisplaySession(session, userId);
    }
    if (!existing) {
      throw Object.assign(new Error("该视角正在创建任务，请稍后重试"), {
        statusCode: 409,
      });
    }
    await releaseDisplayAngle(
      session.id,
      userId,
      angle,
      existingId,
    );
  }

  const prerequisiteAngle = angle === "back" ? "side" : "front";
  const prerequisiteId = session.generation_ids?.[prerequisiteAngle];
  if (!prerequisiteId) {
    throw Object.assign(
      new Error(`请先完成${angleLabel(prerequisiteAngle)}视图`),
      { statusCode: 409 },
    );
  }
  const prerequisite = await getGenerationJob(prerequisiteId, userId);
  if (prerequisite?.status !== "completed") {
    throw Object.assign(
      new Error(`${angleLabel(prerequisiteAngle)}视图尚未完成`),
      { statusCode: 409 },
    );
  }
  const frontId = session.generation_ids?.front;
  const front = await getGenerationJob(frontId, userId);
  if (!front?.image_url) {
    throw Object.assign(new Error("正面视图素材不可用"), {
      statusCode: 409,
    });
  }

  const candidateId = crypto.randomUUID();
  const reservedId = await reserveDisplayAngle(
    session.id,
    userId,
    angle,
    candidateId,
  );
  if (reservedId !== candidateId) {
    return publicDisplaySession(
      await loadDisplaySession(session.id, userId),
      userId,
    );
  }
  try {
    await generateAsset({
      ...front.input,
      title: `${session.title} · ${angleLabel(angle)}视图`,
      productType: session.product_type,
      referenceImage: front.image_url,
      prompt: anglePrompt(front.input?.prompt, angle),
      displaySessionId: session.id,
      displayAngle: angle,
    }, "scene", userId, { generationId: reservedId });
    return publicDisplaySession(
      await loadDisplaySession(session.id, userId),
      userId,
    );
  } catch (error) {
    await releaseDisplayAngle(
      session.id,
      userId,
      angle,
      reservedId,
    ).catch(() => undefined);
    await saveDisplaySession(session, {
      status: "partial",
      completed_at: new Date().toISOString(),
    }).catch(() => undefined);
    throw error;
  }
}

export async function cancelDisplayGenerationSession(sessionId, userId) {
  const session = await loadDisplaySession(sessionId, userId);
  await Promise.all(
    Object.values(session.generation_ids || {}).map(generationId => (
      cancelGenerationAsset(generationId, userId).catch(error => {
        if (error?.statusCode === 409) return null;
        throw error;
      })
    )),
  );
  const cancelled = await saveDisplaySession(session, {
    status: "cancelled",
    completed_at: new Date().toISOString(),
  });
  return publicDisplaySession(cancelled, userId);
}
