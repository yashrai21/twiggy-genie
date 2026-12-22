export * from "./db/db.js";
export * from "./db/migrations.js";
export * from "./domain/errors.js";
export * from "./domain/types.js";
export * from "./domain/policy.js";
export * from "./domain/untrusted.js";
export * from "./domain/geo.js";
export * from "./domain/pricing.js";
export * from "./domain/hours.js";
export * from "./services/events.js";
export * from "./services/auth.js";
export * from "./services/catalog.js";
export * from "./services/cart.js";
export * from "./services/checkout.js";
export * from "./services/orders.js";
export * from "./services/weather.js";
export * from "./services/geocode.js";
export * from "./services/groups.js";
export * from "./dataset/csv.js";
export * from "./dataset/normalize.js";
export * from "./dataset/importer.js";

import type { Db } from "./db/db.js";
import { AuthService } from "./services/auth.js";
import { CartService } from "./services/cart.js";
import { CatalogService } from "./services/catalog.js";
import { CheckoutService } from "./services/checkout.js";
import { EventBus } from "./services/events.js";
import { OrderService } from "./services/orders.js";
import { WeatherService } from "./services/weather.js";
import { GeocodeService } from "./services/geocode.js";
import { GroupService } from "./services/groups.js";

export interface Services {
  db: Db;
  bus: EventBus;
  auth: AuthService;
  catalog: CatalogService;
  cart: CartService;
  orders: OrderService;
  checkout: CheckoutService;
  weather: WeatherService;
  geocoder: GeocodeService;
  groups: GroupService;
}

export function createServices(db: Db, opts: { weather?: WeatherService; geocoder?: GeocodeService } = {}): Services {
  const bus = new EventBus();
  const geocoder = opts.geocoder ?? new GeocodeService();
  const orders = new OrderService(db, bus);
  const catalog = new CatalogService(db);
  return {
    db,
    bus,
    auth: new AuthService(db, geocoder),
    catalog,
    cart: new CartService(db, bus),
    orders,
    checkout: new CheckoutService(db, bus, orders, geocoder),
    geocoder,
    weather: opts.weather ?? new WeatherService(),
    groups: new GroupService(db, bus, catalog),
  };
}
