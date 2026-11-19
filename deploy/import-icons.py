# -*- coding: utf-8 -*-
"""从设计稿导入 ribbon 图标（v1.4.3 起取代 gen-icons.js 的程序化图标）。

设计稿原始文件名与目标图标的对应关系：
  图标设计需求.png      -> check.png   全文校对（放大镜 + 对勾）
  图标设计需求 (1).png  -> ai.png      AI 语义校对（机器人）
  图标设计需求 (2).png  -> format.png  格式规范检查（标尺）
  图标设计需求 (3).png  -> clear.png   清除校对标记（橡皮擦）
  图标设计需求 (4).png  -> pane.png    结果面板（分栏窗口）
  图标设计需求 (5).png  -> about.png   关于（信息 i）

源图规格：32x32 RGBA，透明背景。
归档：设计稿按目标名存入 deploy/icon-src/，以便随时重新生成。
输出：addon/public/icons/{check,ai,format,clear,pane,about}.png

用法：
  python deploy/import-icons.py                # 仅从 icon-src 重新输出
  python deploy/import-icons.py <设计稿目录>    # 先归档设计稿，再输出
"""
import os
import shutil
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
PROJ = os.path.dirname(ROOT)
SRC_DIR = os.path.join(ROOT, 'icon-src')
OUT_DIR = os.path.join(PROJ, 'addon', 'public', 'icons')
SIZE = (32, 32)

# (目标名, 设计稿原始文件名, 用途)
ICONS = [
    ('check', '图标设计需求.png', '全文校对'),
    ('ai', '图标设计需求 (1).png', 'AI语义校对'),
    ('format', '图标设计需求 (2).png', '格式规范检查'),
    ('clear', '图标设计需求 (3).png', '清除校对标记'),
    ('pane', '图标设计需求 (4).png', '结果面板'),
    ('about', '图标设计需求 (5).png', '关于'),
]


def center_on_canvas(im, size=32):
    """裁去透明边距后居中放回 size×size 透明画布。

    只在不透明内容超出画布时等比缩小，不做放大小图标的处理，
    以保持设计稿原有的线宽与图形比例；仅修正画布对齐。
    """
    im = im.convert('RGBA')
    bbox = im.getbbox()
    if not bbox:
        return im
    content = im.crop(bbox)
    w, h = content.size
    if w > size or h > size:
        scale = min(size / w, size / h)
        content = content.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
        w, h = content.size
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.paste(content, ((size - w) // 2, (size - h) // 2), content)
    return canvas


def main():
    src_arg = sys.argv[1] if len(sys.argv) > 1 else None
    os.makedirs(SRC_DIR, exist_ok=True)
    os.makedirs(OUT_DIR, exist_ok=True)

    if src_arg:
        for target, name, _ in ICONS:
            sp = os.path.join(src_arg, name)
            if not os.path.exists(sp):
                raise SystemExit('缺少设计稿：' + sp)
            shutil.copy2(sp, os.path.join(SRC_DIR, target + '.png'))
        print('已归档 6 张设计稿到 deploy/icon-src/')

    for target, name, label in ICONS:
        sp = os.path.join(SRC_DIR, target + '.png')
        if not os.path.exists(sp):
            raise SystemExit('icon-src 缺少：' + target + '.png')
        im = center_on_canvas(Image.open(sp), SIZE[0])
        bbox = im.getbbox()
        out = os.path.join(OUT_DIR, target + '.png')
        im.save(out, 'PNG', optimize=True)
        print('%-6s <- %-22s %s bbox=%s  %s' % (target, name, im.size, bbox, label))

    print('完成：6 个图标已输出到 addon/public/icons')


if __name__ == '__main__':
    main()
