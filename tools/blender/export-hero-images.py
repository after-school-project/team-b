"""render-hero.py で書き出したPNGを、Web用のWebP・JPEGに変換する（Pillowが必要）。

使い方: python3 tools/blender/export-hero-images.py <landscape.png> <portrait.png> <出力ディレクトリ>
左右に分けて描いた画像は「左.png+右.png」と渡すと、重なった部分をなめらかにつないで1枚にする。
幅の一覧は web/src/app/home-hero.tsx の LANDSCAPE_WIDTHS・PORTRAIT_WIDTHS と揃える。
"""
import sys
from pathlib import Path

from PIL import Image

WIDTHS = {'landscape': [1280, 1920, 2560], 'portrait': [720, 1080]}


def open_image(source: str) -> Image.Image:
    if '+' not in source:
        return Image.open(source).convert('RGB')
    left, right = (Image.open(part).convert('RGB') for part in source.split('+'))
    # 2枚の幅の合計から重なりの幅を求める（高さは同じ）。全体の幅はレンダリングの解像度（2560）。
    total = 2560
    overlap = left.width + right.width - total
    canvas = Image.new('RGB', (total, left.height))
    canvas.paste(right, (total - right.width, 0))
    # 左の画像を、重なりの左端で不透明、右端で透明になるように重ねる。
    mask = Image.linear_gradient('L').rotate(-90, expand=True).resize((overlap, left.height))
    canvas.paste(left.crop((0, 0, left.width - overlap, left.height)), (0, 0))
    seam = left.crop((left.width - overlap, 0, left.width, left.height))
    canvas.paste(seam, (left.width - overlap, 0), mask)
    return canvas


def export(source: str, name: str, out_dir: Path) -> None:
    image = open_image(source)
    for width in WIDTHS[name]:
        height = round(image.height * width / image.width)
        resized = image if width == image.width else image.resize((width, height), Image.LANCZOS)
        resized.save(out_dir / f'{name}-{width}.webp', 'WEBP', quality=80, method=6)
        resized.save(out_dir / f'{name}-{width}.jpg', 'JPEG', quality=82, optimize=True, progressive=True)


if __name__ == '__main__':
    landscape, portrait, out = sys.argv[1], sys.argv[2], Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    export(landscape, 'landscape', out)
    export(portrait, 'portrait', out)
    for path in sorted(out.iterdir()):
        print(f'{path.name}\t{path.stat().st_size // 1024} KB')
