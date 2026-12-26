import type { Evidence } from "./evidence";
import type { Report } from "./schema";
type Entry = Report[keyof Report][number];

const digits = "零一二三四五六七八九";
function decimal(input: string) {
  const value = input.replaceAll("两", "二").replaceAll("〇", "零");
  if (!/[十百千]/.test(value))
    return String(Number([...value].map((c) => digits.indexOf(c)).join("")));
  let sum = 0,
    unit = 0;
  for (const c of value) {
    const factor: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
    if (factor[c]) {
      sum += (unit || 1) * factor[c];
      unit = 0;
    } else unit = digits.indexOf(c);
  }
  return String(sum + unit);
}

// Normalize both endpoints together so neither endpoint becomes a bare number.
function normalizeRanges(text: string) {
  const value = (s: string) => (/^\d/.test(s) ? String(Number(s)) : decimal(s));
  return text
    .replace(
      /([一二三四五六七八九])、?([二三四五六七八九])十(?=\s*(?:秒|分钟|米|万|元|台|套|帧))/g,
      (_, a, b) => decimal(a) + "0~" + decimal(b) + "0",
    )
    .replace(
      /(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千]+)\s*(毫米|厘米|公里|米|万元?|元|分钟|小时|秒|台|套|个|座|处|帧|%)?\s*(?:[-~—–−〜至到]+)\s*(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千]+)\s*(毫米|厘米|公里|米|万元?|元|分钟|小时|秒|台|套|个|座|处|帧|%)/g,
      (all, a, u, b, v) =>
        u && u.replace("万元", "万") !== v.replace("万元", "万")
          ? all
          : value(a) + "~" + value(b) + v,
    );
}

function normalize(input: string) {
  return (
    normalizeRanges(
      input
        .replace(/[①-⑳]/g, " ")
        .normalize("NFKC")
        .replace(/\b[\w.-]+\.(?:m4a|mp3|wav|aac|mp4|mov|flac)\b/gi, " ")
        .replace(
          /\b[A-Z]{2,}\s+\d+(?:\.\d+)*(?![\d.]|\s*(?:台|套|万|元|米|个|份|月|号|日|年|%|秒|小时))/g,
          " ",
        )
        .replace(
          /[A-Za-z][A-Za-z0-9]*\s*[-‐‑–—−]\s*(?:录音|微信|随记|项目卡|未注明渠道)\s*[-‐‑–—−]\s*(\d+)(?:的\1(?!\d|台|元|套|帧|秒|万))?/g,
          " ",
        ),
    )
      .replace(
        /([零〇一二两三四五六七八九十百千]+)万([零〇一二两三四五六七八九十百千]+)(?=\s*(?:帧|台|套|个|元|米|秒))/g,
        (_, a, b) => String(+decimal(a) * 10000 + +decimal(b)),
      )
      .replace(/(每|逐)\s*帧/g, (_, prefix) => prefix + "1帧")
      .replace(/\b[A-Za-z]+[-_]?\d+(?:[.-]\d+)*(?:[a-z]+)?\b/gi, (code) =>
        /^[A-Z]0\d+$/.test(code) ? code : " ",
      )
      .replace(/(?:说话人|发言人)\s*\d+/g, " ")
      .replace(
        /([零〇一二两三四五六七八九十百千]+)\s*(?:部|架)(?=设备|机器|主机|相机|手机)/g,
        "$1台",
      )
      // Indefinite articles in conversational replies carry no equipment quantity.
      .replace(
        /(?:一|1)\s*个(?=信儿|答复|回复|回信|说法|反馈|回应|交代|准信|回音)/g,
        "个",
      )
      .replace(/单(?=台|套|机(?!器))/g, "1")
      .replace(/双(?=台|套|机(?!器))/g, "2")
      .replace(/(\d)机(?!器)/g, "$1台")
      .replace(
        /([零〇一二两三四五六七八九十百千\d]+)部(?=设备|机器|主机|相机|手机)/g,
        "$1台",
      )
      .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
      .replace(/(\d+)万([1-9])(?![\d千百十])/g, "$1.$2万")
      .replace(/明日/g, "明天")
      .replace(/今日/g, "今天")
      .replace(/星期|礼拜/g, "周")
      .replace(/周天/g, "周日")
      .replace(
        /(?<!周)[零〇一二两三四五六七八九十百千]+(?=\s*(?:那周|年|月|日|号|点|台|套|座|处|帧|米|万|元|小时|分钟|秒|个))/g,
        decimal,
      )
      .replace(
        /(?<![\p{Script=Han}])[零〇一二两三四五六七八九十百千]+(?![\p{Script=Han}])/gu,
        decimal,
      )
      .replace(
        /(?<!周)[零〇一二两三四五六七八九十百千]*[十百千][零〇一二两三四五六七八九十百千]*(?=里面|那周|[，。！？]|$)/g,
        decimal,
      )
      .replace(/第(\d+)台/g, "$1号机")
      .replace(/(\d)\s+(?=[年月日号点万元米台套处座份个帧秒%])/g, "$1")
      .replace(/([年月])\s+(?=\d)/g, "$1")
      .replace(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, "$1年$2月$3日")
      .replace(
        /(?<![A-Za-z\d])(?<!\d:)(\d{1,2})[/-](\d{1,2})(?!\d|:\d)/g,
        "$1月$2日",
      )
      .replace(/(\d+)月(\d+)号/g, "$1月$2日")
      .replace(/(\d+月\d+日)\s*[／/]\s*(?=周)/g, "$1")
      .replace(/(\d+月\d+日)\s*[(]周([一二三四五六日])[)]/g, "$1周$2")
      .replace(/(?<!\d)0(\d)(?=[月日])/g, "$1")
      .replace(
        /(下午|晚上)\s*(\d{1,2})点/g,
        (_, part, h) => part + ((+h % 12) + 12) + ":00",
      )
      .replace(/(\d+)点(?!\d)/g, "$1:00")
      .replace(/(?<!\d)0(\d):/g, "$1:")
      .replace(/万元/g, "万")
      .replace(/(\d)\s*(?:块钱|人民币元)/g, "$1元")
      .replace(/(\d)\s*(?:千米|km)(?![a-z])/gi, "$1公里")
      .replace(/(\d)\s*mm(?![a-z])/gi, "$1毫米")
      .replace(/(\d)\s*cm(?![a-z])/gi, "$1厘米")
      .replace(/(\d)\s*m(?![a-z])/gi, "$1米")
  );
}
const tokens =
  /\b[A-Z]0\d+\b|(?:\d{4}年)?\d{1,2}月\d{1,2}日?|\d{4}年|\d{1,2}:\d{2}(?::\d{2})?|(?:上|下|本|这)?周[一二三四五六日天]|今天|明天|后天|昨天|次日|今日|明日|上午|下午|中午|晚上|月底|月初|\d+(?:\.\d+)?(?:~\d+(?:\.\d+)?)?(?:亿元?|万|千元|元|块钱|公里|千米|毫米|厘米|米|吨|公斤|台|套|处|座|份|个|帧|号|日|月|%|分钟|小时|秒)?/gu;
