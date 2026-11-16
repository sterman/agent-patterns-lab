#!/usr/bin/env bash
#
# scripts/ingest/samples/build-samples.sh
#
# 重建 scripts/ingest/samples/ 下的二进制样例（docx / pdf）。
# 三个源文件都是合成中文商务文本（零 PII），转换链只依赖本机已装工具：
#   pandoc     markdown → docx
#   soffice    docx → pdf（libreoffice headless；本机已装 Noto Sans CJK SC，
#              因此 PDF 里是真正的中文，不是 ASCII 兜底）
#   pdftotext  校验 PDF 能抽出中文正文
#
# 用法：bash scripts/ingest/samples/build-samples.sh
# 可重放：每次执行都覆盖同名产物，不依赖除上述工具外的任何外部资源。

set -euo pipefail

cd "$(dirname "$0")"

require() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "缺少必要工具：$1" >&2
    exit 1
  }
}
require pandoc
require soffice
require pdftotext
require unzip

TMPDIR_LOCAL="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_LOCAL"' EXIT

echo "==> 生成 sample-complaint.docx（markdown → pandoc → docx）"
pandoc sample-complaint.src.md -o sample-complaint.docx

echo "==> 生成 sample-equipment.pdf（markdown → pandoc → docx → soffice → pdf）"
pandoc sample-equipment.src.md -o "$TMPDIR_LOCAL/sample-equipment.docx"
# soffice 需要可写的用户配置目录，隔离到临时目录，避免与已运行的实例抢锁
soffice -env:UserInstallation="file://$TMPDIR_LOCAL/lo-profile" \
  --headless --convert-to pdf --outdir "$TMPDIR_LOCAL" \
  "$TMPDIR_LOCAL/sample-equipment.docx" >/dev/null 2>&1
cp "$TMPDIR_LOCAL/sample-equipment.pdf" ./sample-equipment.pdf

echo "==> 校验产物（字符数 / 中文可抽取性）"
printf 'sample-contract.md      字符数: %s\n' "$(wc -m < sample-contract.md)"
printf 'sample-complaint.src.md 字符数: %s\n' "$(wc -m < sample-complaint.src.md)"
printf 'sample-equipment.src.md 字符数: %s\n' "$(wc -m < sample-equipment.src.md)"
DOCX_XML_BYTES="$(unzip -p sample-complaint.docx word/document.xml | wc -c)"
DOCX_CN="$(unzip -p sample-complaint.docx word/document.xml | grep -oP '[\x{4e00}-\x{9fff}]' | wc -l)"
PDF_CHARS="$(pdftotext -enc UTF-8 sample-equipment.pdf - | wc -m)"
PDF_CN="$(pdftotext -enc UTF-8 sample-equipment.pdf - | grep -oP '[\x{4e00}-\x{9fff}]' | wc -l)"
printf 'sample-complaint.docx   document.xml 字节: %s，中文字符数: %s\n' "$DOCX_XML_BYTES" "$DOCX_CN"
printf 'sample-equipment.pdf    pdftotext 字符数: %s，中文字符数: %s\n' "$PDF_CHARS" "$PDF_CN"

# 硬校验：PDF 必须能抽出中文正文（缺 CJK 字体时会退化成乱码或空串，此处直接失败）
if [ "$PDF_CN" -lt 1000 ]; then
  echo "失败：sample-equipment.pdf 抽取到的中文字符数只有 $PDF_CN（阈值 1000），疑似缺少 CJK 字体" >&2
  exit 1
fi
if [ "$DOCX_CN" -lt 1200 ]; then
  echo "失败：sample-complaint.docx 抽取到的中文字符数只有 $DOCX_CN（阈值 1200）" >&2
  exit 1
fi

echo "完成：sample-complaint.docx、sample-equipment.pdf 已重建并通过中文抽取校验"