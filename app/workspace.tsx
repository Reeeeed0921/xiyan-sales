const paths = {
  chat: "M3 4h18v13H9l-6 4z M8 10h.2m4 0h.2m4 0h.2",
  report: "M5 3h10l4 4v14H5z M9 16v-3m3 3V8m3 8v-5",
  draft: "M4 5h16v12H9l-5 4z M8 9h8m-8 4h5",
  check: "M12 2 4 5v6q0 7 8 11 8-4 8-11V5z M8.5 11.5l2.5 2.5 5-5",
  gaps: "M9 4H5v17h14V4h-4 M9 2h6v4H9z M9 11h6m-6 5h4",
  update: "M20 8a9 9 0 1 0 0 9M20 3v5h-5 M8 12h8m-4-4v8",
  send: "M12 20V4m-7 7 7-7 7 7",
  plus: "M5 12h14M12 5v14",
  project: "M3 6V4h7l2 3h9v13H3z",
  file: "M5 3h10l4 4v14H5z M9 11h6m-6 4h6",
  menu: "M3 4h18v16H3z M9 4v16",
  close: "m6 6 12 12M6 18 18 6",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Wave() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 124 64"
      className="wave"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    >
      {Array.from({ length: 10 }, (_, i) => (
        <path
          key={i}
          d={`M${5 + i} ${34 + i * 1.4} C37 ${34 - i * 3} 40 ${-23 + i * 7} 66 ${24 + i * 2.8} S100 ${48 - i * 3.9} ${119 - i} ${27 + i * 1.1}`}
        />
      ))}
    </svg>
  );
}
export function Composer({
  value,
  change,
  send,
  disabled,
  project,
  open,
  controls,
}: {
  value: string;
  change: (text: string) => void;
  send: () => void;
  disabled: boolean;
  project: string;
  open: () => void;
  controls?: React.ReactNode;
}) {
  return (
    <div className="dock">
      {controls}
      <form
        className="promptBox"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim() && !disabled) send();
        }}
      >
        <textarea
          rows={2}
          aria-label="向汐眼提问"
          placeholder="问问汐眼，关于这个项目的任何问题…"
          value={value}
          maxLength={1000}
          disabled={disabled}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.nativeEvent.isComposing &&
              !e.shiftKey
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div>
          <button type="button" className="contextButton" onClick={open}>
            <Icon name="project" />
            {project} ﹀
          </button>
          <button
            className="send"
            aria-label="发送"
            disabled={disabled || !value.trim()}
          >
            <Icon name="send" />
          </button>
        </div>
      </form>
      <small>回答基于当前项目材料，重要信息请核对原文</small>
    </div>
  );
}
