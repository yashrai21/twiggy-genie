/** Demo personas: shared logins seeded on boot, and the "Try as …" buttons on the landing page. */
export const DEMO_USERS = [
  { key: "veg", email: "demo.veg@twiggy.test", name: "Asha (demo)", city: "Bengaluru", address: "12th Main, Indiranagar", diet: "veg", allergens: ["peanut"], default_budget: 500, blurb: "Vegetarian, allergic to peanuts, Bengaluru, ₹500 budget" },
  { key: "jain", email: "demo.jain@twiggy.test", name: "Mehul (demo)", city: "Mumbai", address: "Linking Road, Bandra West", diet: "jain", allergens: [], default_budget: 400, blurb: "Jain (no onion, garlic or root vegetables), Mumbai, ₹400 budget" },
  { key: "nonveg", email: "demo.nonveg@twiggy.test", name: "Farhan (demo)", city: "Hyderabad", address: "Road No. 12, Banjara Hills", diet: "nonveg", allergens: ["shellfish"], default_budget: 2500, blurb: "Eats everything except shellfish, Hyderabad, ₹2,500 budget" },
] as const;
