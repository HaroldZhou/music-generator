import os, sys, json, subprocess, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import import_vcsl_remote as V
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
repo='karoryfer.growlybass'
tree=json.load(open('.tmp_dl/karoryfer.growlybass.json',encoding='utf-8'))
files=[x['path'] for x in tree['tree'] if x['type']=='blob' and x['path'].lower().endswith('.wav') and x['path'].startswith('sustain/') and 'rr1' in x['path']]
odir=os.path.join(ROOT,'samples','karoryfer','ebass'); os.makedirs(odir,exist_ok=True)
print('files',len(files))
def work(p):
    fn=os.path.basename(p); out=os.path.join(odir,fn)
    if os.path.exists(out) and os.path.getsize(out)>10000: return fn
    url='https://ghproxy.net/https://raw.githubusercontent.com/sfzinstruments/%s/master/%s'%(repo,p.replace(' ','%20'))
    part=out+'.part'
    for a in range(3):
        rc=subprocess.run(['curl','-sfL','--max-time','120','-o',part,url]).returncode
        if rc==0 and os.path.exists(part) and os.path.getsize(part)>10000:
            try:
                x,sr=V.read_wav(part); V.write_wav16(out,x,sr); os.remove(part); return fn
            except Exception as e:
                print('conv fail',fn,e); 
                try: os.remove(part)
                except OSError: pass
                return None
        time.sleep(1)
    print('FAIL',fn); return None
with ThreadPoolExecutor(max_workers=4) as ex:
    got=[f for f in ex.map(work,files) if f]
print('done',len(got))
