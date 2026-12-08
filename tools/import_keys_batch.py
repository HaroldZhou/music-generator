# -*- coding: utf-8 -*-
import os, re, sys, json
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))
import import_modern_batch as M

ROOT = M.ROOT

def parse_prep(base):
    m = re.match(r'([A-G])([#b]?)(-?\d+)-', base)
    if not m: return None, None
    letter=m.group(1); acc=m.group(2); octv=m.group(3)
    name=letter+acc+octv
    midi=(int(octv)+1)*12 + {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}[letter] + (1 if acc=='#' else -1 if acc=='b' else 0)
    return name, midi

def prepiano():
    paths = [p for p in M.read_tree('sfzinstruments/karoryfer.scarypiano','master','scary') if p.lower().endswith('.wav')]
    odir = os.path.join(ROOT,'samples','cc0','prepiano'); os.makedirs(odir, exist_ok=True)
    rows=[]
    for tier, sub in [(1,'Samples/horror/piano soft/'), (2,'Samples/horror/piano loud/')]:
        for rel in [p for p in paths if p.startswith(sub)]:
            base=os.path.basename(rel); name,midi=parse_prep(base)
            if midi is None: continue
            dl=os.path.join(M.CACHE,'prepiano',base); os.makedirs(os.path.dirname(dl),exist_ok=True)
            if not M.download('sfzinstruments/karoryfer.scarypiano','master',rel,dl): continue
            out=os.path.join(odir,'prepiano_%s_v%d_rr1.wav'%(name,tier))
            if not os.path.exists(out):
                try: M.convert(dl,out)
                except Exception as e: print('conv fail',base,e); continue
            rows.append({'f':os.path.basename(out),'midi':midi,'tier':tier,'rr':1})
    tiers=sorted({r['tier'] for r in rows}); tmap={t:(0.8 if len(tiers)==1 else 0.2+0.8*i/(len(tiers)-1)) for i,t in enumerate(tiers)}
    for r in rows: r['vel']=round(tmap[r['tier']],3); r.pop('tier',None)
    print('prepiano',len(rows)); return {'prepiano':{'dir':'cc0/prepiano','mode':'note','samples':rows}}

def epiano(repo, tree_name, sub, idn):
    paths = [p for p in M.read_tree(repo,'master',tree_name) if p.startswith(sub) and p.lower().endswith('.flac')]
    odir = os.path.join(ROOT,'samples','cc0',idn); os.makedirs(odir, exist_ok=True)
    rows=[]; tiers=set()
    for rel in paths:
        base=os.path.basename(rel)
        m=re.match(r'([a-g])([#b]?)(-?\d+)(ff|f|mp|pp)\.flac',base)
        if not m:
            m2=re.match(r'\d+-([A-G])([#b]?)(-?\d+)-(FF|F|MP|PP)\.flac',base)
            if not m2: continue
            letter,acc,octv,dyn=m2.group(1),m2.group(2),m2.group(3),m2.group(4).lower()
        else:
            letter,acc,octv,dyn=m.group(1).upper(),m.group(2),m.group(3),m.group(4)
        name=letter+acc+octv
        midi=(int(octv)+1)*12 + {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}[letter] + (1 if acc=='#' else -1 if acc=='b' else 0)
        tier={'pp':1,'mp':2,'f':3,'ff':4}[dyn]; tiers.add(tier)
        dl=os.path.join(M.CACHE,idn,base); os.makedirs(os.path.dirname(dl),exist_ok=True)
        if not M.download(repo,'master',rel,dl): continue
        out=os.path.join(odir,'%s_%s_%s.wav'%(idn,name,dyn))
        if not os.path.exists(out):
            try: M.convert(dl,out)
            except Exception as e: print('conv fail',base,e); continue
        rows.append({'f':os.path.basename(out),'midi':midi,'tier':tier,'rr':1})
    tiers=sorted(tiers); tmap={t:(0.8 if len(tiers)==1 else 0.2+0.8*i/(len(tiers)-1)) for i,t in enumerate(tiers)}
    for r in rows: r['vel']=round(tmap[r['tier']],3); r.pop('tier',None)
    print(idn,len(rows)); return {idn:{'dir':'cc0/'+idn,'mode':'note','samples':rows}}

frag={}
frag.update(prepiano())
frag.update(epiano('sfzinstruments/GregSullivan.E-Pianos','epiano','Wurlitzer EP200/Samples/','wurli'))
frag.update(epiano('sfzinstruments/GregSullivan.E-Pianos','epiano','CP80/Samples/','cp80'))
os.makedirs(os.path.join(ROOT,'samples','modern'),exist_ok=True)
json.dump({'generated':'2026-12-07','banks':frag},open(os.path.join(ROOT,'samples','modern','keys.fragment.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('done')
