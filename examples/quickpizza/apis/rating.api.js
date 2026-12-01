import { get, post, del } from '../lib/http.js';

// Đánh giá pizza. Body: { pizza_id, stars } → 201 { id, pizza_id, stars }
export function createRating(token, pizzaId, stars) {
  return post('/api/ratings', { pizza_id: pizzaId, stars }, { name: 'POST /api/ratings', token });
}

// Danh sách đánh giá của user → 200 { ratings: [ { id, pizza_id, stars } ] }
export function listRatings(token) {
  return get('/api/ratings', { name: 'GET /api/ratings', token });
}

// Xoá 1 đánh giá → 204
// Tag name dùng ":id" để mọi rating id gom về 1 dòng metric (tránh cardinality explosion)
export function deleteRating(token, ratingId) {
  return del(`/api/ratings/${ratingId}`, { name: 'DELETE /api/ratings/:id', token });
}
