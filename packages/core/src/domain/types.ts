export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];
export type DishDiet = "veg" | "egg" | "nonveg";

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number] | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  address: string;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  description: string;
  cuisines: string[];
  city: string;
  area: string | null;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  is_open: boolean;
  opening_hours: string | null;
  avg_prep_minutes: number | null;
  image_url: string | null;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  description: string;
  cuisine: string | null;
  category: string | null;
  diet_type: DishDiet;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number | null;
  is_available: boolean;
  image_url: string | null;
}

export const SPICE_LABELS = ["none", "mild", "medium", "hot"] as const;
