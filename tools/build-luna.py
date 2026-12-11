"""Esculpe a LUNA a partir da malha base CC0 do MakeHuman (makehumancommunity/makehuman).
uso: python3 tools/build-luna.py <clone do makehuman> public/luna/luna.bin"""
import sys, json, struct, collections
import numpy as np
import trimesh
from scipy.spatial import cKDTree
root = sys.argv[1] + '/makehuman/data/'
V=[]; G=collections.defaultdict(list); g=None
for l in open(root+'3dobjs/base.obj'):
    if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
    elif l.startswith('g '): g=l.split()[1]
    elif l.startswith('f '): G[g].append([int(x.split('/')[0])-1 for x in l.split()[1:]])
V=np.array(V)
def target(name,w):
    for l in open(root+'targets/'+name+'.target'):
        if l[0]=='#' or not l.strip(): continue
        i,x,y,z=l.split(); V[int(i)]+=w*np.array([float(x),float(y),float(z)])
for n,w in [('macrodetails/caucasian-female-young',.6),('macrodetails/african-female-young',.2),('macrodetails/asian-female-young',.2),
  ('macrodetails/universal-female-young-averagemuscle-averageweight',.5),('macrodetails/universal-female-young-averagemuscle-minweight',.5),
  ('head/head-oval',.35),('head/head-fat-decr',.25),('mouth/mouth-upperlip-volume-incr',.35),('mouth/mouth-lowerlip-volume-incr',.35),('mouth/mouth-angles-up',.25),
  ('nose/nose-point-up',.2),('nose/nose-scale-horiz-decr',.25),('nose/nose-width3-decr',.2)]: target(n,w)
for s in 'lr':
    target(f'eyes/{s}-eye-scale-incr',.35); target(f'eyes/{s}-eye-corner2-up',.2)

target('expression/units/caucasian/mouth-corner-puller',.10)
B=V.copy()
def morph(*ts):
    global V
    V=B.copy()
    for n,w in ts: target(n,w)
    d=V-B; V=B.copy(); return d
U='expression/units/caucasian/'
blink=morph((U+'eye-left-closure',1),(U+'eye-right-closure',1)); talk=morph((U+'mouth-open',.55)); smile=morph((U+'mouth-corner-puller',.5),(U+'eye-left-slit',.25),(U+'eye-right-slit',.25)); lipd=morph(('mouth/mouth-upperlip-volume-incr',1),('mouth/mouth-lowerlip-volume-incr',1))
lip=np.linalg.norm(lipd,axis=1); lip/=np.percentile(lip[lip>0],88); lip=np.clip(lip,0,1)
def compact(v,f):
    u,inv=np.unique(f,return_inverse=True); return v[u],inv.reshape(f.shape)
def catmull(v,f):
    n=len(v); fp=v[f].mean(1); e=np.stack([f,np.roll(f,-1,1)],-1).reshape(-1,2); es=np.sort(e,1)
    ue,inv,cnt=np.unique(es,axis=0,return_inverse=True,return_counts=True); inv=inv.ravel(); fi=np.repeat(np.arange(len(f)),4)
    s=np.zeros((len(ue),3)); np.add.at(s,inv,fp[fi]); mid=v[ue].mean(1); ep=np.where((cnt==2)[:,None],(mid*2+s)/4,mid)
    F=np.zeros((n,3)); c=np.zeros(n); np.add.at(F,f.ravel(),np.repeat(fp,4,0)); np.add.at(c,f.ravel(),1)
    R=np.zeros((n,3)); rc=np.zeros(n)
    for k in (0,1): np.add.at(R,ue[:,k],mid); np.add.at(rc,ue[:,k],1)
    border=np.zeros(n,bool); border[ue[cnt!=2].ravel()]=True; c=np.maximum(c,1)[:,None]; rc=np.maximum(rc,1)[:,None]
    nv=(F/c+2*R/rc+(c-3)*v)/c; nv[border]=v[border]
    E=n+len(fp)+inv.reshape(-1,4); P=n+np.arange(len(f)); q=[np.stack([f[:,k],E[:,k],P,E[:,(k+3)%4]],1) for k in range(4)]
    return np.vstack([nv,fp,ep]),np.vstack(q)
def normals(v,f):
    a=np.cross(v[f[:,2]]-v[f[:,0]],v[f[:,3]]-v[f[:,1]]); n=np.zeros_like(v)
    for k in range(4): np.add.at(n,f[:,k],a)
    return n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-9)


