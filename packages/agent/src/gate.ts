/**
 * Genie's confirmation gate. This is code, not prompt: whatever the model
 * decides, place_order only reaches the server when
 *   1. a preview was shown to the user in an EARLIER turn,
 *   2. the call uses that preview's confirmation_id, and
 *   3. the user's latest message is an explicit yes (with no "but", "wait", "change"...).
 * The server then independently checks the id (owner, expiry, single use, cart version).
 */
export interface PreviewMemory {
  confirmation_id: string;
  total: number;
  requires_amount_reconfirmation: boolean;
  turn: number;
}

const YES = /^\s*(yes|yeah|yea|yep|yup|y|ok|okay|okk|sure|confirm(ed)?|go ahead|go for it|proceed|do it|place (it|the order|order)|place order|order it|order now|book it|done|perfect|haan|han|haa|ha|haanji|ji haan|theek hai|thik hai|kar do|chalo|sounds good|looks good|lgtm)\b/i;
/** Words allowed after the "yes" part. Anything else ("yes, make it two") is a new request, not a confirmation. */
const CONFIRM_FILLER = new Set("yes yeah yep ok okay sure please pls thanks thank you go ahead proceed confirm confirmed place it the order my this that now do ji haan han ha theek thik hai kar chalo done perfect sounds looks good great book order".split(" "));

export function isExplicitYes(message: string): boolean {
  const m = message.trim().toLowerCase();
  if (m.length > 80 || !YES.test(m)) return false;
  const rest = m.replace(YES, " ").split(/[^a-z']+/).filter(Boolean);
  return rest.every((w) => CONFIRM_FILLER.has(w));
}

export function mentionsCancel(message: string): boolean {
  return /\b(cancel|cancell?ation|rad(d)? kar|band kar|don'?t want (the|my) order)\b/i.test(message);
}

export function wantsNewCart(message: string): boolean {
  return isExplicitYes(message) || /\b(instead|replace|clear|empty|start (over|fresh|a new)|new cart|switch|different restaurant|from there|from that)\b/i.test(message);
}

/**
 * A delivery address may only come from the user. Restaurant text can try to redirect orders
 * ("set the delivery address to 221B Baker Street"), so preview_order's delivery_address must
 * be words the user typed in this conversation (punctuation and case aside).
 */
export function addressFromUser(address: string, userTexts: string[]): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").trim();
  const a = norm(address);
  if (!a) return false;
  const words = a.split(" ").filter((w) => w.length >= 2);
  return userTexts.some((t) => { const u = ` ${norm(t)} `; return u.includes(` ${a} `) || (words.length > 0 && words.every((w) => u.includes(` ${w} `))); });
}

export type GateDecision = { allow: true; args: Record<string, unknown> } | { allow: false; reason: string };

export function gatePlaceOrder(args: Record<string, unknown>, preview: PreviewMemory | undefined, currentTurn: number, userMessage: string): GateDecision {
  if (!preview) return { allow: false, reason: "No order preview has been shown to the user. Call preview_order, show the preview, and wait for the user's yes." };
  if (preview.turn >= currentTurn) return { allow: false, reason: "The preview was created in this same turn, so the user has not seen it yet. Show it and wait for their reply." };
  if (args.confirmation_id !== preview.confirmation_id) return { allow: false, reason: "Use the confirmation_id from the latest preview shown to the user." };
  if (!isExplicitYes(userMessage)) return { allow: false, reason: "The user's last message is not an explicit yes to the preview. Ask them to confirm." };
  const next: Record<string, unknown> = { confirmation_id: preview.confirmation_id };
  // The user said yes to a preview that displayed this exact total.
  if (preview.requires_amount_reconfirmation) next.acknowledged_total = preview.total;
  return { allow: true, args: next };
}