function numbers(text: string) {
  return text.match(tokens) ?? [];
}

export function numericTokens(text: string) {
  return numbers(normalize(text));
}

// Only check an explicit date-weekday pair. Never assume the machine's year.
function calendar(text: string, year?: number) {
  const issues: string[] = [];
  const paired =
    /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日?\s*[（(,]?\s*(?:本|这)?周([一二三四五六日])/g;
  const reversed =
    /(?:本|这)?周([一二三四五六日])\s*[（(,]?\s*((?:\d{4}年)?\d{1,2}月\d{1,2}日?)/g;
  for (const [, y, m, d, day] of text
    .replace(reversed, "$2周$1")
    .matchAll(paired)) {
    const actualYear = y ? Number(y) : year;
    if (!actualYear) continue;
    const date = new Date(Date.UTC(actualYear, +m - 1, +d));
    if (
      date.getUTCMonth() !== +m - 1 ||
      date.getUTCDate() !== +d ||
      "日一二三四五六"[date.getUTCDay()] !== day
    )
      issues.push(m + "月" + d + "日与周" + day + "不符");
  }
  return issues;
}
export function calendarYear(rows: Evidence[]) {
  const years = new Set(
    rows.flatMap((row) =>
      Array.from(normalize(row.text).matchAll(/(\d{4})年\d+月/g), (m) => +m[1]),
    ),
  );
  return years.size === 1 ? [...years][0] : undefined;
}
export function unsupported(
  entry: Entry,
  refs: Evidence[],
  checkNames: (fields: string[], refs: Evidence[]) => string[],
  year?: number,
) {
  const fields = [entry.text];
  if ("target" in entry)
    fields.push(entry.target, entry.time, entry.channel, entry.constraints);
  if ("field" in entry) fields.push(entry.field);
  if ("reason" in entry) fields.push(entry.reason);
  const present = new Set(
    refs
      .flatMap((e) => [e.clean, e.context, e.recordingHeader ?? ""])
      .flatMap((x) => numbers(normalize(x))),
  );
  // Only infer totals for explicitly added quantities of the same kind in one citation.
  for (const e of refs) {
    const source = normalize(e.clean);
    if (
      /视频|画面|帧|影像/.test(source) &&
      /每(?:一|1)?张(?:图像|画面|影像|图片|有时间|对应时间)/.test(source)
    )
      present.add("1帧");
    // Anchor a weekday to the cited recording, never to today or an unrelated card.
    const header = normalize(e.recordingHeader ?? "");
    const origin = header.match(/(\d{4})年(\d+)月(\d+)日/);
    if (origin && !calendar(header).length) {
      for (const [, week, day] of source.matchAll(
        /(?<![上下本这周])([本这下]?)周([一二三四五六日])/g,
      )) {
        const d = new Date(Date.UTC(+origin[1], +origin[2] - 1, +origin[3]));
        const offset =
          "一二三四五六日".indexOf(day) -
          ((d.getUTCDay() + 6) % 7) +
          (week === "下" ? 7 : 0);
        if (!week && offset < 0) continue;
        d.setUTCDate(d.getUTCDate() + offset);
        present.add(
          d.getUTCFullYear() +
            "年" +
            (d.getUTCMonth() + 1) +
            "月" +
            d.getUTCDate() +
            "日",
        );
      }
    }
    for (const s of [source, normalize(e.context), header]) {
      for (const [, y, md] of s.matchAll(
        /(?:(\d{4})年)?(\d{1,2}月\d{1,2}日)/g,
      )) {
        const actual = y ? +y : year;
        if (!actual) continue;
        const [month, day] = md.match(/\d+/g)!.map(Number);
        const date = new Date(Date.UTC(actual, month - 1, day));
        if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
          continue;
        const weekday = "周" + "日一二三四五六"[date.getUTCDay()];
        if (y || s.includes(md + weekday)) present.add(actual + "年" + md);
        if (y) present.add(weekday);
      }
    }
    for (const [, a, unit, b] of source.matchAll(
      /(?<![\d.])(\d+)(台|套)(?:加上?|和|与|另加|再加|另配|外加|\+)(\d+)\2/g,
    )) {
      present.add(String(Number(a) + Number(b)) + unit);
    }
    if (/一主一备|一用一备/.test(source)) {
      present.add("1台");
      present.add("2台");
    }
    for (const [, unit] of source.matchAll(
      /(?:两|2)(?:个|家|处|组|座|方|地|边|部门|现场)[^，。；\n]{0,8}各1(套|台)/g,
    ))
      present.add("2" + unit);
  }
  const units: Record<string, [string, number]> = {
    万: ["元", 10000],
    千元: ["元", 1000],
    元: ["元", 1],
    米: ["毫米", 1000],
    厘米: ["毫米", 10],
    毫米: ["毫米", 1],
    公里: ["毫米", 1000000],
    分钟: ["秒", 60],
    小时: ["秒", 3600],
    秒: ["秒", 1],
  };
  function baseUnit(token: string): string {
    const range = token.match(/^(\d+(?:\.\d+)?)~(\d+(?:\.\d+)?)([^\d.]+)$/);
    if (range)
      return (
        baseUnit(range[1] + range[3]) + "~" + baseUnit(range[2] + range[3])
      );
    const match = token.match(/^(\d+(?:\.\d+)?)([^\d.]+)$/);
    if (!match || !units[match[2]]) return token;
    const [unit, scale] = units[match[2]];
    return Number((Number(match[1]) * scale).toPrecision(14)) + unit;
  }
  for (const t of [...present]) {
    present.add(baseUnit(t));
    const count = t.match(/^(\d+)(台|套|个)$/);
    if (
      count &&
      (count[2] !== "个" ||
        refs.some(
          (row) =>
            /设备|机器人|机器|主机|相机|系统|套装/.test(row.clean) ||
            (/借|试用/.test(row.clean) &&
              refs.some((r) =>
                /(?:来|带|借|送|试用)\d+个(?:[，。？！?]|$)/.test(
                  normalize(r.clean),
                ),
              )),
        ))
    ) {
      for (const unit of ["台", "套", "个"]) present.add(count[1] + unit);
    }
    if (/^\d{4}年/.test(t)) {
      present.add(t.slice(0, 5));
      present.add(t.slice(5));
    }
    if (/月\d+日?$/.test(t)) {
      const [month, day] = t.replace(/^\d{4}年/, "").split("月");
      present.add(month + "月");
      present.add(day);
      present.add(day.replace("日", "号"));
    }

    if (/周/.test(t)) present.add(t.slice(-2));
    if (/^\d+(?:号|个)$/.test(t)) present.add(t.slice(0, -1));
  }
  const normalized = fields.map(normalize);
  // No year in the material: compare the quoted month/day and weekday as a pair.
  if (!year)
    for (const text of normalized) {
      for (const [pair, full, md, weekday] of text.matchAll(
        /((?:\d{4})年(\d+月\d+日))(周[一二三四五六日])/g,
      )) {
        if (
          !calendar(pair).length &&
          refs.some(
            (e) =>
              normalize(e.clean).includes(md + weekday) &&
              !/\d{4}年/.test(normalize(e.clean)),
          )
        )
          present.add(full);
      }
    }
  const missing = normalized
    .flatMap(numbers)
    .filter((t) => !present.has(t) && !present.has(baseUnit(t)));
  return [
    ...new Set([
      ...missing,
      ...normalized.flatMap((t) => calendar(t, year)),
      ...checkNames(fields, refs),
    ]),
  ];
}
