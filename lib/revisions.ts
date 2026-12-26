import type { Check } from "./agent";

export function combineRevisions(checks: Pick<Check, "original" | "risks">[]) {
  return checks
    .map(({ original, risks }) => {
      if (!risks.length) return original;
      const sentences = risks.flatMap(({ revision }) =>
        revision.split(/(?<=[。！？!?])/u),
      );
      return [
        ...new Set(
          sentences
            .map((s) => s.trim())
            .filter(Boolean)
            .map((s) =>
              s.replace(/[，,；;]*$/, "").replace(/([^。！？!?])$/, "$1。"),
            ),
        ),
      ].join("");
    })
    .join("");
}
