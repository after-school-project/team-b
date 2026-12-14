"""ホームのファーストビュー用に、校舎の3Dモデルの静止画を Cycles でレンダリングする。

Blender 5.2 以降が必要。「01 外観」と「05 Web 夜景」の「Web ヒーロー」カメラを使う。
昼用のカメラを追加する前の .blend では既定の構図を使う。.blend 自体は保存しない。

使い方:
  blender -b Saitama_IT_WEB_College.blend --python tools/blender/render-hero.py -- landscape /tmp/landscape.png
  blender -b Saitama_IT_WEB_College.blend --python tools/blender/render-hero.py -- portrait /tmp/portrait.png
  python3 tools/blender/export-hero-images.py /tmp/landscape.png /tmp/portrait.png web/public/images/hero
  blender -b Saitama_IT_WEB_College.blend --python tools/blender/render-hero.py -- night-landscape /tmp/night-landscape.png
  blender -b Saitama_IT_WEB_College.blend --python tools/blender/render-hero.py -- night-portrait /tmp/night-portrait.png
  python3 tools/blender/export-hero-images.py /tmp/night-landscape.png /tmp/night-portrait.png web/public/images/hero/night

引数: <landscape|portrait|night-landscape|night-portrait> <出力PNG> [解像度%（既定100）] [サンプル数（既定128）] [左端 右端（0〜1、部分レンダリング）]
メモリが4GB程度の環境では横長（2560×1600）を一度に描けないため、左右に分けて描き、export-hero-images.py で合成する:
  ... -- landscape /tmp/landscape-left.png 100 96 0 0.53
  ... -- landscape /tmp/landscape-right.png 100 96 0.47 1
  python3 tools/blender/export-hero-images.py /tmp/landscape-left.png+/tmp/landscape-right.png /tmp/portrait.png web/public/images/hero
試し撮りは「20 12」程度で数秒。CPU（6コア）で本番の解像度・96サンプルは1枚あたり約10分。
GPU を使う場合は、下の scene.cycles.device を 'GPU' にする。
"""
import bpy, sys, math
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
mode, out = args[0], args[1]
pct = int(args[2]) if len(args) > 2 else 100
samples = int(args[3]) if len(args) > 3 else 128
border = (float(args[4]), float(args[5])) if len(args) > 5 else None

is_night = mode.startswith('night-')
mode = mode.removeprefix('night-')
scene_prefix = '05 Web 夜景' if is_night else '01 外観'
scene = next((scene for scene in bpy.data.scenes if scene.name.startswith(scene_prefix)), None)
if scene is None:
    raise SystemExit(f'{scene_prefix} シーンが見つかりません。')
bpy.context.window.scene = scene

# 構図。横長は見出しを左に置くため建物を右へ、縦長は文字を下に置くため建物を上へ寄せる。
COMPOSITIONS = {
    #             解像度          カメラ位置               注視点            縦の画角 shift_x shift_y
    'landscape': ((2560, 1600), (-21.0, -28.5, 3.4), (0.4, 0.0, 8.6), 34.0, -0.30, 0.0),
    'portrait':  ((1080, 1920), (-19.0, -26.5, 3.0), (0.0, 1.0, 10.4), 54.0, 0.0, -0.19),
}
(res_x, res_y), loc, target, vfov, shift_x, shift_y = COMPOSITIONS[mode]

camera_name = {'landscape': 'Web ヒーロー | 横長', 'portrait': 'Web ヒーロー | 縦長'}[mode]
cam = scene.objects.get(camera_name)
if cam is None:
    if is_night:
        raise SystemExit(f'{camera_name} カメラが見つかりません。')
    cam = scene.camera
    cam.location = Vector(loc)
    direction = Vector(target) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.sensor_height = 24.0
    cam.data.lens = 12.0 / math.tan(math.radians(vfov / 2))
    cam.data.shift_x = shift_x
    cam.data.shift_y = shift_y
scene.camera = cam

render = scene.render
render.engine = 'CYCLES'
render.resolution_x, render.resolution_y = res_x, res_y
render.resolution_percentage = pct
scene.cycles.device = 'CPU'
scene.cycles.samples = samples
scene.cycles.use_denoising = True
# メモリの少ない環境でも描けるよう、タイルに分けてレンダリングする。
scene.cycles.use_auto_tile = True
scene.cycles.tile_size = 512
if border:
    render.use_border = True
    render.use_crop_to_border = True
    render.border_min_x, render.border_max_x = border
    render.border_min_y, render.border_max_y = 0.0, 1.0
render.image_settings.file_format = 'PNG'
render.filepath = out
bpy.ops.render.render(write_still=True)
