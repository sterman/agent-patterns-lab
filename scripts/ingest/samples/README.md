# 入库样例（合成、零 PII）

本目录是**入库脚本的验证样例**：三种格式各一份，用于确认 `scripts/ingest/*.mjs` 能正确解析
markdown / docx / pdf，并把正文切成 chunk 后写入向量表。

- 全部内容为**脚本与人工编写的合成中文商务文本**，主体名一律为「甲方示例公司」「乙方示例公司」
  「示例制造厂」「示例物流公司」，联系人用「张工」「李经理」这类泛称，电话为 `000-0000-0000`，
  单号使用固定前缀（`HT-` / `TS-` / `PO-`）。不含真实人名、手机号、身份证号、真实公司名、
  真实邮箱与真实地址。
- 三份样例的正文**与 `scripts/seed/corpus/` 下的 60 个语料文件无重复段落**（逐段比对结果见下方校验输出）。
- 每个源文件都是**普通 markdown**（无 front-matter），可以直接被切块器按 512 字符 / 64 overlap 处理。

## 文件清单与来源

| 文件 | 角色 | 生成方式 |
| --- | --- | --- |
| `sample-contract.md` | markdown 样例（入库时直接读文本） | 人工编写的合成审阅意见书，2,754 字符（中文 1,959） |
| `sample-complaint.src.md` | docx 的源文件 | 合成客诉工单，2,485 字符（中文 1,857） |
| `sample-complaint.docx` | docx 样例 | `pandoc sample-complaint.src.md -o sample-complaint.docx` |
| `sample-equipment.src.md` | pdf 的源文件 | 合成设备到货验收记录，3,015 字符（中文 1,829） |
| `sample-equipment.pdf` | pdf 样例 | `pandoc … → docx`，再 `soffice --headless --convert-to pdf` |
| `build-samples.sh` | 重建脚本 | 见下 |

## 如何重建

```bash
bash scripts/ingest/samples/build-samples.sh
```

脚本头部是 `#!/usr/bin/env bash` + `set -euo pipefail`，只调用本机已装的
`pandoc` / `soffice` / `pdftotext` / `unzip`；中间 docx 落在 `mktemp -d` 的临时目录并在退出时清理，
不会在仓库里留下中间产物。脚本末尾带**硬校验**：PDF 抽出的中文字符数 < 1000（或 docx < 1200）时
直接 `exit 1`，防止字体退化后静默产出乱码文件。

## 中文 PDF 说明

本机装了 Noto Sans CJK（`fc-list :lang=zh` 共 38 条，含 `Noto Sans CJK SC`），因此
`sample-equipment.pdf` 是**真正的中文 PDF**，不是英文兜底：`pdftotext` 能抽出 1,860 个中文字符，
`pdffonts` 显示嵌入字体为 `NotoSansCJKsc-Regular`。若换到缺 CJK 字体的机器，重建脚本会在校验环节
失败并报错，而不会悄悄产出一份乱码 PDF。

## 实测校验输出

重建脚本（`bash scripts/ingest/samples/build-samples.sh`）：

```text
==> 生成 sample-complaint.docx（markdown → pandoc → docx）
==> 生成 sample-equipment.pdf（markdown → pandoc → docx → soffice → pdf）
==> 校验产物（字符数 / 中文可抽取性）
sample-contract.md      字符数: 2754
sample-complaint.src.md 字符数: 2485
sample-equipment.src.md 字符数: 3015
sample-complaint.docx   document.xml 字节: 21766，中文字符数: 1950
sample-equipment.pdf    pdftotext 字符数: 2824，中文字符数: 1860
完成：sample-complaint.docx、sample-equipment.pdf 已重建并通过中文抽取校验
```

逐项复核：

```text
$ pdftotext -enc UTF-8 scripts/ingest/samples/sample-equipment.pdf - | wc -m
2824
$ pdftotext -enc UTF-8 scripts/ingest/samples/sample-equipment.pdf - | head -3
设备采购与到货验收记录：龙门式五轴加工中心
（PO-2026-0633）
说明：本文件为合成演示样例，供应商、编号、型号、金额与日期均为虚构，不
$ unzip -p scripts/ingest/samples/sample-complaint.docx word/document.xml | wc -c
21766
$ pdfinfo scripts/ingest/samples/sample-equipment.pdf | grep -E 'Pages|Producer'
Pages:           5
Producer:        LibreOffice 26.2.6.3 (X86_64)
$ pdffonts scripts/ingest/samples/sample-equipment.pdf | tail -2
DAAAAA+NotoSansCJKsc-Bold            Type 1            Builtin          yes yes yes    451  0
EAAAAA+NotoSansCJKsc-Regular         Type 1            Builtin          yes yes yes    461  0
```

与语料的重复度（逐段比对，阈值：≥60 字符且非表格行）：

```text
scripts/ingest/samples/sample-contract.md: 段落 12，与 corpus 完全相同的段落 0
scripts/ingest/samples/sample-complaint.src.md: 段落 14，与 corpus 完全相同的段落 0
scripts/ingest/samples/sample-equipment.src.md: 段落 11，与 corpus 完全相同的段落 0
```

## 改了源文件之后

源文件（`*.src.md`、`sample-contract.md`）是唯一的真源，二进制产物不要手改。修改源文件后重跑
`build-samples.sh` 即可，产物会被覆盖。语料侧的重建与校验见 `scripts/seed/generate.mjs`：

```bash
node scripts/seed/generate.mjs           # 重新生成 60 个语料文件
node scripts/seed/generate.mjs --check   # 只校验，不一致 exit 1
```