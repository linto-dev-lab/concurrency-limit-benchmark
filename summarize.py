# python3 summarize.py results/<run>/*.json : tables per machine and the criteria in README.md
import json, sys, statistics as st
fails = []; agg = {}
for f in sorted(sys.argv[1:]):
    d = json.load(open(f)); m = f.split('/')[-1][:-5]
    print(f"\n## {m}\n")
    for kind in dict.fromkeys(r['kind'] for r in d['rows']):
        rows = {r['limit']: r for r in d['rows'] if r['kind'] == kind and not r.get('again')}
        again = next(r for r in d['rows'] if r['kind'] == kind and r.get('again'))
        one = rows[1]
        # The most the bottleneck can finish per second: 2 CPUs / CPU time per job, or the published 50 per second
        ceiling = 50 if kind == 'partner' else 2000 / (one['cpuMsPerSecond'] / one['perSecond'])
        star = ceiling * one['mean'] / 1000
        top = max(r['perSecond'] for r in rows.values())
        print(f"### {kind}: one job {one['mean']:.1f} ms, ceiling {ceiling:.1f}/s, calculated limit {star:.1f}\n\n| limit | per second | of best | mean ms | p95 ms | within 1 s, per second | busy CPUs |\n| --- | --- | --- | --- | --- | --- | --- |")
        for l, r in sorted(rows.items()):
            ok = r.get('within1sPerSecond', r['perSecond'])
            print(f"| {l} | {r['perSecond']:.1f} | {r['perSecond']/top:.2f} | {r['mean']:.1f} | {r.get('p95', float('nan')):.1f} | {ok:.1f} | {r['cpuMsPerSecond']/1000:.2f} |")
            a = agg.setdefault((kind, l), {'x': [], 'rel': [], 'mean': [], 'ok': [], 'star': []})
            a['x'].append(r['perSecond']); a['rel'].append(r['perSecond']/top); a['mean'].append(r['mean']); a['ok'].append(ok); a['star'].append(star)
            if l <= star / 2 and not .85 <= r['perSecond'] / (l * 1000 / one['mean']) <= 1.15: fails.append((m, kind, l, 'A', round(r['perSecond'] / (l * 1000 / one['mean']), 2)))
            if l >= star * 1.9 and r['perSecond'] < .85 * top: fails.append((m, kind, l, 'B below 85% of best', round(r['perSecond'] / top, 2)))
            if l >= star * 1.9 and not .85 <= r['mean'] / (l * 1000 / ceiling) <= 1.15: fails.append((m, kind, l, 'C', round(r['mean'] / (l * 1000 / ceiling), 2)))
        print(f"\nrepeat of limit {again['limit']}: {again['perSecond']/rows[again['limit']]['perSecond'] if again['limit'] in rows else float('nan'):.3f} of the first")
print("\n## All machines, median (min-max)\n\n| kind | limit | per second | of best | mean ms | within 1 s, per second | calculated limit |\n| --- | --- | --- | --- | --- | --- | --- |")
f2 = lambda v, n: f"{st.median(v):.{n}f} ({min(v):.{n}f}-{max(v):.{n}f})"
for (k, l), a in sorted(agg.items()): print(f"| {k} | {l} | {f2(a['x'],1)} | {f2(a['rel'],2)} | {f2(a['mean'],1)} | {f2(a['ok'],1)} | {f2(a['star'],1)} |")
print(f"\n## Outside the criteria: {len(fails)}\n"); [print('-', *x) for x in fails]
