import type { Dish, Restaurant, UserProfile } from "../domain/types.js";

const num = (v: unknown) => (v == null ? null : Number(v));

export function toUser(r: any): UserProfile {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    phone: r.phone,
    address: r.address,
    city: r.city,
    lat: num(r.lat),
    lng: num(r.lng),
    diet: r.diet,
    allergens: r.allergens ?? [],
    default_budget: Number(r.default_budget),
    is_eval: !!r.is_eval,
  };
}

export function toRestaurant(r: any): Restaurant {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    cuisines: r.cuisines ?? [],
    city: r.city,
    area: r.area,
    lat: num(r.lat),
    lng: num(r.lng),
    rating: num(r.rating),
    is_open: !!r.is_open,
    opening_hours: r.opening_hours,
    avg_prep_minutes: num(r.avg_prep_minutes),
    image_url: r.image_url,
  };
}

export function toDish(r: any): Dish {
  return {
    id: r.id,
    restaurant_id: r.restaurant_id,
    name: r.name,
    description: r.description ?? "",
    cuisine: r.cuisine,
    category: r.category,
    diet_type: r.diet_type,
    jain_friendly: !!r.jain_friendly,
    spice_level: Number(r.spice_level),
    allergens: r.allergens ?? [],
    price: Number(r.price),
    prep_minutes: Number(r.prep_minutes),
    rating: num(r.rating),
    is_available: !!r.is_available,
    image_url: r.image_url,
  };
}