eyes=[np.unique(np.array(G[f'helper-{s}-eye'])) for s in 'lr']; eyec=[(V[e].min(0)+V[e].max(0))/2 for e in eyes]; eyer=float((V[eyes[0]].max(0)-V[eyes[0]].min(0)).max()/2)
f=np.array([q for q in G['body'] if len(q)==4]); body_top=V[np.unique(f)][:,1].max()
keep=(V[f][:,:,1].min(1)>body_top-5.2)&(np.abs(V[f][:,:,0]).max(1)<2.75); used=np.unique(f[keep]); bv0,bf0=compact(V,f[keep])
bv,bf=catmull(bv0,bf0)
sub=lambda a: catmull(a[used],bf0)[0]   # a subdivisão é linear: serve para deformações e máscaras
mb,mt,ms=sub(blink),sub(talk),sub(smile); lipm=np.clip(sub(np.repeat(lip[:,None],3,1))[:,0],0,1)
bn=normals(bv,bf); eyeY=eyec[0][1]; H=body_top-eyeY
head=bv[bv[:,1]>eyeY-.2]; back=head[:,2].min(); front=head[:,2].max(); C=np.array([0,eyeY+.28*H,(back+front)/2-.05]); org=np.array([0,eyeY,C[2]])
def hairness(p):
    z=(p[:,2]-back)/(front-back); y=(p[:,1]-eyeY)/H; x=np.abs(p[:,0])
    line=np.interp(z,[0,.18,.36,.48,.60,.72,.84,1.],[-1.15,-.95,-.45,.02,.14,.40,.64,.74])-.10*np.clip(x-.1,0,1)*(z>.7)+.035*np.cos(p[:,0]*9)*(z>.72)
    return np.clip((y-line)/.16,0,1)
hair=hairness(bv); ear=(np.abs(bv[:,0])>.755)&(bv[:,1]<eyeY+.30)&(bv[:,1]>eyeY-.62)&(bv[:,2]>C[2]-.42)&(bv[:,2]<C[2]+.5); hair[ear]=0
hs=hair*hair*(3-2*hair); bv=bv+bn*(.085*hs)[:,None]; bn=normals(bv,bf)
tri=lambda q: np.vstack([q[:,[0,1,2]],q[:,[0,2,3]]]); rng=np.random.default_rng(7)
bun=np.array([0,body_top+.02,back+.30]); br=.42
skin=trimesh.Trimesh(bv,tri(bf),process=False); ball=trimesh.creation.icosphere(3,br*.95); ball.apply_translation(bun); eb=[]
for c in eyec: m=trimesh.creation.icosphere(3,eyer*.985); m.apply_translation(c); eb.append(m)
occ=trimesh.util.concatenate([skin,ball,*eb]); R=trimesh.ray.ray_pyembree.RayMeshIntersector(occ)
def bake(dirs,maxd):  # dirs: (n,k,3) -> fração livre
    n,k,_=dirs.shape; o=np.repeat(bv+bn*.012,k,0); d=dirs.reshape(-1,3); out=np.ones(n*k)
    for a in range(0,n*k,400000):
        loc,ir,_=R.intersects_location(o[a:a+400000],d[a:a+400000],multiple_hits=False); dist=np.linalg.norm(loc-o[a:a+400000][ir],axis=1); out[a+ir]=np.clip(dist/maxd,0,1)**.7
    return out.reshape(n,k)
K=128; z=(np.arange(K)+.5)/K; ph=np.arange(K)*2.39996; r=np.sqrt(z); L=np.stack([r*np.cos(ph),r*np.sin(ph),np.sqrt(1-z)],1)
up=np.where(np.abs(bn[:,1:2])<.9,[[0,1,0]],[[1,0,0]]); T=np.cross(up,bn); T/=np.linalg.norm(T,axis=1,keepdims=True); Bt=np.cross(bn,T)
ao=bake(L[None,:,0:1]*T[:,None]+L[None,:,1:2]*Bt[:,None]+L[None,:,2:3]*bn[:,None],1.6).mean(1)
key=np.array([-.62,.55,.62]); key/=np.linalg.norm(key); sd=key+rng.normal(0,.085,(48,3)); sd/=np.linalg.norm(sd,axis=1,keepdims=True)
sh=(bake(np.repeat(sd[None],len(bv),0),1e12)).mean(1)
def smooth(a,n=1):
    e=np.vstack([bf[:,[0,1]],bf[:,[1,2]],bf[:,[2,3]],bf[:,[3,0]]])
    for _ in range(n): s=a.copy(); c=np.ones(len(a)); np.add.at(s,e[:,0],a[e[:,1]]); np.add.at(c,e[:,0],1); a=s/c
    return a
