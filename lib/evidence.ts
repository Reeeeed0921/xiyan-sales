export const sources = ["项目卡", "录音", "随记", "微信"] as const;
export type Source = (typeof sources)[number];
export const sceneIds = ["A", "B", "C", "X"] as const;
export type Scene = (typeof sceneIds)[number];
export type Materials = Record<Source, string>;
export interface Evidence {
  id: string;
  source: Source;
  text: string;
  context: string;
}

export function splitEvidence(scene: Scene, input: Materials): Evidence[] {
  return sources.flatMap((source) => {
    let context = "";
    const lines = input[source].split(/\r?\n/).filter((line) => line.trim());
    const chunks: string[] = [];
    for (const line of lines) {
      // Keep the sender, body and any table rows together.
      if (
        source === "微信" &&
        chunks.length &&
        !/^(\d{1,2}:\d{2}|\d+ 月 .*日｜)/.test(line) &&
        /^\d{1,2}:\d{2}/.test(chunks.at(-1)!)
      ) {
        chunks[chunks.length - 1] += "\n" + line;
      } else chunks.push(line);
    }
    return chunks.map((text, index) => {
      if (
        (source === "录音" && /^片段\s*\d+/.test(text)) ||
        (source === "微信" && /^\d+ 月 .*日｜/.test(text))
      )
        context = text;
      return {
        id: scene + "-" + source + "-" + String(index + 1).padStart(2, "0"),
        source,
        text,
        context: context === text ? "" : context,
      };
    });
  });
}
