import {
  splitEvidence,
  type Evidence,
  type Scene,
  type Materials,
  type Source,
} from "./evidence";
import { requestSchema } from "./schema";
export function appendMaterial(
  context: { scene: Scene; materials: Materials },
  source: Source,
  text: string,
  original: Evidence[],
) {
  const previous = context.materials[source];
  // An untimed WeChat line otherwise becomes part of the previous timed message.
  const separator =
    source === "微信" && !/^\d{1,2}[:：]\d{2}/.test(text)
      ? "\n以下为新消息\n"
      : "\n";
  const materials = {
    ...context.materials,
    [source]: previous ? previous + separator + text : text,
  };
  if (!requestSchema.safeParse({ ...context, materials }).success) return null;
  const evidence = splitEvidence(context.scene, materials);
  const before = new Map(original.map((e) => [e.id, e.text]));
  const added = evidence.filter((e) => !before.has(e.id)).map((e) => e.id);
  if (
    !added.length ||
    evidence.length > 600 ||
    evidence.some((e) => before.has(e.id) && before.get(e.id) !== e.text)
  )
    return null;
  return { materials, evidence, added };
}
