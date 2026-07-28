export function createNotificationService({ notificationRepository }) {
  return {
    list(userId) {
      return notificationRepository.listByUser(userId);
    },
    async markRead(userId, ids) {
      await notificationRepository.markRead(userId, Array.isArray(ids) ? ids : []);
      return { ok:true };
    },
  };
}
