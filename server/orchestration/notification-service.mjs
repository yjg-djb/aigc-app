export function createNotificationService({ notificationRepository }) {
  return {
    list(userId) {
      return notificationRepository.listByUser(userId);
    },
    async markRead(userId, ids) {
      if(!Array.isArray(ids)||ids.length<1||ids.length>50||ids.some(id=>typeof id!=="string"||!id.trim())||new Set(ids).size!==ids.length){
        const error=new Error("ids must contain 1 to 50 unique notification ids");
        error.statusCode=400;
        error.code="NOTIFICATION_READ_INVALID";
        throw error;
      }
      await notificationRepository.markRead(userId, ids);
      return { ok:true };
    },
  };
}
