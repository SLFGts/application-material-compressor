# Qingcailiao · PDF and image compressor

[Open the app](https://slfgts.github.io/application-material-compressor/) · [简体中文](README.md) · [Report a problem](https://github.com/SLFGts/application-material-compressor/issues) · [MIT license](LICENSE)

Prepare application documents in your browser. Select pages from PDFs, arrange them alongside photos and export a single PDF, a long image or individual files. No account is required. Documents stay on your device. The interface is in Simplified Chinese.

![The workspace with three fictional application documents and PDF output selected](docs/workbench.png)

## Example: one PDF under 2 MB

1. Drop PDFs, PNGs or JPEGs onto the left panel. Drag the handles to reorder the files.
2. Click **编辑** (Edit) to pick pages, crop, rotate, flip or add image overlays. Switch between documents without losing your drafts. Click **保存修改** to save the current set of edits.
3. Select **PDF**, choose the first option to merge, set the limit to **2 MB** and generate the file.
4. Review page order and legibility before downloading. If you change the settings or the documents, generate a new result.

The default limit is 200 KB. You can set it from 50 KB to 10 MB, with 1 MB equal to 1,000 KB. In separate mode, the limit applies to each image or selected PDF page. The total ZIP size can exceed the limit.

## Before submitting

- Download your files before refreshing or closing the page. The app keeps your work in memory.
- Each input file can be up to 50 MiB. Remove password protection before importing an encrypted PDF.
- The app first tries to copy the original PDF pages. If copying fails or the output exceeds the limit, it compresses the pages as images. Text then loses selectability. Check digital signatures, links and form fields separately.
- **Cropping and overlays are unsafe for redaction.** The original content may remain inside a PDF.

## Run locally

Clone or download the project, then run the following command from its root. Open [the local app](http://127.0.0.1:8765/) over HTTP so the PDF worker can load.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

No build or package installation is needed for the app. To run the browser tests, keep the server running, install Node.js 24 and Google Chrome, then run these commands in a second terminal at the project root.

```sh
npm ci --prefix tests --ignore-scripts
npm test --prefix tests
```

The three regression pages in [tests/](tests/) can also be opened individually through the local server. When reporting an issue, include your browser version, steps to reproduce and expected output. Only share synthetic samples. Keep personal documents out of public issues and pull requests.

## License

Original code is released under the [MIT license](LICENSE). [Third-party libraries](vendor/README.md) retain their respective licenses.
