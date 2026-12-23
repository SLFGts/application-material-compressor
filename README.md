# 轻材料 · 网申材料压缩

[在线使用](https://slfgts.github.io/application-material-compressor/) · [English](README.en.md) · [更新日志](CHANGELOG.md) · [反馈问题](https://github.com/SLFGts/application-material-compressor/issues) · [MIT 许可证](LICENSE)

把多份 PDF 和图片整理成网申系统能接收的文件。选择需要的页、调整顺序、设定大小上限，再预览并下载。**无需登录，文件在浏览器本地处理。**

Compress, edit and merge PDFs and images in your browser. Choose a file size limit and preview the result before downloading. No account or document upload required.

![轻材料工作台，使用虚构的作品集、成绩单和证书演示合并导出](docs/workbench.png)

## 从一条网申要求开始

| 网申要求 | 操作 |
| --- | --- |
| 所有证明合成一份 PDF，最多 2 MB | 添加文件，调整顺序，选 PDF 和合并模式，将上限设为 2 MB |
| 成绩单只需要第 1、3 页 | 打开 PDF 编辑器，取消其他页面的勾选，保存修改 |
| 每张证书不超过 200 KB | 选 JPG 和分别导出，保留默认上限，检查后打包下载 |
| 多页材料只能传一张图 | 选 PNG 或 JPG，合并为一张长图，放大检查小字 |

**大小按最终输出文件计算。** 合并时限制整份文件，分别导出时限制每张图片或所选的每个 PDF 页面。ZIP 自身不受该限制。支持 50 KB 至 10 MB，默认 200 KB，1 MB = 1000 KB。

## 整理、编辑与导出

1. **整理材料。** 拖入 PDF、PNG、JPG 或 JPEG。每份文件显示为一张卡片，拖动左上角手柄可排序，右上角可置顶。选中缩略图后也可按 Alt + 左右方向键排序。
2. **编辑页面。** 点击缩略图或「编辑」进入工作台。按页选择、排序、裁剪、贴图、旋转或翻转。可把裁剪范围复制到同一 PDF 的所有页。放大预览、适应整页或宽度都不会改变文件。
3. **保存修改。** 切换材料时保留各自草稿，保存或放弃会作用于本轮全部修改。每页有独立历史，支持 ⌘/Ctrl + Z 撤销、⌘/Ctrl + Shift + Z 或 Ctrl + Y 重做。恢复原始也可撤销。
4. **生成并核对。** 检查页序、清晰度和大小，逐份下载或打包为 ZIP。部分失败时可先下载成功的文件。返回调整后，旧结果会标为上次生成，需重新生成才能包含修改。

## 隐私与限制

- 所有运行依赖随项目提供。材料和结果只存于当前页面的内存中，刷新或关闭会清空，原文件不会被覆盖。
- 单份输入最大 50 MiB，加密 PDF 需先解除密码保护。长图工作画布限制为 1200 万像素，高度最多 16000 像素。
- 优先复制原 PDF 页面以保留文字。若超过上限或无法复制，工具会将页面转为图片再压缩。此时文字不可选，表单、链接和电子签名等内容需另行核对。
- **PDF 裁剪不能用来脱敏。** 原生 PDF 可能仍包含裁剪区域之外的内容，贴图遮盖也可能保留底层信息。
- JPG 和 JPEG 使用相同编码，区别在文件扩展名。若体积限制过严，请减少页数或提高上限。

## 本地运行

无需构建。下载源码后在仓库根目录启动静态服务器，让浏览器能通过 HTTP 加载 PDF 工作线程。

```sh
git clone https://github.com/SLFGts/application-material-compressor.git
cd application-material-compressor
python3 -m http.server 8765 --bind 127.0.0.1
```

打开 [本地工作台](http://127.0.0.1:8765/)。部署到 GitHub Pages 时选择 `main` 分支根目录，保留 `.nojekyll` 和依赖目录的相对位置。

## 开发与测试

| 文件 | 用途 |
| --- | --- |
| `index.html`、`style.css`、`ui-icons.js` | 工作台、响应式样式与图标 |
| `app.js` | 文件读取、排序、状态、结果预览和下载 |
| `page-edit.js` | 页面渲染、坐标变换、草稿和编辑历史 |
| `compress.js`、`pdf-export.js` | 图片压缩、PDF 原页复制、图片化回退和体积检查 |
| [PRODUCT.md](PRODUCT.md)、[DESIGN.md](DESIGN.md) | 产品约束与界面规范 |

本地服务启动后，可分别打开 [编辑器测试](http://127.0.0.1:8765/tests/editor.html)、[文件流程测试](http://127.0.0.1:8765/tests/files.html) 和 [方向与压缩测试](http://127.0.0.1:8765/tests/orientation.html)。测试会生成虚构材料，完成后显示 PASS 或具体错误。

安装 Node.js 24 和 Chrome 后，也可以在另一个终端运行全部测试。测试依赖只安装到 `tests/` 目录。

```sh
npm ci --prefix tests --ignore-scripts
npm test --prefix tests
```

欢迎提交 Issue 或 Pull Request。请提供浏览器版本、复现步骤、预期和实际结果。**请勿上传真实简历、证件、成绩单或其他个人材料**，可使用虚构样例复现。

## 许可与致谢

项目原创代码采用 [MIT 许可证](LICENSE)。随项目分发的 [PDF.js](vendor/PDFJS-LICENSE.txt)、[pdf-lib](vendor/PDF-LIB-LICENSE.md) 和 [JSZip](vendor/JSZIP-LICENSE.txt) 沿用各自的许可。版本见 [依赖说明](vendor/README.md)。
