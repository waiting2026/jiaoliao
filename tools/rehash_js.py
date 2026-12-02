# 部署前執行：把 js 檔改成內容雜湊檔名，同步更新 index.html、sw.js 的引用與快取版本。
# 用法：在 repo 根目錄執行  python tools/rehash_js.py   （或  python rehash_js.py <repo路徑>）
import glob, hashlib, os, re, sys

if len(sys.argv) > 1:
    root = sys.argv[1]
elif os.path.exists('index.html'):
    root = '.'
else:
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
root = os.path.abspath(root) + os.sep

idx = open(root + 'index.html', encoding='utf-8').read()
sw = open(root + 'sw.js', encoding='utf-8').read()
for f in sorted(glob.glob(root + 'js/*.js')):
    base = os.path.basename(f); n = base.split('-')[0]
    new = f"{n}-{hashlib.md5(open(f, 'rb').read()).hexdigest()[:12]}.js"
    if new != base:
        os.rename(f, root + 'js/' + new)
        idx = idx.replace('js/' + base, 'js/' + new); sw = sw.replace('js/' + base, 'js/' + new)
        print(base, '->', new)
open(root + 'index.html', 'w', encoding='utf-8', newline='').write(idx)
sw = re.sub(r'jiaoliao-offline-[0-9a-z-]+"', 'jiaoliao-offline-' + hashlib.md5(idx.encode()).hexdigest()[:10] + '"', sw, count=1)
open(root + 'sw.js', 'w', encoding='utf-8', newline='').write(sw)
print('完成')
