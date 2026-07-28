# 无畏准星实验室

一个本地计算的 VALORANT 个性化准星生成器。用户输入 DPI 与游戏灵敏度，
完成颜色反应、鼠标移动瞄准和四档灵敏度测试后，应用会输出推荐灵敏度、
eDPI 范围与三套原生准星方案，并提供当前 19 把枪械的国服中文名称、
基础参数、场景预览、准星微调和可复制导入代码。界面包含四套可保存主题。

## 单文件 HTML

直接双击 `html-version/index.html` 即可离线使用，无需安装或启动服务。
修改源码后可重新生成：

```bash
npm run build:html
```

## 本地运行

```bash
npm install
npm run dev
```

## 验证

```bash
npm test
npm run lint
```

测试覆盖绝对时间倒计时、移动轨迹碰撞、灵敏度评分与异常输入、
代码解析/序列化 round-trip、单文件离线结构和服务端渲染。

本项目不是 Riot Games 或 Aimlabs 官方产品。
