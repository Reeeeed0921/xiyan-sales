const surname =
  "[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹苏潘葛范彭郎鲁韦马苗方任袁柳唐罗薛雷贺倪汤殷毕郝安傅齐康伍余顾萧黄穆尹姚邱汪江郭林钟徐高夏蔡田胡霍万卢程陆翁丁邓曾叶董肖梁廖杜崔熊谭段侯黎石毛孟白龙邵宋戴邢翟阎闫刘龚洪武贾易文包兰付井宁温俞纪舒赖蓝庄蒲成欧解曲]";
import type { Evidence } from "./evidence";
const title =
  "(?:工程师|老师|教授|博士|师傅|主任|经理|总监|先生|女士|主管|院长|局长|总(?!额|价|计|体|部)|工(?!程|作|具|艺|期))";
const titled = new RegExp(surname + title, "gu");
const full = "(?:欧阳|上官|司马|诸葛|" + surname + ")[\\p{Script=Han}]{1,2}?";
const intro = new RegExp(
  "(?:我是|我叫|这边是)(" + full + ")(?=[，。！？、\\s]|$)",
  "u",
);
const person = new RegExp(
  "(?:^|[\\s｜/：:（]|经办|联系人|我是|我叫|对接人)(" +
    full +
    ")(?=[（(，。:：\\s/]|在会议|是吧|对吧|表示|说|确认|负责|$)",
  "gu",
);
const greeting = new RegExp("^(?:您好|你好)[，, ]+(" + full + ")[。！]", "u");
const numbered = /^(?:说话人\s*\w+|发言人\s*\w+|\d+号)/;
const heading =
  /^(?:\[?\d\d:\d\d:\d\d\]?\s*)?((?:说话人|发言人)\s*\w+|\d+号)\s*[:：]?\s*(.*)$/u;

function unique(values: Set<string>) {
  return values.size === 1 ? [...values][0] : undefined;
}

// Prefer explicit self-introductions. Infer a vocative only at a turn boundary,
// never from a name mentioned in passing. Abstain when signals disagree.
export function annotateSpeakers(rows: Evidence[]) {
  const turns = rows
    .filter((e) => e.source === "录音")
    .map((e) => ({ e, m: heading.exec(e.clean) }));
  const direct = new Map<string, Set<string>>(),
    addressed = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, id: string, value: string) {
    const names = map.get(id) ?? new Set<string>();
    names.add(value);
    map.set(id, names);
  }
  const address = new RegExp(
    "^(?:啊|哎)?(" + surname + title + ")(?:[，,！!：: ]|我|您)",
    "u",
  );
  turns.forEach(({ m, e }, i) => {
    if (!m) return;
    const [, id, body] = m;
    e.speaker = id;
    const self = intro.exec(body)?.[1] ?? greeting.exec(body)?.[1];
    if (self) add(direct, id, self);
    const next = turns[i + 1]?.m;
    const called = address.exec(body)?.[1];
    if (
      called &&
      next &&
      next[1] !== id &&
      (/[？?]$/.test(body) || /^(嗯|是|对|啊|好的|行)/.test(next[2]))
    )
      add(addressed, next[1], called);
  });
  for (const { e } of turns) {
    if (!e.speaker) continue;
    const candidates = direct.get(e.speaker) ?? addressed.get(e.speaker);
    if (candidates) e.speakerName = unique(candidates);
  }
}

export function nameChecker(rows: Evidence[]) {
  const known = new Set<string>();
  for (const row of rows) {
    const text = row.clean;
    for (const name of text.match(titled) ?? []) known.add(name);
    for (const match of text.matchAll(person)) {
      const name = match[1];
      const after = text.slice(match.index + match[0].length);
      const namedContext = /(?:我是|我叫|经办|联系人|对接人|｜|^\d+:\d+ )/.test(
        text.slice(0, match.index) + match[0].slice(0, -name.length),
      );
      if (
        namedContext ||
        /^(?:[（(:：]|在会议|对吧|表示|说|负责)/.test(after)
      ) {
        if (
          !/^(?:周[一二三四五六日天]|方[案式]|金[额融]|程[序度]|任[务何]|安[全排]|文[件档]|成[本交])/.test(
            name,
          )
        )
          known.add(name);
      }
    }
    if (row.speakerName) known.add(row.speakerName);
  }
  const aliases = new Map<string, string[]>();
  for (const name of known) {
    const group = [...known].filter((n) => n[0] === name[0]);
    const fullNames = group.filter((n) => !n.match(titled));
    aliases.set(name, fullNames.length === 1 ? group : [name]);
  }
  const mapped = new Set(
    rows.flatMap((row) => (row.speakerName ? [row.speakerName] : [])),
  );
  return (fields: string[], refs: Evidence[]) => {
    const audio = refs.filter(
      (e) => e.source === "录音" && e.speaker && numbered.test(e.speaker),
    );
    // With an unresolved speaker there is no reliable negative name evidence.
    if (audio.some((e) => !e.speakerName)) return [];
    const missing: string[] = [];
    for (const name of known) {
      if (!fields.some((f) => f.includes(name))) continue;
      if (
        refs.some((e) =>
          aliases
            .get(name)!
            .some(
              (n) =>
                e.text.includes(n) ||
                e.context.includes(n) ||
                e.speakerName === n,
            ),
        )
      )
        continue;
      // Numbered conversations can refer to an unnamed listener. Only compare resolved identities.
      if (audio.length && !aliases.get(name)!.some((n) => mapped.has(n)))
        continue;
      missing.push(name);
    }
    return missing;
  };
}