ao=smooth(ao,1); sh=smooth(sh,2)
# ---------- fios ----------
N=14; S=[];W=[];Kd=[];SB=[]  # pontos, largura, tipo (0 cabelo, 1 solto, 2 sobrancelha, 3 cílio), deslocamento ao piscar
def add(p,w,k,b=None): S.append(p);W.append(w);Kd.append(k);SB.append(np.zeros_like(p) if b is None else b)
sc=np.where(hair>.35)[0]; tree=cKDTree(bv[sc]); allt=cKDTree(bv); t14=np.linspace(0,1,N)[:,None]
def onto(p,off):
    d,i=tree.query(p,k=8); w=1/(d+2e-2); w/=w.sum(-1,keepdims=True); return (bv[sc][i]*w[...,None]).sum(-2)+(bn[sc][i]*w[...,None]).sum(-2)*off
def outside(p,off):  # empurra fios soltos para fora da pele
    d,i=allt.query(p); h=((p-bv[i])*bn[i]).sum(1); return p+bn[i]*np.where(d<.5,np.clip(off-h,0,None),0)[:,None]
nearear=(np.abs(bv[:,0])>.70)&(bv[:,1]<eyeY+.40)&(bv[:,1]>eyeY-.70)&(bv[:,2]>C[2]-.50)&(bv[:,2]<C[2]+.55); edge=np.where((hair>.12)&(hair<.7)&~nearear)[0]; clump=rng.normal(0,1,(260,3))
for k in range(6400):
    cl=k%260; a=bv[rng.choice(edge if k%5<3 else sc)]+rng.normal(0,.030,3); da,db=a-C,bun-C; la,lb=np.linalg.norm(da),np.linalg.norm(db); ua,ub=da/la,db/lb; om=np.arccos(np.clip(ua@ub,-.999,.999))
    p=C+(np.sin((1-t14)*om)*ua+np.sin(t14*om)*ub)/np.sin(om)*(la*(1-t14)+lb*t14); side=np.cross(ua,ub); side/=np.linalg.norm(side)+1e-9
    p=p+side*np.sin(np.pi*t14)*rng.normal(0,.045); s=onto(p,(rng.uniform(.004,.05)+.045*np.sin(np.pi*t14)*rng.uniform(.5,1.3))); m=np.clip((t14-.80)/.2,0,1)**2; s=s*(1-m)+(bun+(a-C)*[.22,.10,.14])*m
    for _ in range(3): s[1:-1]=(s[:-2]+2*s[1:-1]+s[2:])/4
    add(s,rng.uniform(.0042,.0082),0)
ca,sa=np.cos(-.75),np.sin(-.75); RX=np.array([[1,0,0],[0,ca,sa],[0,-sa,ca]])
for k in range(3400):  # coque: mechas grossas que se enrolam
    lock=k%9; th=lock*.698+rng.normal(0,.10)+t14[:,0]*rng.uniform(2.0,2.9); tilt=-.95+1.9*((lock*.37)%1)+rng.normal(0,.13 if k<2300 else .55); phv=tilt+.75*np.sin(t14[:,0]*np.pi)-.2; rr=br*(.97 if k>=2300 else 1.)*(1+.07*np.cos((phv-tilt)*9+lock)+rng.uniform(-.02,.05))
    p=np.stack([np.cos(th)*np.cos(phv),np.sin(phv)*.86,np.sin(th)*np.cos(phv)],1)*rr[:,None]; add(bun+p@RX,rng.uniform(.0045,.0085),0)
