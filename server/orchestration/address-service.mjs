export function createAddressService({ addressRepository, createId, now }) {
  return {
    list(userId) {
      return addressRepository.listByUser(userId);
    },
    create(userId, input = {}) {
      if (!input.recipient || !input.phone || !input.detail) {
        throw Object.assign(new Error("请完整填写收货人、手机号和详细地址"), { statusCode:400 });
      }
      const timestamp = now();
      return addressRepository.create({
        id: createId(),
        user_id: userId,
        recipient: input.recipient,
        phone: input.phone,
        province: input.province || "",
        city: input.city || "",
        district: input.district || "",
        detail: input.detail,
        is_default: Boolean(input.isDefault),
        created_at: timestamp,
        updated_at: timestamp,
      });
    },
  };
}
