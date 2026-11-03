# Applies the app's scale (ui-audit/scripts/tokenise-css.py, UI1) to a design/screens mockup's CSS, as px:
# the same snapping of spacings, font sizes, weights and radii, so the mockup renders like the app.
import re, sys
sys.path.insert(0, __file__.rsplit('/', 1)[0])
SPACE = [2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64]
FS = {10: 11.5, 10.5: 11.5, 11: 11.5, 11.5: 11.5, 12: 12.5, 12.5: 12.5, 13: 13.5, 13.5: 13.5, 14: 13.5,
      14.5: 15, 15: 15, 15.5: 15, 16: 16, 17: 18, 18: 18, 20: 22, 22: 22, 24: 22, 26: 28, 28: 28, 30: 28,
      32: 34, 34: 34, 36: 34, 38: 34, 40: 34, 48: 56, 56: 56, 58: 56}
FW = {'400': '400', '450': '400', '500': '500', '550': '500', '600': '600', '700': '600'}
RADIUS = {2: 3, 3: 3, 4: 4, 5: 4, 6: 6, 7: 6, 8: 8, 9: 8, 10: 12, 12: 12, 13: 12, 14: 12}

def snap(n, prop):
    if n in SPACE or n < 2 or n > 64 or n == 56:
        return n
    lo = max(s for s in SPACE if s < n); hi = min(s for s in SPACE if s > n)
    if n - lo != hi - n:
        return lo if n - lo < hi - n else hi
    return hi if prop.startswith('padding') else lo

fmt = lambda v: str(int(v)) if float(v).is_integer() else str(v)
num = re.compile(r'(?<![\w.(-])(\d+(?:\.\d+)?)px\b')
decl = re.compile(r'(?<![\w-])(padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?|gap|row-gap|column-gap|font-size|font-weight|border-radius)\s*:\s*([^;}"]+)')

def fix(m):
    prop, value = m.group(1), m.group(2)
    if '(' in value:
        return m.group(0)
    if prop == 'font-size':
        mm = re.fullmatch(r'\s*(\d+(?:\.\d+)?)px\s*', value)
        return f'{prop}:{fmt(FS[float(mm.group(1))])}px' if mm and float(mm.group(1)) in FS else m.group(0)
    if prop == 'font-weight':
        return f'{prop}:{FW.get(value.strip(), value.strip())}'
    if prop == 'border-radius':
        return f'{prop}:' + num.sub(lambda x: f'{fmt(RADIUS.get(float(x.group(1)), float(x.group(1))))}px', value)
    return f'{prop}:' + num.sub(lambda x: f'{fmt(snap(float(x.group(1)), prop))}px', value)

for p in sys.argv[1:]:
    s = open(p).read()
    # Only inside <style> blocks: the mockups' markup and its data stay as they are.
    s = re.sub(r'(<style[^>]*>)(.*?)(</style>)', lambda b: b.group(1) + decl.sub(fix, b.group(2)) + b.group(3), s, flags=re.S)
    open(p, 'w').write(s)
    print('snapped', p)
