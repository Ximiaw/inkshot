# Inkshot · VS Code 代码截图

在 VS Code 里选中代码，实时预览并复制图片，或把整个文件保存成一张 PNG 长图。排版和导出都在本地完成。

**[下载 VSIX（v0.2.0）](https://github.com/Ximiaw/inkshot/releases/download/v0.2.0/inkshot-0.2.0.vsix)** · [所有版本](https://github.com/Ximiaw/inkshot/releases) · [开发与测试](#开发与测试) · [MIT 许可证](LICENSE)

![Inkshot 预览面板，左侧展示极光背景下的 TypeScript 代码，右侧可调整主题、字号、边距和行号](media/preview.png)

## 快速上手

1. 在桌面版 VS Code 1.90 或更高版本中打开扩展视图，点击右上角的 **…** → **从 VSIX 安装**，选择下载的 `.vsix` 文件。
2. 选中一段连续代码，右键选择 **Inkshot: 代码截图**。要截取当前文件及尚未保存的修改，选择 **Inkshot: 整个文件截图**。
3. 在 **样式设置** 中调整字号、边距和行号。主题可选深色、浅色或跟随编辑器，背景可选六款渐变、纯色或透明。
4. 选择 **1×、2× 或 3×**，核对工具栏中的像素尺寸，再点击 **复制图片** 或 **保存 PNG**。

> 没有选区时，从命令面板执行 **Inkshot: 代码截图** 会截取整个文件，包括尚未保存的修改。

Inkshot 不上传或执行代码，只记住样式偏好。预览不会改动剪贴板。文件名默认显示，分享前可在 **样式设置** 中关闭。

## 预览与导出

重新选取代码会更新同一个预览面板，取消选择会保留上一张图。行号可以沿用源码行号、从 1 开始或隐藏。点击 **重置** 可恢复默认样式。

| 操作 | Windows / Linux | macOS |
| --- | --- | --- |
| 复制图片 | `Ctrl+C` | `⌘C` |
| 保存 PNG | `Ctrl+S` | `⌘S` |

快捷键在预览面板获得焦点时生效。点击缩放百分比可恢复 100%，点击 **适应窗口** 可查看整张图。缩放预览不会改变导出尺寸。

当按钮变为 **复制小图** 时，复制的图片会缩小，但仍包含所有行。要保留长图的清晰度，请用 **保存 PNG**。滚动位置不影响导出范围。生成期间可以取消，完成后再选择保存位置。

## 已知限制

- 一次仅支持**一个连续选区**或整个文件。制表符按编辑器的 Tab 宽度展开，公共缩进会被裁去，内部空行会保留。末尾的单个换行符不额外占一行。超长行自动折行，续行不重复显示行号。
- 截图使用编辑器字体和**内置词法高亮**，颜色可能与 VS Code 的 TextMate 或语义高亮不同。嵌套语法、模板插值和从注释中间开始的选区可能着色不准。
- 超出像素上限时，Inkshot 会**自动降低倍率**并在工具栏显示实际尺寸。部分看图软件无法打开特别高的 PNG，可降低倍率或缩小选区后再导出。

<details>
<summary>查看输入和图片尺寸上限</summary>

| 项目 | 上限 |
| --- | --- |
| 原始文本 | 50,000 行，2,000,000 个 UTF-16 代码单元 |
| 展开制表符后的文本 | 4,000,000 个 UTF-16 代码单元 |
| 单张画布 | 每边 16,384 像素，共 2,400 万像素 |
| 分段渲染的 PNG | 宽 16,384 像素，高 2,500,000 像素，共 5.12 亿像素 |
| PNG 文件 | 120 MB，长图超过此值时会缩小后重试 |

</details>

## 开发与测试

使用 Node.js 26 和 npm。在仓库根目录执行 `npm ci`，然后用 VS Code 打开该目录，按 `F5` 构建并启动扩展开发宿主。

| 命令 | 用途 |
| --- | --- |
| `npm run watch` | 监听源码改动并重新构建 |
| `npm run check` | 检查 TypeScript 类型 |
| `npm test` | 测试选区、缩进、换行、Unicode、排版、尺寸限制和消息校验 |
| `npm run test:ui` | 在无头浏览器中检查宽窄布局、主题、缩放、错误提示、复制和保存 |
| `npm run build` | 生成生产构建 |
| `npm run package` | 执行类型检查和生产构建，在仓库根目录生成 VSIX |

界面测试和基准默认查找本机的 Chromium、Chrome 或 Edge，也可用 `CHROME_PATH` 指定浏览器可执行文件。界面测试模拟 VS Code 宿主和剪贴板，截图保存在 `.test-results/`。

<details>
<summary>在 Linux 上验证真实 VS Code 宿主</summary>

安装桌面版 VS Code、Xvfb 和 xauth 后，在独立的虚拟显示器中运行以下命令。

```sh
npm run build
xvfb-run -a -s "-screen 0 1600x1000x24" sh -c 'INKSHOT_TEST_DISPLAY="$DISPLAY" node tests/host.mjs'
```

测试使用临时用户目录，读写虚拟显示器的图片剪贴板，通过保存对话框写入临时 PNG，并解码检查长图中的每一行。

| 环境变量 | 用途 |
| --- | --- |
| `VSCODE_PATH` | 指定 VS Code 可执行文件，默认使用 `/usr/share/code/code` |
| `INKSHOT_EXTENSION_PATH` | 指向解压后 VSIX 的 `extension` 目录，默认加载当前仓库 |
| `INKSHOT_TEST_LINES` | 指定长图测试行数，默认 `1000`，也可设为 `10000` |

</details>

<details>
<summary>源码结构与渲染流程</summary>

- [扩展宿主](src/extension.ts) 复用预览面板，管理选区订阅、样式偏好和保存对话框。[选区处理](src/selection.ts) 在读取文本前检查范围。
- [预览面板](src/webview/main.ts) 将连续修改合到下一帧。切换背景和主题会复用[分词](src/webview/highlight.ts)与[排版](src/webview/render.ts)结果。长图只绘制可见区域及其附近的内容。
- 预览和导出共用排版。普通图片由 Canvas 异步编码，[长图编码器](src/webview/png.ts) 将各段像素依次写入同一个压缩流，最终通过二进制消息把 PNG 交给宿主保存。

扩展没有第三方运行时依赖。TypeScript、esbuild、vsce 和 Playwright Core 仅用于开发、构建和测试。

</details>

## 基准测试

运行 `npm run bench:long -- 100 1000 10000` 可测量不同长度文件的预览与 PNG 导出耗时。以下为历史测量结果，实际耗时受字体、代码内容、图片尺寸和硬件影响。

<details>
<summary>长图基准的环境、方法与结果</summary>

在 Debian 13、Intel Core i7-12700H、无头 Edge 159.0.4402.72 上，使用默认样式、620 × 780 面板和生成的 TypeScript 代码。每组预热 1 次，测量 3 次，取中位数。

| 行数 | PNG 像素尺寸 | 预览 | 导出 |
| ---: | --- | ---: | ---: |
| 100 | 1024 × 5546 | 18.0 ms | 0.15 秒 |
| 1,000 | 1024 × 52346 | 21.7 ms | 1.83 秒 |
| 10,000 | 1011 × 506132 | 59.9 ms | 17.69 秒 |

预览计时包括消息处理、排版与等待渲染帧。导出从触发保存到 Webview 提交 PNG 数据为止。两项均不计入宿主启动、文件对话框和磁盘写入。

</details>

<details>
<summary>早期版本的短选区对照与复现方法</summary>

运行 `npm run bench`。脚本从 `~/.vscode/extensions/adpyke.codesnap-1.3.4` 加载 CodeSnap 的 Webview 模块和图像库，也可用 `CODESNAP_PATH` 指定其安装目录。只有这项对照测试需要安装 CodeSnap 1.3.4。

测试环境为 Debian 13、Intel Core i7-12700H、无头 Edge 159.0.4402.72。两边使用同一浏览器、同一组生成的 TypeScript 代码、16 px JetBrains Mono、26 px 行高、纯色背景、相同像素尺寸和 2× 倍率。每组预热 2 次，交替执行 9 次，取中位数。

| 样本 | PNG 像素尺寸 | Inkshot 预览 | CodeSnap 预览 | Inkshot 导出 | CodeSnap 导出 |
| --- | --- | ---: | ---: | ---: | ---: |
| 10 行 | 1058 × 866 | 0.3 ms | 1.8 ms | 13.7 ms | 193.0 ms |
| 100 行 | 1114 × 5546 | 1.3 ms | 11.3 ms | 92.7 ms | 908.6 ms |

预览只统计 Webview 内的同步处理。Inkshot 从纯文本开始分词、排版并提交画布绘制命令，CodeSnap 从预先构造的高亮 HTML 开始粘贴并完成 DOM 布局。此项未测屏幕呈现时间。

导出从已有预览开始，计时至得到 PNG 数据，每次核对图片尺寸。测试禁用 Inkshot 的重复导出缓存，计入 CodeSnap 图像库绘制流程中的固定等待。以上数据均未计入宿主启动、选区事件、系统剪贴板、保存对话框和磁盘写入。

</details>

## 许可证

本项目采用 [MIT 许可证](LICENSE)。版权所有 © 2026 Ximiaw。
