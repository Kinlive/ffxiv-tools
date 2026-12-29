"""把整個網頁合成單一 HTML（不需主機即可預覽）。用法：python3 tools/build_single.py <輸出.html>"""
import pathlib, re, sys
r = pathlib.Path(__file__).resolve().parent.parent
t = lambda n: (r / n).read_text('utf-8')
h = re.sub(r'\?v=\w+', '', t('index.html')).replace('<link rel="stylesheet" href="./style.css">', '<style>' + t('style.css') + '</style>')
h = h.replace('<script src="./engine.js"></script>', '<script>window.PROVISION_DATA=' + t('data/provision.json').replace('</', '<\\/') + ';window.SUBMARINE_DATA=' + t('data/submarine.json') + '</script><script>' + t('engine.js') + '</script>')
h = h.replace('<script src="./materials.js"></script>', '<script>' + t('materials.js') + '</script>')
h = h.replace('<script src="./submarine.js"></script>', '<script>' + t('submarine.js') + '</script>')
h = h.replace('<script src="./recipes.js"></script>', '<script>' + t('recipes.js') + '</script>')
h = h.replace('<script src="./app.js"></script>', '<script>' + t('app.js') + '</script>')
pathlib.Path(sys.argv[1]).write_text(h, 'utf-8')