def bez(*P): a,b,c,d=map(np.array,P); t=t14; return (1-t)**3*a+3*t*(1-t)**2*b+3*t*t*(1-t)*c+t**3*d
def near(x,y,z): return bv[allt.query([x,y,z])[1]]
for sd_,cnt in ((1,46),(-1,30)):
    a0=near(sd_*.30,eyeY+.70*H,front-.22)
    for k in range(cnt):
        j=rng.normal(0,.020,3); u=rng.normal(0,1); Ln=rng.uniform(.8,1.08); a=a0+[sd_*rng.uniform(-.06,.16),rng.uniform(-.03,.03),0]+j*.5
        p=bez(a,a+[sd_*.26,-.02+.015*u,.04],[sd_*(.74+.02*u),eyeY+.16,front-.50+.02*u],[sd_*(.60+.05*u),eyeY-(1.02 if sd_>0 else .70)*Ln,front-.36+.04*u]); p+=np.array([sd_,0,.5])*(.055*np.sin(t14*6.5+u*.5)*t14); p=outside(outside(p,.018+.014*abs(u)),.018+.014*abs(u)); p[1:-1]=(p[:-2]+2*p[1:-1]+p[2:])/4; add(p,rng.uniform(.003,.0052),1)
for k in range(900):  # penugem da linha do cabelo e fios rebeldes
    a=bv[rng.choice(edge)]; i=allt.query(a)[1]; n=bn[i]; d=bun-a; d-=n*(d@n); d/=np.linalg.norm(d); L_=rng.uniform(.22,.60); a=a-d*rng.uniform(.0,.075); p=a+d*t14*L_; dd_,i_=allt.query(p); p=bv[i_]*.0+p; h_=((p-bv[i_])*bn[i_]).sum(1); p=p+bn[i_]*(rng.uniform(.006,.022)+(.05*t14[:,0]**2 if k%9==0 else .012*t14[:,0])-h_)[:,None]; p[1:-1]=(p[:-2]+2*p[1:-1]+p[2:])/4; p[1:-1]=(p[:-2]+2*p[1:-1]+p[2:])/4; add(p,rng.uniform(.0018,.0032),1)
for k in range(130):
    x=rng.uniform(-.5,.5); a=onto(np.array([[x,eyeY-.92*H,back+.1]]),np.array([[.02]]))[0]; add(bez(a,a+[x*.1,-.15,-.08],a+[x*.25,-.33,-.05],a+[x*.35+rng.normal(0,.06),-.5-rng.uniform(0,.25),.04]),rng.uniform(.0025,.004),1)
face=R
def front_hit(xy):
    o=np.column_stack([xy,np.full(len(xy),front+2)]); loc,ir,_=face.intersects_location(o,np.repeat([[0,0,-1.]],len(xy),0),multiple_hits=False); out=np.full((len(xy),3),np.nan); out[ir]=loc; return out
for sd_ in (-1,1):  # sobrancelhas
    u=rng.beta(1.1,1.2,330); w=.036*(1-.70*u)*np.clip(u*6,.45,1); v=np.clip(rng.normal(0,.55,330),-1.25,1.25); x=.125+u*.50; y=eyeY+.232+.088*np.sin(np.clip(u,0,1)*2.15)-.055*u+v*w
    ang=np.interp(u,[0,.15,.45,1],[1.25,.75,.30,-.35])-v*.28+rng.normal(0,.09,330); ln=np.interp(u,[0,.3,1],[.050,.072,.050])*rng.uniform(.7,1.15,330); g_=np.linspace(0,1,N)
    xy=np.stack([x[:,None]+np.cos(ang)[:,None]*ln[:,None]*g_,y[:,None]+np.sin(ang)[:,None]*ln[:,None]*g_-.012*g_**2],-1); hit=front_hit((xy*[sd_,1]).reshape(-1,2)).reshape(-1,N,3)
    for h in hit:
        if not np.isnan(h).any(): add(h+np.array([0,0,1])*(.006+.010*np.sin(np.pi*g_))[:,None],.0031,2)
