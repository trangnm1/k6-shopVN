import { post } from '../lib/http.js';

// Xin gợi ý 1 chiếc pizza theo điều kiện → 200 { pizza: { id, name, ingredients, ... }, calories, vegetarian }
export function recommendPizza(token, restrictions) {
  return post('/api/pizza', restrictions, { name: 'POST /api/pizza', token });
}
