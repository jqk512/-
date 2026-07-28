import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "无畏准星实验室",
    template: "无畏准星实验室｜%s",
  },
  description:
    "通过 DPI、颜色反应、瞄准与灵敏度测试，输出推荐灵敏度并生成可直接导入 VALORANT 的个性化原生准星代码。",
  applicationName: "无畏准星实验室",
  keywords: [
    "VALORANT",
    "无畏契约",
    "准星生成器",
    "准星代码",
    "反应测试",
    "瞄准测试",
    "灵敏度测试",
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
