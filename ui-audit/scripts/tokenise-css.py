# One-off conversion of packages/ui/styles/marsa.css to the design tokens (ui-audit/AUDIT.md S1, S4):
# spacing, font sizes, font weights and radii become var(--…) on one scale; stragglers snap to the
# nearest step. The landing page's block (its own design) and the token blocks are left as they are.
import re, sys

path = sys.argv[1]
lines = open(path).read().split('\n')

SPACE = {2: '0-5', 4: '1', 6: '1-5', 8: '2', 10: '2-5', 12: '3', 14: '3-5', 16: '4', 20: '5', 24: '6',
         28: '7', 32: '8', 40: '10', 48: '12', 64: '16'}
STEPS = sorted(SPACE)
FS = [(11.5, 'caption', [10, 10.5, 11, 11.5]), (12.5, 'small', [12, 12.5]), (13.5, 'body', [13, 13.5, 14]),
      (15, 'body-lg', [14.5, 15, 15.5]), (16, 'input-touch', [16]), (18, 'title-sm', [17, 18]),
      (22, 'title', [20, 22, 24]), (28, 'stat', [26, 28, 30]), (34, 'display', [32, 34, 36, 38, 40]),
      (56, 'hero', [48, 56, 58])]
FS_MAP = {v: name for _, name, vs in FS for v in vs}
FW = {'400': 'regular', '450': 'regular', '500': 'medium', '550': 'medium', '600': 'semibold', '700': 'semibold'}
RADIUS = {2: 'xs', 3: 'xs', 4: 'sm', 5: 'sm', 6: 'md', 7: 'md', 8: 'lg', 9: 'lg', 10: 'xl', 12: 'xl', 13: 'xl', 14: 'xl'}

def snap(n: float, prop: str) -> str | None:
    if n in SPACE:
        return SPACE[int(n)]
    if n < 2 or n > 64 or n in (56,):
        return None  # hairlines and structural offsets (tab bar heights) stay literal
    lo = max(s for s in STEPS if s < n)
    hi = min(s for s in STEPS if s > n)
    if n - lo != hi - n:
        return SPACE[lo if n - lo < hi - n else hi]
    # Ties: padding opens up, gaps and margins tighten.
    return SPACE[hi if prop.startswith('padding') else lo]

decl = re.compile(r'^(\s*)([a-z-]+):\s*(.+?);(.*)$')
px = re.compile(r'(?<![\w.(-])(\d+(?:\.\d+)?)px\b')
stats = {'space': 0, 'fs': 0, 'fw': 0, 'radius': 0}
skip = False
for i, line in enumerate(lines):
    if line.startswith('/* ---------- Landing and legal pages'):
        skip = True
    elif line.startswith('/* ---------- page background'):
        skip = False
    if skip:
        continue
    m = decl.match(line)
    if not m:
        continue
    indent, prop, value, rest = m.groups()
    if prop.startswith('--'):
        continue  # token definitions
    new = value
    if prop in ('padding', 'margin', 'gap', 'row-gap', 'column-gap') or re.match(r'(padding|margin)-(top|right|bottom|left|inline|block)(-start|-end)?$', prop):
        if '(' in value:
            continue
        def rep(mm):
            n = float(mm.group(1))
            t = snap(n, prop)
            if t is None:
                return mm.group(0)
            stats['space'] += 1
            return f'var(--space-{t})'
        new = px.sub(rep, value)
    elif prop == 'font-size':
        mm = re.fullmatch(r'(\d+(?:\.\d+)?)px', value.strip())
        if mm and float(mm.group(1)) in FS_MAP:
            new = f'var(--fs-{FS_MAP[float(mm.group(1))]})'
            stats['fs'] += 1
    elif prop == 'font-weight' and value.strip() in FW:
        new = f'var(--fw-{FW[value.strip()]})'
        stats['fw'] += 1
    elif prop in ('border-radius', 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius'):
        if '(' in value:
            continue
        def rep_r(mm):
            n = float(mm.group(1))
            if n in RADIUS:
                stats['radius'] += 1
                return f'var(--radius-{RADIUS[n]})'
            return mm.group(0)
        new = px.sub(rep_r, value)
    if new != value:
        lines[i] = f'{indent}{prop}: {new};{rest}'

open(path, 'w').write('\n'.join(lines))
print(stats)
