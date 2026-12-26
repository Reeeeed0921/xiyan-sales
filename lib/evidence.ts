import { annotateSpeakers } from "./people";
export const standardSources = ["项目卡", "录音", "随记", "微信"] as const;
export const unspecified = "未注明渠道";
export const sources = [...standardSources, unspecified] as const;
export type Source = (typeof sources)[number];
export const sceneIds = ["A", "B", "C", "X"] as const;
export type Scene = (typeof sceneIds)[number];
export type Materials = Record<(typeof standardSources)[number], string> & {
  未注明渠道?: string;
};
export interface Evidence {
  id: string;
  source: Source;
  text: string;
  clean: string;
  context: string;
  recordingHeader?: string;
  speaker?: string;
  speakerName?: string;
}

const noise =
  /^(?:系统(?:消息|提示)[：:]\s*)?(?:你已添加了.+，现在可以开始聊天了。?|以下为新消息|(?:你|对方|“[^”]+”)撤回了一条消息|以上是打招呼的内容。?)$/;
const chatHeader = /^\d+\s*月.*日[｜|]/;
const message = /^\d{1,2}[:：]\d{2}/;

function cleanLine(source: Source, text: string) {
  // Repeated tabs encode empty spreadsheet cells, including trailing columns.
  const line = text.includes("\t\t")
    ? text.replace(/[^\S\t\n]+/g, " ")
    : text.trim().replace(/[^\S\n]+/g, " ");
  if (source !== "录音" && source !== "微信") return line;
  return line.replace(
    /^\[?(\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?\]?/,
    (_, a, b, c) => {
      const time = a.padStart(2, "0") + ":" + b;
      return c ? time + ":" + c : source === "录音" ? "00:" + time : time;
    },
  );
}

export function splitEvidence(scene: Scene, input: Materials): Evidence[] {
  const rows = sources.flatMap((source) => {
    const content = input[source] ?? "";
    let context = "";
    const chunks: { text: string; clean: string; start: number }[] = [];
    let inMessage = false;
    for (const match of content.matchAll(/([^\r\n]+)(\r\n|\n|\r|$)/g)) {
      const text = match[1],
        clean = cleanLine(source, text);
      if (!clean) continue;
      if (source === "微信" && noise.test(clean)) {
        inMessage = false;
        continue;
      }
      if (
        source === "微信" &&
        inMessage &&
        !message.test(clean) &&
        !chatHeader.test(clean)
      ) {
        const previous = chunks.at(-1)!;
        const end = match.index + text.length;
        previous.text = content.slice(previous.start, end);
        previous.clean += "\n" + clean;
      } else {
        chunks.push({ text, clean, start: match.index });
        inMessage = source === "微信" && message.test(clean);
      }
    }
    let recordingHeader: string | undefined;
    return chunks.map(({ text, clean }, index) => {
      if (
        source === "录音" &&
        /开始录音|转写时间|备忘录自动转写/.test(clean) &&
        /\d{4}[-./年]\d{1,2}[-./月]\d{1,2}/.test(clean)
      )
        recordingHeader = text;
      if (
        (source === "录音" && /^片段\s*\d+/.test(clean)) ||
        (source === "微信" && chatHeader.test(clean))
      )
        context = text;
      return {
        id: scene + "-" + source + "-" + String(index + 1).padStart(2, "0"),
        source,
        text,
        clean,
        ...(recordingHeader && recordingHeader !== text
          ? { recordingHeader }
          : {}),
        context: context === text ? "" : context,
      };
    });
  });
  annotateSpeakers(rows);
  return rows;
}
