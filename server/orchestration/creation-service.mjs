export function createCreationService({ creationRepository, createId, now }) {
  return {
    list(userId) {
      return creationRepository.listByUser(userId);
    },
    save(userId, payload = {}) {
      const timestamp = now();
      return creationRepository.save({
        id: createId(),
        user_id: userId,
        product_id: payload?.productId || payload?.product_id || null,
        title: payload?.title || null,
        payload,
        status: "draft",
        created_at: timestamp,
        updated_at: timestamp,
      });
    },
  };
}
