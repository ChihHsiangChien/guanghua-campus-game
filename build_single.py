#!/usr/bin/env python3
"""把 game/（index.html + style.css + game.js + vendor/ + GLB + collision.json）
內嵌成單一 HTML，供離線 / Google Drive 分享。

用法：
    python3 build_single.py                 # 輸出 ../光華國中校園立體檢視器.html
    python3 build_single.py --glb 路徑.glb   # 換新版模型
    python3 build_single.py --collision 路徑.json --out 輸出.html

collision.json 預設找 game/collision.json，其次 ../collision.json；找不到就用
game.js 內建的校園邊界矩形 fallback（不注入 __COLLISION__）。
單檔模式以 window.__GLB_B64__ / window.__COLLISION__ 注入，game.js 偵測到就用，
沒有才 fetch 外部檔（GitHub Pages 模式）。
"""
import argparse
import base64
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent


def inline_js(code: str) -> str:
    # 避免 JS 字串內的 </script> 提前結束標籤
    return code.replace("</script", "<\\/script")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--glb", default=str(HERE / "guanghua_campus.glb"))
    ap.add_argument("--collision", default=None)
    ap.add_argument("--out", default=str(HERE.parent / "光華國中校園立體檢視器.html"))
    args = ap.parse_args()

    html = (HERE / "index.html").read_text(encoding="utf-8")
    css = (HERE / "style.css").read_text(encoding="utf-8")
    game_js = (HERE / "game.js").read_text(encoding="utf-8")
    musou_js = (HERE / "musou.js").read_text(encoding="utf-8")
    fpv_js = (HERE / "fpv.js").read_text(encoding="utf-8")
    extra_js = {name: (HERE / name).read_text(encoding="utf-8")
                for name in ("explore.js", "race.js", "defense.js", "cs.js", "stars.js", "music.js")}
    vendor = {name: (HERE / "vendor" / name).read_text(encoding="utf-8")
              for name in ("three.min.js", "OrbitControls.js", "GLTFLoader.js")}

    glb_path = pathlib.Path(args.glb)
    if not glb_path.exists():
        print(f"找不到 GLB：{glb_path}", file=sys.stderr)
        return 1
    glb_b64 = base64.b64encode(glb_path.read_bytes()).decode("ascii")

    collision = None
    candidates = [pathlib.Path(args.collision)] if args.collision else [
        HERE / "collision.json", HERE.parent / "collision.json"]
    for cand in candidates:
        if cand.exists():
            collision = json.loads(cand.read_text(encoding="utf-8"))
            print(f"collision: {cand}（{len(collision.get('segments', []))} 段）")
            break
    if collision is None:
        print("collision: 無，使用內建邊界矩形 fallback")

    inject = f'<script>window.__GLB_B64__="{glb_b64}";'
    if collision is not None:
        inject += "window.__COLLISION__=" + json.dumps(
            collision, separators=(",", ":")) + ";"
    inject += "</script>"

    replacements = [
        ('<link rel="stylesheet" href="style.css">',
         f"<style>\n{css}\n</style>"),
        ('<script src="vendor/three.min.js"></script>',
         f"<script>{inline_js(vendor['three.min.js'])}</script>"),
        ('<script src="vendor/OrbitControls.js"></script>',
         f"<script>{inline_js(vendor['OrbitControls.js'])}</script>"),
        ('<script src="vendor/GLTFLoader.js"></script>',
         f"<script>{inline_js(vendor['GLTFLoader.js'])}</script>"),
        ('<script src="musou.js"></script>',
         f"<script>{inline_js(musou_js)}</script>"),
        ('<script src="fpv.js"></script>',
         f"<script>{inline_js(fpv_js)}</script>"),
        *[(f'<script src="{name}"></script>',
           f"<script>{inline_js(code)}</script>")
          for name, code in extra_js.items()],
        ('<script src="game.js"></script>',
         inject + f"\n<script>{inline_js(game_js)}</script>"),
    ]
    for old, new in replacements:
        if old not in html:
            print(f"index.html 找不到標籤：{old}", file=sys.stderr)
            return 1
        html = html.replace(old, new, 1)

    out = pathlib.Path(args.out)
    out.write_text(html, encoding="utf-8")
    print(f"GLB: {glb_path}（{glb_path.stat().st_size/1e6:.1f} MB）")
    print(f"輸出: {out}（{out.stat().st_size/1e6:.1f} MB）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
