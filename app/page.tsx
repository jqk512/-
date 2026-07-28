import type { Metadata } from "next";
import { CrosshairLab } from "./CrosshairLab";

export const metadata: Metadata = {
  title: "个性化 VALORANT 准星生成器",
  description:
    "输入 DPI，完成颜色反应与鼠标移动测试，生成可直接导入 VALORANT 的个性化原生准星代码。",
};

export default function Home() {
  return <CrosshairLab />;
}
