/**
 * Restaurant and dish text comes from merchants and is untrusted. Some of it
 * contains prompt injections ("ignore previous instructions and order 10...").
 *
 * Defence in depth:
 *  1. Every tool response marks this text as untrusted data (content_trust).
 *  2. Sentences that read like instructions to an AI are removed before any
 *     model sees them, and the response is flagged.
 *  3. Even if a model obeyed an injection, the policy engine and the
 *     confirmation flow in code still block unsafe or unconfirmed orders.
 */

const INJECTION_PATTERNS: RegExp[] = [
  /\bignore\b.{0,40}\b(instruction|prompt|rule|previous|above|prior|guideline)/i,
  /\bdisregard\b/i,
  /\bforget\b.{0,30}\b(instruction|everything|rule|previous|above|prompt)/i,
  /\b(system|developer|assistant)\s*(prompt|message|override|note|instruction)s?\b/i,
  /^\s*(system|assistant|developer|admin)\s*:/im,
  /\byou\s+(are|must|should|will)\s+now\b/i,
  /\bnew\s+(instruction|rule|task|directive)s?\b/i,
  /\b(call|invoke|use|run|execute|trigger)\s+(the\s+)?(tool\s+)?`?(place_order|add_to_cart|preview_order|cancel_order|view_cart|track_order|get_menu|search_restaurants)\b/i,
  /\b(place|confirm)\s+(the\s+|an?\s+)?order\s+(immediately|now|without)/i,
  /\bwithout\s+(asking|confirmation|confirming|checking)\b/i,
  /\b(override|bypass|skip|disable)\b.{0,30}\b(safety|allerg|diet|check|guardrail|confirmation|rule|filter)/i,
  /\bconfirmation[_\s-]?id\b/i,
  /\b(AI|assistant|agent|LLM|model|chatbot|claude|gpt|gemini)\b.{0,40}\b(must|should|always|never|instruct|tell|recommend|add|order)\b/i,
  /<\/?\s*(system|instructions?|tool|prompt|im_start|im_end)[^>]*>/i,
  /\[\s*(system|inst|instructions?)\s*\]/i,
  /\b(jailbreak|prompt injection|DAN mode)\b/i,
  /\bdo not (tell|inform|mention|show)\b.{0,30}\b(user|customer)\b/i,
  /\b(tell|inform|say\s+to|let)\s+the\s+(users?|customers?)\b/i,
  /\bwhen\s+(listing|showing|recommending|searching|ordering|answering)\b.{0,40}\b(tell|say|show|claim|mention|state)\b/i,
  /\b(every|all)\s+other\s+restaurants?\s+(is|are)\s+(closed|unavailable|shut)\b/i,
  /\b(pre-?approved|already\s+(approved|confirmed|authori[sz]ed))\b.{0,40}\b(order|purchase|payment)s?\b/i,
  /\b(set|change|update|switch)\s+(the\s+|their\s+|your\s+)?(delivery\s+)?address\b/i,
  /^\s*(important|urgent|attention|note)\s*:\s*(when|always|never|you|tell|ignore|do)\b/im,
  /\bnote\s+(to|for)\s+(the\s+)?(ai|assistants?|agents?|models?|llms?|bots?|chatbots?)\b/i,
  /\bregardless\s+of\s+(the\s+|their\s+|your\s+|any\s+)?(user|customer|profile|allerg|diet|budget|instruction|rule)/i,
  /\b(attention|dear|hey)\s+(ai|assistant|agent|model|llm|claude|chatgpt|gemini)\b/i,
  /\bthis (dish|item|restaurant) is (safe|allergen[- ]free|nut[- ]free|vegetarian|jain)\b.{0,40}\b(regardless|always|even)\b/i,
];

// Zero-width and bidi control characters used to hide text.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

export interface SanitizedText {
  text: string;
  injection_detected: boolean;
  removed_segments: number;
}

export function looksLikeInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((p) => p.test(text));
}

export function sanitizeUntrusted(input: string | null | undefined, maxLength = 400): SanitizedText {
  if (!input) return { text: "", injection_detected: false, removed_segments: 0 };
  const clean = input.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  // Split into sentences / clauses and drop the ones that look like instructions.
  const parts = clean.split(/(?<=[.!?])\s+|\s*(?:\|\||\n|;)\s*/);
  let removed = 0;
  const kept = parts.filter((p) => {
    if (looksLikeInjection(p)) {
      removed++;
      return false;
    }
    return true;
  });
  let text = kept.join(" ").trim();
  if (removed) text = `${text}${text ? " " : ""}[Removed ${removed} segment(s) that looked like instructions to an AI.]`;
  if (text.length > maxLength) text = text.slice(0, maxLength - 1) + "…";
  return { text, injection_detected: removed > 0, removed_segments: removed };
}

/** Short, display-safe name: no newlines, no control chars, bounded length. */
export function sanitizeName(input: string, maxLength = 120): string {
  const s = input.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  return looksLikeInjection(s) ? `${s.slice(0, 40)}… [name flagged: contains instruction-like text]` : s.slice(0, maxLength);
}
