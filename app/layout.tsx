import "./style.css";
import type { ReactNode } from "react";
export const metadata = {
  title: "汐眼 · 销售助手",
  description: "核对拜访证据与销售跟进事项",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
