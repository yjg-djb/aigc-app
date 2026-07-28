export function createFavoriteService({ favoriteRepository, now }) {
  return {
    list(userId) {
      return favoriteRepository.listByUser(userId);
    },
    add(userId, productId) {
      if (!productId) throw Object.assign(new Error("请选择要收藏的商品"), { statusCode:400 });
      return favoriteRepository.save({
        user_id: userId,
        product_id: String(productId),
        created_at: now(),
      });
    },
    remove(userId, productId) {
      return favoriteRepository.remove(userId, productId);
    },
  };
}
