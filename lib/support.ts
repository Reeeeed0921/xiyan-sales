import type { Evidence } from "./evidence";
import type { Report } from "./schema";

type Entry = Report[keyof Report][number];

// Compare complete tokens, never substrings of different numbers or concatenated snippets.
const tokens =
  /(?:\d{4}年)?\d{1,2}月\d{1,2}日?|\d{4}年|\d{1,2}:\d{2}(?::\d{2})?|(?:上|下|本|这)?周[一二三四五六日天]|(?:今天|明天|后天|昨天|次日|今日|明日|上午|下午|中午|晚上|月底|月初)|\d+(?:\.\d+)?(?:亿元?|万元?|千元|元|块钱|公里|千米|毫米|厘米|米|吨|公斤|台|套|处|座|份|个|帧|号|点|日|月|%|分钟|小时|秒)?|[零〇一二两三四五六七八九十百千]+(?:亿元?|万元?|元|米|台|套|处|座|帧|号|点|日|月|分钟|小时|秒)/gu;

// Only normalize unambiguous quantities and calendar components, not bare names.
function decimal(value: string) {
  const digit = (c: string) => "零一二三四五六七八九".indexOf(c);
  const [tens, ones] = value.replace(/两/g, "二").split("十");
  if (ones === undefined) return String(digit(tens));
  return String((tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0));
}
function normalize(value: string) {
  return value
    .normalize("NFKC")
    .replace(
      /(?<![零〇一二两三四五六七八九十百千])(?:[一二三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?=月|日|号|点|台|套|座|帧|米|万元?|元|小时|分钟|秒)/g,
      decimal,
    )
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, "$1年$2月$3日")
    .replace(/(?<![\d-])(\d{1,2})[/-](\d{1,2})(?!\d)/g, "$1月$2日")
    .replace(/星期|礼拜/g, "周")
    .replace(/周天/g, "周日")
    .replace(/(\d)\s+(?=[年月日号万元米台套座份个帧点%])/g, "$1")
    .replace(/([年月])\s+(?=\d)/g, "$1")
    .replace(/(\d{1,2})月(\d{1,2})号/g, "$1月$2日")
    .replace(/0(\d)(?=[月日])/g, (match, digit, offset, text) =>
      /\d/.test(text[offset - 1] ?? "") ? match : digit,
    );
}
function numbers(value: string) {
  return (normalize(value).match(tokens) ?? []).map((token) =>
    token.replace(/月(\d+)日?$/, "月$1日").replace(/万元$/, "万"),
  );
}

// A conservative name heuristic for Chinese business conversations. Avoid treating
// arbitrary two-character nouns, role labels or channel names as personal names.
const surname =
  "[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹苏潘葛范彭郎鲁韦马苗方任袁柳唐罗薛雷贺倪汤殷毕郝安傅齐康伍余顾萧黄穆尹姚邱汪江郭林钟徐高夏蔡田胡霍万卢程陆翁丁邓曾叶董肖梁廖杜崔熊谭段侯黎石毛孟白龙邵宋戴邢翟阎闫刘龚洪武贾易文包兰付井宁温俞纪舒赖蓝庄蒲成欧解曲]";
const name = "(?:欧阳|上官|司马|诸葛|" + surname + ")[\\p{Script=Han}]{1,2}?";
const titled = new RegExp(
  "(?:" +
    surname +
    "[\\p{Script=Han}]{0,2}?)(?:老师|教授|博士|师傅|主任|经理|总监|先生|女士|主管|院长|局长|总(?!额|价|计|体|部)|工(?!程|作|具|艺|期))",
  "gu",
);
const named = new RegExp(
  name +
    "(?=在|要|需|计划|打算|预计|估计|签约|签收|确认|表示|要求|提出|认为|负责|收到|回复|希望|说|建议|签字|同意|提供|承诺|明确|已|将|称|发送|转交|[：:])",
  "gu",
);
const directed = new RegExp(
  "(?:发给|交给|转给|给|通知|联系|收件人|对接人|负责人|客户|由|向)[:： ]*(" +
    name +
    ")(?=核对|说|在|要求|负责|确认|发送|跟进|转交|提供|审核|判定|[，。；、（\\s]|$)",
  "gu",
);
const recipient = new RegExp("^" + name + "$", "u");
function names(value: string) {
  const found = [
    ...(value.match(titled) ?? []),
    ...(value.match(named) ?? []),
    ...Array.from(value.matchAll(directed), (m) => m[1]),
  ];
  return found.filter(
    (n) =>
      !/^(周[一二三四五六日天]|任[务何]|方[面法]|何[种人]|包[含括]|工程|程[序度]|易[损碎]|万[元一]|金[属钱额]|方[案式]|易于|何时|毛重|安[排全]|成[本交]|单价|文[件档]|付[款费])/.test(
        n,
      ),
  );
}

export function unsupported(entry: Entry, citations: Evidence[]): string[] {
  const fields = [entry.text];
  if ("target" in entry)
    fields.push(entry.target, entry.time, entry.channel, entry.constraints);
  if ("field" in entry) fields.push(entry.field);
  if ("reason" in entry) fields.push(entry.reason);
  const source = citations.flatMap((e) => [e.text, e.context]);
  const present = new Set(source.flatMap(numbers));
  for (const token of [...present]) {
    if (/^\d{4}年/.test(token)) {
      present.add(token.slice(0, 5));
      present.add(token.slice(5));
    }
    if (/^\d+(年\d+)?月/.test(token))
      present.add(token.replace(/^\d{4}年/, "").split("月")[0] + "月");
    if (/月\d+日$/.test(token)) present.add(token.split("月")[1]);
    if (/周/.test(token)) present.add(token.slice(-2));
  }
  const missing = fields
    .flatMap(numbers)
    .filter((token) => !present.has(token));
  const people = fields.flatMap(names);
  if ("target" in entry) {
    for (const target of entry.target.split(/[、，,和与→\s]+/)) {
      if (recipient.test(target)) people.push(target);
    }
  }
  for (const person of people)
    if (!source.some((text) => text.includes(person))) missing.push(person);
  return [...new Set(missing)];
}
