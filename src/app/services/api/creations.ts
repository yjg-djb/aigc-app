import { apiRequest } from "./client";

export async function saveCreation<T>(payload: T): Promise<T> {
  const saved = await apiRequest<{ payload?: T }>("/api/creations", {
    method: "POST",
    body: JSON.stringify({ payload }),
  });
  if (saved.payload === undefined) {
    throw new Error("服务器未返回已保存的作品数据，请重试");
  }
  return saved.payload;
}

export async function listCreations<T>(): Promise<T[]> {
  const response = await apiRequest<{ items: Array<{ payload: T }> }>("/api/creations");
  return response.items.map(item => item.payload).filter(Boolean);
}
