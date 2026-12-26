# batch.py <front|back> <номер процесса> <всего процессов> [от] [до] — съёмка каталога. Готовое пропускает.
import os, random, sys, time, warnings; warnings.filterwarnings('ignore')
import conf, numpy as np, studio as S, grain, make, places, specs
from conf import key
from PIL import Image
ITEMS=conf.items()
OUT=os.environ.get('OUT',conf.WORK+'/final/'); os.makedirs(OUT,exist_ok=True); RES=512; SMP=int(os.environ.get('SMP',6))          # для машин с надписями — SMP=40: буквы не смажет
PAL=np.array([[int(h[i:i+2],16)/255 for i in (1,3,5)] for h in ('#e9ecef','#26282d','#aab2bd','#6f7782','#2f5fb3','#c43a31','#2e7d4f','#cdb48f','#6e1d2a','#e5b622','#e8742a','#5aa6d6')],np.float32)
WGT=np.array([2.2,2.2,1.6,1.6,1.2,1.2,1,1,1,1,1,1],np.float32)


def fit(A,B,ev):
    """Два слоя под экранное смешивание: 1−(1−a)(1−цвет·b). Подгоняем сразу под все 12 цветов игры."""
    lum=B.mean(2); car=lum*ev>1e-3; a=S.tone(A,ev).astype(np.float32); b=np.zeros(a.shape[:2],np.float32); q=np.nonzero(car)
    if len(q[0]):
        Al,Bl=A[q].astype(np.float32),B[q].astype(np.float32); want=np.stack([S.tone(Al+Bl*(c**2.2),ev) for c in PAL],0).astype(np.float32)          # цвета × точки × rgb
        aa=a[q].copy(); bb=np.clip(S.tone(Bl,ev).mean(1),0,1).astype(np.float32); W=WGT[:,None,None]
        for _ in range(7):
            k=1-PAL[:,None,:]*bb[None,:,None]; aa=np.clip(1-((W*(1-want)*k).sum(0)/np.maximum((W*k*k).sum(0),1e-6)),0,1); r=(1-aa)[None]*PAL[:,None,:]; bb=np.clip((W*r*(want-aa[None])).sum((0,2))/np.maximum((W*r*r).sum((0,2)),1e-6),0,1)
        a[q]=aa; b[q]=bb
    return a,b


def atlas(a,b,n):
    """Слои рядом: слева отражения и фон, справа свет на краске; между ними — поля, чтобы края не подмешивались."""
    f=lambda x:Image.fromarray((np.clip(x,0,1)*255+.5).astype(np.uint8)).resize((n,n),Image.LANCZOS) if x.shape[0]!=n else Image.fromarray((np.clip(x,0,1)*255+.5).astype(np.uint8))
    g=max(2,n//64); A=np.asarray(f(a)); B=np.repeat(np.asarray(f(b))[...,None],3,2); return Image.fromarray(np.concatenate([A,np.repeat(A[:,-1:],g,1),np.repeat(B[:,:1],g,1),B],1))


def place_for(price, r):
    T=((4e5,dict(yard=34,garage=26,courtyard=8,forest=8,sunrise=10,city=8,sunset=6)),(2e6,dict(yard=24,city=24,forest=10,sunset=14,parking=12,courtyard=8,garage=8)),(9e6,dict(city=24,sunset=26,parking=20,showroom=14,courtyard=8,forest=8)),(1e18,dict(showroom=36,sunset=26,parking=20,city=18)))
    w=next(d for lim,d in T if price<lim); return r.choices(list(w),list(w.values()))[0]


def main():
    side,me,of=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); lo,hi=(int(sys.argv[4]),int(sys.argv[5])) if len(sys.argv)>5 else (0,len(ITEMS)); back=side=='back'
    sc=S.init(RES,SMP); c=sc.cycles; c.max_bounces=3; c.use_light_tree=False; c.fast_gi_method='REPLACE'; c.ao_bounces=c.ao_bounces_render=1
    if of>1: sc.render.threads_mode='FIXED'; sc.render.threads=1
    c.diffuse_bounces=1; c.glossy_bounces=2; c.transparent_max_bounces=6; c.samples=SMP
    M=S.mats(); M['steel']=S.principled('steel',(.52,.53,.54),.34,1); dn=S.one_pass(M); n=0; T0=time.time()
    for n_,i in enumerate([int(x) for x in os.environ['LIST'].split(',')] if os.environ.get('LIST') else range(lo,hi)):
        if n_%of!=me: continue
        cc=ITEMS[i]; k=key(cc['brand'],cc['model']); done=OUT+k+('b.webp' if back else 'l.webp')
        if os.path.exists(done): continue
        try:
            r=random.Random(int(k,16)); price=(cc['p1']+cc['p2'])/2; pl=place_for(price,r); seed=r.randrange(10**6); face=r.choice([1,-1]); az=r.uniform(25,39)*face; ra=(180-r.uniform(27,41))*r.choice([1,-1]); lens=r.choice([35,40,46,52]); tall=1.32; year=(cc['y1']+cc['y2'])//2
            sp=dict(base='supra10_md' if cc['lg']=='supra' else cc['lg']+'_md',kind='lg',d={},face='keep',brand=cc['brand'],row='') if cc.get('lg') else specs.spec(cc['brand'],cc['model']); C=make.build(sp,back,year,cc['model']); a0=ra if back else az; S.clear('car'); S.put_car(C,M); txt='%s%03d%s%s'%(r.choice('АВЕКМНОРСТУХ'),r.randint(1,999),r.choice('АВЕКМНОРСТУХ'),r.choice('АВЕКМНОРСТУХ')); S.put_plates(C,txt,r.choice(['77','99','97','78','98','50','161','23','66','116','777','197','54','63','199']))
            af,ev=places.setup(pl,seed,a0,M); v=np.concatenate([C['pos'][C['tri'][C['role']!='drop']].reshape(-1,3)]+[e[1] for e in C['extra']]); q=np.random.default_rng(1).choice(len(v),5000); S.aim(v[q],a0,r.uniform(1.15,1.4)+(.22 if C['t']['roof']>1.62 else 0),lens=lens,fill=.90,cy=.52,roll=r.uniform(-.8,.8))
            if af: af(sc.camera.location)
            c.use_fast_gi=pl not in ('parking','showroom'); A,B=S.shoot(M,dn); a,b=fit(A,B,ev*r.uniform(.93,1.08)); a,b=(a,b) if SMP>30 else [v/255 for v in grain.smooth((np.clip(a,0,1)*255+.5).astype(np.uint8),(np.clip(b,0,1)*255+.5).astype(np.uint8))[:2]]          # на чистом снимке зерна нет — сглаживать нечего
            if not back: atlas(a,b,320).save(OUT+k+'s.webp',quality=72,method=6)
            atlas(a,b,RES).save(done+'.tmp',format='WEBP',quality=74,method=6); os.replace(done+'.tmp',done); n+=1
            for m in [m for m in S.D.materials if m.name.startswith('pl_') and not m.users]: S.D.materials.remove(m)
            for im in [im for im in S.D.images if im.name.startswith('pl_') and not im.users]: S.D.images.remove(im)
            S.PLATES.clear()
            if n%20==0: print(i,cc['brand'],cc['model'],n,'шт',round((time.time()-T0)/n,2),'с',flush=True)
        except Exception as e:
            import traceback; print('ОШИБКА',i,cc['brand'],cc['model'],traceback.format_exc()[-400:],flush=True)
    print('конец',side,me,n,'шт',round(time.time()-T0),'с',flush=True)


if __name__=='__main__': main()
