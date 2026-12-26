import type { Check, Gaps } from "../lib/agent";
import type { Update } from "./agent";
export type Reply = {
  points?: { text: string; refs: string[] }[];
  text: string;
  refs: string[];
  unconfirmed?: boolean;
};
export type Message =
  | { kind: "chat"; question: string; answer?: Reply; error?: string }
  | { kind: "draft"; target: string; internal: boolean; answer: Reply };
export type Item =
  | Message
  | { kind: "check" | "gaps" | "update" }
  | { kind: "checked"; checks: Check[] }
  | { kind: "diff"; update: Update; gaps?: Gaps };
export type Card = Item & { id: number };
export function appendCard(cards: Card[], item: Card, gaps?: Gaps) {
  if (
    ["check", "gaps", "update"].includes(item.kind) &&
    cards.some((c) => c.kind === item.kind)
  )
    return cards;
  if (item.kind !== "diff") return [...cards, item];
  return [
    ...cards.map((c) => (c.kind === "diff" && !c.gaps ? { ...c, gaps } : c)),
    item,
  ];
}
