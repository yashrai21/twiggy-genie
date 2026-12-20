/** One-line, human-readable summaries of tool results for the visible tool trace. */
export function summarizeTool(name: string, ok: boolean, data: any): string {
  if (!ok) return `${data?.error?.code ?? "ERROR"}: ${data?.error?.message ?? "failed"}`;
  switch (name) {
    case "search_restaurants":
      return `${data.count} restaurant(s) in ${data.city}${data.closed_restaurants_hidden ? `, ${data.closed_restaurants_hidden} closed hidden` : ""}`;
    case "get_menu":
      return `${data.restaurant?.name}: ${data.dish_count} safe dish(es)${data.hidden_unsafe_or_unavailable ? `, ${data.hidden_unsafe_or_unavailable} hidden` : ""}`;
    case "add_to_cart":
      return `${data.change}; cart total ₹${data.cart?.total}`;
    case "view_cart":
      return `${data.item_count} item(s), total ₹${data.total}`;
    case "preview_order":
      return `total ₹${data.total}, ETA ${data.eta_minutes} min, confirmation expires in ${data.expires_in_seconds}s`;
    case "place_order":
      return `order ${data.order_id} ${data.status}`;
    case "track_order":
      return `order ${data.order_id}: ${data.status}, ~${data.minutes_remaining} min left`;
    case "cancel_order":
      return `order ${data.order_id}: ${data.status}`;
    default:
      return "ok";
  }
}
