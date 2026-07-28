import { normalizeStoreApplication, planStoreReview } from "../context/store-policy.mjs";

export function createStoreService({ createId, createSlug, notificationRepository, now, storeRepository }) {
  return {
    findManaged(user) {
      return storeRepository.findManagedByOwner(user.id);
    },
    getApplication(userId) {
      return storeRepository.findLatestByOwner(userId);
    },
    async submitApplication(userId, input) {
      const timestamp = now();
      const application = normalizeStoreApplication(input, timestamp);
      const existing = await storeRepository.findLatestByOwner(userId);
      if (existing?.status === "active") throw Object.assign(new Error("当前账号已经开通店铺"), { statusCode:409 });
      if (existing?.status === "pending") throw Object.assign(new Error("店铺申请正在审核中，请勿重复提交"), { statusCode:409 });
      if (existing?.status === "disabled") throw Object.assign(new Error("该店铺已被停用，请联系平台客服处理"), { statusCode:403 });
      const record = existing ? application : {
        id:createId(),
        owner_id:userId,
        slug:createSlug(),
        ...application,
        created_at:timestamp,
      };
      return storeRepository.saveApplication(userId, existing, record);
    },
    listApplications(status) {
      return storeRepository.listApplications(status);
    },
    async reviewApplication(admin, storeId, input) {
      const current = await storeRepository.findById(storeId);
      const plan = planStoreReview(current, input, admin.id, now());
      const updated = await storeRepository.applyReview(storeId, plan.patch);
      if (current.owner_id) {
        await notificationRepository.save({
          id:createId(),
          user_id:current.owner_id,
          type:"store_review",
          title:plan.approved ? "店铺申请已通过" : "店铺申请需要修改",
          body:plan.approved ? `${current.name} 已开通，可以开始管理商品。` : plan.reason,
          data:{ store_id:current.id, decision:plan.decision },
          is_read:false,
          created_at:plan.patch.updated_at,
        });
      }
      return updated;
    },
  };
}