for e,s in enumerate('lr'):  # cílios: seguem a pálpebra quando ela fecha
    for nm,cnt,cu in (('2',95,1),('1',34,-1)):
        ix=np.unique(np.array(G[f'helper-{s}-eyelashes-{nm}'])); c=eyec[e]; d=np.linalg.norm(B[ix]-c,axis=1); q=np.quantile(d,[.35,.65]); ro,ti=ix[d<=q[0]],ix[d>=q[1]]
        def curve(I,P,x): o=np.argsort(B[I][:,0]); X=B[I][o][:,0]; return np.stack([np.interp(x,X,np.convolve(np.pad(P[I][o][:,k],2,'edge'),np.ones(5)/5,'valid')) for k in range(3)],1)
        lo,hi=B[ro][:,0].min(),B[ro][:,0].max(); tx=np.sort(rng.uniform(.02,.98,cnt)); out_=(1 if s=='l' else -1)
        def make(P):
            a=curve(ro,P,lo+tx*(hi-lo)); tl,th_=B[ti][:,0].min(),B[ti][:,0].max(); b=curve(ti,P,tl+tx*(th_-tl)); return a,b
        a,b=make(B); a2,b2=make(B+blink); ln=(.88 if cu>0 else .42)*rng.uniform(.7,1.12,cnt)
        for k in range(cnt):
            g1=a[k]+(b[k]-a[k])*t14*ln[k]+np.array([0,.022*cu,0])*t14**2; g2=a2[k]+(b2[k]-a2[k])*t14*ln[k]+np.array([0,.014*cu,0])*t14**2; add(g1,.0046 if cu>0 else .0026,3,g2-g1)
S=np.array(S);SB=np.array(SB);W=np.array(W);Kd=np.array(Kd)
E_=(np.abs(S[:,:,0])>.74)&(S[:,:,1]<eyeY+.24)&(S[:,:,1]>eyeY-.62)&(S[:,:,2]>C[2]-.34)&(S[:,:,2]<C[2]+.42); ok=~((Kd<2)&(E_.sum(1)>1)); S,SB,W,Kd=S[ok],SB[ok],W[ok],Kd[ok]  # orelha livre
pm=np.concatenate([rng.permutation(np.where(Kd==0)[0]),np.where(Kd>0)[0]]); S,SB,W,Kd=S[pm],SB[pm],W[pm],Kd[pm]
# oclusão simples nos fios: raiz e camadas de baixo mais escuras
dd,ii=allt.query(S.reshape(-1,3)); hh=((S.reshape(-1,3)-bv[ii])*bn[ii]).sum(1); sao=np.clip(.45+hh*6,.45,1)*np.clip(ao[ii]*1.25,.35,1); sao=np.where(np.repeat(Kd,N)==1,np.maximum(sao,.8),sao)
# dentes e fundo da boca
tv,tf=compact(V,np.array([q for k in('helper-upper-teeth','helper-lower-teeth') for q in G[k]])); tu=np.unique(np.array([q for k in('helper-upper-teeth','helper-lower-teeth') for q in G[k]])); td=talk[tu]
scale=float(max(np.abs(bv-org).max(),np.abs(S-org).max()))*1.001; dm=float(max(np.abs(x).max() for x in (mb,mt,ms,SB,td)))*1.001
P=lambda a:np.round((a-org)/scale*32767).astype('<i2'); D=lambda a:np.round(a/dm*32767).astype('<i2'); U8=lambda a:np.round(np.clip(a,0,1)*255).astype('u1')
parts=[('pos',P(bv)),('blink',D(mb)),('talk',D(mt)),('smile',D(ms)),('spos',P(S.reshape(-1,3))),('sblink',D(SB[Kd==3].reshape(-1,3))),('tpos',P(tv)),('ttalk',D(td)),('idx',tri(bf).astype('<u2')),('tidx',tri(tf).astype('<u2')),('nor',np.round(bn*127).astype('i1')),('mask',U8(np.stack([hs,ao,sh,lipm],1))),('sao',U8(sao)),('sw',U8(W/.012)),('sk',Kd.astype('u1'))]
assert len(bv)<65536
meta={'scale':scale,'delta':dm,'n':N,'hair':int((Kd==0).sum()),'eye':[(c-org).tolist() for c in eyec],'eyeR':eyer,'bun':(bun-org).tolist(),'bunR':br,'key':key.tolist(),'parts':{}}; blob=b''
for n,a in parts:
    while len(blob)%4: blob+=b'\0'
    meta['parts'][n]=[len(blob),int(a.size)]; blob+=a.tobytes()
h=json.dumps(meta).encode(); h+=b' '*(-len(h)%4); open(sys.argv[2],'wb').write(struct.pack('<I',len(h))+h+blob)
print(len(bv),'vértices',len(S),'fios',{int(k):int((Kd==k).sum()) for k in np.unique(Kd)},(len(blob)+len(h))//1024,'KB','ao',ao.min().round(2),ao.mean().round(2),'sombra',sh.mean().round(2))
