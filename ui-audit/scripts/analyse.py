# Summarises ui-audit/<dir>/measurements*.json into cross-page consistency tables.
import json, sys, glob, collections, re
d = sys.argv[1] if len(sys.argv) > 1 else 'ui-audit/before'
res, light = [], []
for f in glob.glob(f'{d}/measurements*.json'):
    (light if '-light' in f else res).extend(json.load(open(f))['results'])
# 404s are role-gated pages seen by the wrong user; the owner pass captures them.
ok = [r for r in res if r.get('m') and (r['status'] or 0) < 400]
light = [r for r in light if r.get('m') and (r['status'] or 0) < 400]
def pg(r): return ('EMPTY ' if r['file'].startswith('empty__') else '') + r['route'][:60]
print('## Per page @1440: h1 | main | #btn styles | #field styles | #font combos')
for r in ok:
    if r['width'] != 1440: continue
    m = r['m']
    print(f"{pg(r):62} h1[{m['layout']['h1']}] main[{m['layout']['main']}] btn{len(m['btn'])} fld{len(m['field'])} fonts{len(m['fontSizes'])}")
print('\n## Horizontal scroll / overflow')
for r in ok:
    m = r['m']
    if m['hscroll'] or m['overflow']:
        print(f"{r['width']:5} {pg(r):55} hscroll={m['hscroll']} {m['overflow'][:3]}")
for kind in ['btn', 'field']:
    agg = collections.defaultdict(lambda: [0, set(), ''])
    for r in ok:
        if r['width'] != 1440: continue
        for k, v in r['m'][kind].items():
            a = agg[k]; a[0] += v['n']; a[1].add(r['route']); a[2] = a[2] or v['ex']
    print(f'\n## {kind} styles @1440 (count, pages, example)')
    for k, (n, pages, ex) in sorted(agg.items(), key=lambda x: -x[1][0]):
        print(f"{k:32} n={n:4} pages={len(pages):3} {ex[:70]}")
print('\n## Heading styles @1440 (tag fs fw -> pages)')
hs = collections.defaultdict(set)
for r in ok:
    if r['width'] != 1440: continue
    for h in r['m']['headings']:
        tag, fs, fw = h.split()[:3]
        hs[f'{tag} {fs} {fw}'].add(r['route'])
for k, v in sorted(hs.items()):
    print(f"{k:18} {len(v):3}  e.g. {sorted(v)[:4]}")
print('\n## Font size/weight combos across app @1440 (total text elements)')
fz = collections.Counter()
for r in ok:
    if r['width'] == 1440:
        fz.update(r['m']['fontSizes'])
print(sorted(fz.items(), key=lambda x: float(x[0].split('/')[0])))
print('\n## Small targets (<24px) @390, top pages')
for r in ok:
    if r['width'] == 390 and r['m']['small']:
        s = [x for x in r['m']['small'] if 'Skip to content' not in x]
        if s: print(f"{pg(r):50} {len(s)}: {s[:4]}")
print('\n## Unlabeled controls (any width, dedup)')
seen = set()
for r in ok:
    for u in r['m']['unlabeled']:
        if (r['route'], u) not in seen and r['width'] == 1440:
            seen.add((r['route'], u)); print(f"{pg(r):50} {u}")
for label, rows in (('dark (default)', ok), ('light', light)):
  print(f'\n## Low contrast text @1440 ({label})')
  lc = collections.defaultdict(set)
  for r in rows:
    if r['width'] == 1440:
        for k, ex in r['m']['lowContrast']:
            lc[k + ' ' + ex[:40]].add(r['route'])
  for k, v in sorted(lc.items(), key=lambda x: -len(x[1]))[:30]:
    print(f"{len(v):3} {k}")
