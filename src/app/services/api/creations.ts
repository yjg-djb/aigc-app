import { apiRequest } from "./client";

type CreationRecord<T> = {
  id?: string;
  payload?: T;
};

function creationPayload<T>(record: CreationRecord<T>): T {
  if (record.payload === undefined) {
    throw new Error("服务端未返回有效作品数据，请重试");
  }
  if (
    record.id
    && typeof record.payload === "object"
    && record.payload !== null
  ) {
    return { ...record.payload, projectId: record.id } as T;
  }
  return record.payload;
}

export async function saveCreation<T>(payload: T): Promise<T> {
  const saved = await apiRequest<CreationRecord<T>>("/api/creations", {
    method: "POST",
    body: JSON.stringify({ payload }),
  });
  return creationPayload(saved);
}

export async function listCreations<T>(): Promise<T[]> {
  const response = await apiRequest<{ items: Array<CreationRecord<T>> }>("/api/creations");
  return response.items.map(creationPayload);
}

export async function getCreation<T>(creationId: string): Promise<T> {
  const record = await apiRequest<CreationRecord<T>>(
    `/api/creations/${encodeURIComponent(creationId)}`,
  );
  return creationPayload(record);
}
